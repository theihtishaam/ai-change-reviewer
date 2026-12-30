import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runProtect } from '../lib/protect-cli.mjs';
import { privateDir, withInvoice } from '../lib/protect-git.mjs';
import { protect } from '../lib/protect.mjs';

const node = process.execPath;
const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const spec = { requirement: 'Apply coupon', fault: 'Missed discount', expected: 3300, wrong: 3600 };
const run = (cwd, ...args) => spawnSync(node, [cli, 'protect', ...args], {
  cwd, encoding: 'utf8', windowsHide: true, timeout: 180000,
});

test('bundled four-way invoice replay produces measured evidence and never replaces an output', async () => {
  await privateDir(async root => {
    const out = join(root, 'evidence.json');
    const cmd = ['--demo', '--format', 'json', '--out', out];
    const demo = run(root, ...cmd);
    assert.equal(demo.status, 0, demo.stderr || demo.stdout);
    const report = JSON.parse(demo.stdout);
    assert.equal(report.format, 'acr-protect/v1');
    assert.equal(report.demo, true);
    assert.equal(report.verdict, 'combined-loss');
    assert.equal(report.runs, 16);
    assert.deepEqual(report.variants.map(v => v.id), ['base', 'a', 'b', 'combined']);
    assert.deepEqual(report.variants.map(v => v.caughtBy), [
      ['coupon-total', 'receipt-total'], ['receipt-total'], ['coupon-total'], [],
    ]);
    assert.ok(report.variants.every(v => v.normal === 'passed' && v.runs === 4));
    assert.equal(run(root, ...cmd).status, 2);
    assert.equal(readFileSync(out, 'utf8'), demo.stdout);
  });
});

test('committed refs run in a private Git directory and isolation survives dirty source files', async () => {
  await withInvoice(async (root, [base, a, b]) => {
    const git = (...args) => execFileSync(process.platform === 'win32' ? 'git.exe' : 'git', args,
      { cwd: root, encoding: 'utf8', windowsHide: true, env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))) });
    git('update-ref', 'refs/heads/control', base.commit);
    git('update-ref', 'refs/heads/remove-unit', a.commit);
    git('update-ref', 'refs/heads/remove-receipt', b.commit);
    const staged = git('ls-files', '--stage');
    writeFileSync(join(root, 'probe.mjs'), 'throw Error("working files must not be executed");');
    writeFileSync(join(root, 'case.json'), JSON.stringify(spec));
    const args = ['--case', 'case.json', '--base', 'control', '--a', 'remove-unit', '--b', 'remove-receipt',
      '--format', 'json', '--allow', 'coupon.test.mjs', '--allow', 'receipt.test.mjs',
      '--trust-edits', '--', node, 'probe.mjs'];
    const result = run(root, ...args);
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.demo, false);
    assert.equal(report.verdict, 'combined-loss');
    assert.deepEqual(report.variants.at(-1).files, ['coupon.test.mjs', 'receipt.test.mjs']);
    assert.equal(git('ls-files', '--stage'), staged);
    assert.equal(git('rev-parse', 'remove-unit').trim(), a.commit);
    assert.equal(git('rev-parse', 'remove-receipt').trim(), b.commit);
    assert.match(readFileSync(join(root, 'probe.mjs'), 'utf8'), /working files/);
    assert.equal(existsSync(join(root, '.git/MERGE_HEAD')), false);
    const refused = run(root, '--out', 'evidence.json', ...args);
    assert.equal(refused.status, 2);
    assert.equal(existsSync(join(root, 'evidence.json')), false);
  });
});

const probe = body => [node, '-e', `
  const fs = require('node:fs');
  const [input, output] = process.argv.slice(1);
  const changed = fs.readFileSync('coupon.test.mjs', 'utf8').includes('null');
  const replacement = JSON.parse(fs.readFileSync(input, 'utf8')).replace;
  ${body}
`];

function fixture(callback) {
  return withInvoice((root, [base, a, b]) => callback({
    root, base: base.commit, a: a.commit, spec, trustEdits: true, argv: [node, 'probe.mjs'],
  }, b.commit));
}

