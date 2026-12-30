import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';
import { reduceSelection } from '../lib/reduce.mjs';
import { trialRepo } from './helpers/trial-repo.mjs';

test('reduce keeps required hunks, tests, config, the runner and explicit paths, preserving the original review', t => {
  const { root, put, commit, call, review, save, path, read, git } = trialRepo(t);
  const gap = Array.from({ length: 15 }, (_, i) => '// context ' + i + '\n').join('');
  put('main.cjs', 'exports.total = 1;\n' + gap + 'exports.label = "old";\n');
  put('runner.cjs', 'process.exit(9);\n');
  put('excluded.cjs', 'module.exports = true;\n');
  const base = commit('base');
  put('main.cjs', 'exports.total = 2;\n' + gap + 'exports.label = "UNNEEDED";\n');
  put('runner.cjs', [
    'const assert = require("node:assert/strict");',
    'assert.equal(require("./main.cjs").total, 2);',
    'assert.equal(require("./excluded.cjs"), true);',
    'assert.equal(require("node:fs").existsSync("pending.cjs"), false);',
    'console.log("CHILD_OUTPUT");',
  ].join('\n') + '\n');
  put('excluded.cjs', 'module.exports = false;\n');
  put('pending.cjs', '// pending\n');
  put('settings.json', '{}\n');
  put('checks.test.cjs', '// tests\n');
  put('docs/policy.txt', 'Retain this text.\n');
  const { report, state } = review(name => ({ 'excluded.cjs': 'rejected', 'pending.cjs': 'pending' })[name] || 'accepted');
  const file = name => report.files.find(f => f.path === name);
  const main = file('main.cjs');
  assert.equal(main.hunks.length, 2);
  state.setNote(main.id, 'Preserve this note.');
  const original = state.exportJSON(), input = save('original.json', original);
  const patch = path('smaller.patch'), decisions = path('proposal.json'), evidence = path('result.json');
  const before = git('status', '--porcelain');
  const p = call(0, 'reduce', '--review', input, '--trust-edits', '--keep', 'docs', '--out', evidence,
    '--decisions', decisions, '--patch', patch, '--', process.execPath, 'runner.cjs');
  const r = JSON.parse(p.stdout);
  assert.equal(r.format, 'acr-reduce/v1');
  assert.equal(r.status, 'passed');
  assert.equal(r.base, base);
  assert.deepEqual(r.removed, [main.hunks[1].id]);
  assert.ok(r.resultBytes < r.initialBytes);
  assert.equal(r.resultBytes, Buffer.byteLength(read(patch)));
  assert.deepEqual(JSON.parse(read(evidence)), r);
  assert.doesNotMatch(p.stdout + p.stderr, /CHILD_OUTPUT|UNNEEDED|Preserve this note/);
  assert.ok(r.trials.some(x => x.without.includes(main.hunks[0].id) && x.status === 'failed'));
  assert.equal(r.trials.filter(x => x.without.length && x.status === 'passed').length, 2);
  for (const name of ['settings.json', 'docs/policy.txt', 'checks.test.cjs', 'runner.cjs']) {
    const f = file(name), id = state.canSplit(f.id) ? f.hunks[0].id : f.id;
    assert.ok(r.protected.includes(id), name);
    assert.ok(r.trials.every(x => !x.without.includes(id)));
  }
  state.importJSON(read(decisions));
  assert.equal(state.status(main.id), 'mixed');
  assert.equal(state.status(main.hunks[0].id), 'accepted');
  assert.equal(state.status(main.hunks[1].id), 'rejected');
  assert.equal(state.status(file('pending.cjs').id), 'pending');
  assert.equal(state.status(file('excluded.cjs').id), 'rejected');
  assert.equal(state.note(main.id), 'Preserve this note.');
  assert.equal(read(patch), acceptedPatch(report.files, state.decisions));
  assert.doesNotMatch(read(patch), /UNNEEDED|excluded\.cjs b\/|pending\.cjs b\//);
  assert.equal(read(input), original);
  assert.equal(git('status', '--porcelain'), before);
  assert.match(read(root + '/main.cjs'), /UNNEEDED/);
});

test('reduce fails closed for untrusted commands, failed baselines, stale selections and output collisions', t => {
  const { put, commit, call, review, save, read, path } = trialRepo(t);
  put('main.cjs', 'module.exports = 1;\n');
  commit('base');
  put('main.cjs', 'module.exports = 2;\n');
  const input = save('input.json', review(() => 'accepted').state.exportJSON());
  const patch = path('result.patch'), proposal = path('result.json');
  const options = ['reduce', '--review', input, '--patch', patch, '--decisions', proposal];
  const command = ['--', process.execPath, '-e', 'process.exit(5)'];
  assert.match(call(2, ...options, ...command).stderr, /trust/i);
  assert.match(call(2, ...options, '--trust-edits', '--out', patch, ...command).stderr, /distinct/);
  const saved = save('existing.json', 'retain');
  call(2, ...options, '--trust-edits', '--out', saved, ...command);
  assert.equal(read(saved), 'retain');
  const r = JSON.parse(call(1, ...options, '--trust-edits', ...command).stdout);
  assert.equal(r.status, 'failed');
  assert.equal(r.trials.length, 1);
  assert.equal(r.trials[0].exitCode, 5);
  put('main.cjs', 'module.exports = 3;\n');
  assert.match(call(2, ...options, '--trust-edits', ...command).stderr, /snapshot/);
  assert.ok(!existsSync(patch) && !existsSync(proposal));
});

test('reduce retests cumulative removals and exports nothing when a pass cannot be confirmed', async t => {
  const { root, put, commit, review } = trialRepo(t);
  put('base.txt', 'base');
  commit('base');
  for (const name of ['a', 'b', 'c']) put(name + '.txt', name + '\n');
  const { report, state } = review(() => 'accepted');
  const input = state.exportJSON(), command = ['check'];
  const run = (...answers) => async () => {
    const status = answers.shift();
    assert.ok(status, 'trial budget exceeded');
    return { status, exitCode: status === 'passed' ? 0 : status === 'failed' ? 1 : null };
  };
  const attempt = opts => reduceSelection(root, report, input, command, opts);
  const limited = await attempt({ maxTrials: 6, run: run('passed', 'passed', 'passed', 'passed', 'passed', 'passed') });
  const ids = report.files.map(f => f.id);
  assert.deepEqual(limited.report.removed, ids.slice(0, 2));
  assert.deepEqual(limited.report.trials.at(-1).without, ids.slice(0, 2));
  assert.match(limited.patch, /c\.txt/);
  assert.doesNotMatch(limited.patch, /[ab]\.txt/);
  for (const answers of [['unresolved'], ['passed', 'failed'], ['passed', 'passed', 'unresolved'],
    ['passed', 'passed', 'passed', 'passed', 'passed', 'failed']]) {
    const result = await attempt({ run: run(...answers) });
    assert.equal(result.report.status, 'inconclusive');
    assert.deepEqual(result.report.removed, []);
    assert.ok(!('patch' in result) && !('decisions' in result));
  }
  await assert.rejects(attempt({ maxTrials: 3 }), /bounds/);
  state.reset();
  await assert.rejects(reduceSelection(root, report, state.exportJSON(), command), /Accept/);
});