test('a renamed detector and an explicit dollars-to-cents mapping preserve the fault', async () => {
  await fixture(async options => {
    const result = await protect({ ...options, spec: { ...spec, expected: 33, wrong: 36, scale: { a: 100 } },
      argv: probe(`
        const original = changed ? 3300 : 33, observed = replacement ?? original;
        const tests = [{id: changed ? 'receipt-in-cents' : 'coupon', status: observed === original ? 'passed' : 'failed'}];
        fs.writeFileSync(output, JSON.stringify({ original, observed, tests }));
      `),
    });
    assert.equal(result.verdict, 'moved', result.detail);
    assert.deepEqual(result.variants[1].caughtBy, ['receipt-in-cents']);
    assert.equal(result.runs, 8);
  });
});

test('a positive-only assertion is not equivalent to the prior exact check', async () => {
  await fixture(async options => {
    const result = await protect({ ...options, argv: probe(`
      const original = 3300, observed = replacement ?? original;
      const tests = [{id: 'coupon', status: (changed ? observed > 0 : observed === 3300) ? 'passed' : 'failed'}];
      fs.writeFileSync(output, JSON.stringify({ original, observed, tests }));
    `) });
    assert.equal(result.verdict, 'protection-lost');
    assert.equal(result.variants[1].fault, 'missed');
  });
});

test('an approved business change is revision-bound and must still reject the new fault', async () => {
  await fixture(async options => {
    const approval = { reason: 'Coupon expired', commit: options.a, expected: 3600, wrong: 3300 };
    const result = await protect({ ...options, spec: { ...spec, approval }, argv: probe(`
      const original = changed ? 3600 : 3300, observed = replacement ?? original;
      const tests = [{id: 'coupon', status: observed === original ? 'passed' : 'failed'}];
      fs.writeFileSync(output, JSON.stringify({ original, observed, tests }));
    `) });
    assert.equal(result.verdict, 'approved-change', result.detail);
    assert.equal(result.approval.commit, options.a);
    await assert.rejects(protect({ ...options,
      spec: { ...spec, approval: { ...approval, commit: options.base } } }), /changed requirement/);
  });
});

test('skip, missing results, setup errors and contradictory observations cannot prove a loss', async () => {
  await fixture(async options => {
    for (const body of ['process.exit(0)', 'process.exit(1)', ...['[]', '[{id:"a",status:"skipped"}]',
      '[{id:"a", status:"passed"},{id:"a", status:"passed"}]'].map(tests =>
      'fs.writeFileSync(output, JSON.stringify({ original: 3300, observed: 3300, tests: ' + tests + ' }));')]) {
      const result = await protect({ ...options, argv: probe(body) });
      assert.equal(result.verdict, 'inconclusive');
      assert.equal(result.runs, 1);
    }
    const mismatch = await protect({ ...options, argv: probe(`
      const tests = [{id: input, status: 'passed'}];
      fs.writeFileSync(output, JSON.stringify({original: 3300, observed: 3300, tests}));
    `) });
    assert.equal(mismatch.verdict, 'inconclusive');
    assert.match(mismatch.detail, /disagreed/);
  });
});

test('reject unsafe invocation, scope mistakes and invalid cases before executing the probe', async () => {
  await assert.rejects(runProtect(['--demo', '--', node]), /without external/);
  await assert.rejects(runProtect(['--base', 'main', '--a', 'topic', '--case', 'missing', '--', node]), /trust-edits/);
  await assert.rejects(runProtect(['--demo', '--timeout', '99']), /timeout/);
  await assert.rejects(runProtect(['--demo', '--format', 'json', '--format', 'text']), /repeated/);
  await fixture(async options => {
    await assert.rejects(protect({ ...options, trustEdits: false }), /trust-edits/);
    await assert.rejects(protect({ ...options, allow: ['receipt.test.mjs'] }), /outside the permitted/);
    await assert.rejects(protect({ ...options, allow: ['../'] }), /project-relative/);
    await assert.rejects(protect({ ...options, a: '--help' }), /local commit/);
    await assert.rejects(protect({ ...options, spec: { ...spec, scale: { a: 0 } } }), /integer/);
    await assert.rejects(protect({ ...options, spec: { ...spec, expected: 3600 } }), /distinct/);
  });
});
