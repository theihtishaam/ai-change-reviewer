import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reviewState } from '../lib/dashboard-state.mjs';
import { verificationData } from '../lib/dashboard-verification.mjs';
import { inspectDashboard } from '../lib/review.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const needsBoth = ['--', process.execPath, '-e', "process.exitCode = require('./app.cjs') === 7 ? 0 : 5"];
const markFile = ['--', process.execPath, '-e', "require('node:fs').writeFileSync(process.argv[1], 'changed')"];

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-verify-cli-'));
  t.after(() => {
    assert.equal(dirname(dir), home);
    assert.equal(realpathSync.native(dir), dir);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const cwd = join(dir, 'project');
  const review = join(dir, 'my decisions.json'), out = join(dir, 'verification.json');
  mkdirSync(cwd);
  const options = {
    cwd, windowsHide: true, encoding: 'utf8',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_.*|TEMP|TMP|TMPDIR)$/i.test(key))),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty'), TMP: dir, TEMP: dir, TMPDIR: dir,
    },
  };
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], options);
  const write = (name, text) => writeFileSync(join(cwd, name), text);
  git('init', '-q');
  write('.gitignore', 'cache.txt\n');
  write('cache.txt', 'ignored');
  write('app.cjs', 'module.exports = 0;\n');
  write('value.cjs', 'module.exports = 1;\n');
  write('check.test.cjs', `const assert = require('node:assert/strict');
assert.equal(require('./app.cjs'), 2);
assert.equal(require('node:fs').existsSync('cache.txt'), false);
console.log('TEST_OUTPUT_CANARY');
`);
  git('add', '--all');
  git('commit', '-qm', 'base');
  git('tag', 'baseline');
  write('app.cjs', "module.exports = require('./value.cjs') + 1;\n");
  write('value.cjs', 'module.exports = 6;\n');

  const report = inspectDashboard(cwd);
  const state = reviewState(report);
  state.decide(report.files[0].id, 'accepted');
  state.setNote(report.files[0].id, 'PRIVATE_REVIEW_NOTE');
  state.decide(report.files[1].id, 'rejected');
  writeFileSync(review, state.exportJSON());
  const run = (...args) => spawnSync(process.execPath, [cli, 'verify', '--review', review, ...args], options);
  const load = raw => verificationData(report, state.decisions, raw);
  return { cwd, dir, review, out, run, write, load, report, git };
}

test('verify runs the selected patch alone and emits importable, source-free JSON', t => {
  const { cwd, run, out, load, report, git } = fixture(t);
  const result = run('--format', 'json', '--base', 'baseline', '--out', out,
    '--timeout', '30000', '--', process.execPath, '--test', 'check.test.cjs');
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stderr, /no sandbox/);
  assert.equal(readFileSync(out, 'utf8'), result.stdout);
  if (process.platform !== 'win32') assert.equal(statSync(out).mode & 0o077, 0);
  assert.doesNotMatch(result.stdout + result.stderr, /TEST_OUTPUT_CANARY|PRIVATE_REVIEW_NOTE|module\.exports|check\.test\.cjs/);
  const data = load(result.stdout);
  assert.equal(data.status, 'passed');
  assert.deepEqual(data.acceptedIds, [report.files[0].hunks[0].id]);
  assert.deepEqual(data.trials.map(t => t.kind), ['selection']);
  assert.equal(inspectDashboard(cwd).fingerprint, report.fingerprint);
  assert.equal(git('diff', '--cached', '--name-only'), '');
});

test('a failing selection stays failed when diagnosis suggests a rejected hunk', t => {
  const { run, out, load, review, report } = fixture(t);
  const saved = readFileSync(review, 'utf8');
  const fail = run('--format', 'json', ...needsBoth);
  assert.equal(fail.status, 1, fail.stderr + fail.stdout);
  const first = load(fail.stdout);
  assert.equal(first.trials.length, 1);
  assert.equal(first.trials[0].exitCode, 5);
  assert.deepEqual(first.suggestedIds, []);
  const diagnose = run('--diagnose', '--max-trials', '4', '--out', out, ...needsBoth);
  assert.equal(diagnose.status, 1, diagnose.stderr + diagnose.stdout);
  assert.match(diagnose.stderr, /REJECTED AND PENDING/);
  assert.match(diagnose.stdout, /value\.cjs.*hunk 1/);
  assert.match(diagnose.stdout, /verification\.json/);
  const data = load(readFileSync(out, 'utf8'));
  assert.equal(data.status, 'failed');
  assert.deepEqual(data.suggestedIds, [report.files[1].hunks[0].id]);
  assert.deepEqual(data.trials.map(t => t.status), ['failed', 'failed', 'passed', 'passed']);
  assert.equal(readFileSync(review, 'utf8'), saved);
});

test('repeatable scope blocks additional trials outside the approved paths', t => {
  const { run, load } = fixture(t);
  const r = run('--diagnose', '--format', 'json', '--allow', 'app.cjs', '--allow', 'docs', ...needsBoth);
  assert.equal(r.status, 1, r.stderr + r.stdout);
  const data = load(r.stdout);
  assert.match(data.detail, /scope/);
  assert.ok(data.trials.every(t => !t.ids.length));
  assert.deepEqual(data.suggestedIds, []);
});

test('checkout edits during a passing command invalidate the result', t => {
  const { cwd, run, load } = fixture(t);
  const result = run('--format', 'json', ...markFile, join(cwd, 'value.cjs'));
  assert.equal(result.status, 2, result.stderr + result.stdout);
  const data = load(result.stdout);
  assert.equal(data.trials[0].status, 'passed');
  assert.equal(data.status, 'unresolved');
  assert.match(data.detail, /checkout changed/);
  assert.deepEqual(data.suggestedIds, []);
});

test('invalid input, stale decisions and existing output paths stop before launching a command', t => {
  const { dir, run, write, out } = fixture(t);
  const marker = join(dir, 'should not exist');
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /REJECTED AND PENDING/);
  assert.match(help.stdout, /account and environment/);
  assert.equal(run().status, 2);
  writeFileSync(out, 'keep this');
  for (const args of [['--timeout', '99'], ['--max-trials', '33'], ['--format', 'xml'], ['--out', out]]) {
    assert.equal(run(...args, ...markFile, marker).status, 2);
  }
  assert.equal(readFileSync(out, 'utf8'), 'keep this');
  write('value.cjs', 'module.exports = 9;\n');
  const stale = run(...markFile, marker);
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /different snapshot/);
  assert.equal(existsSync(marker), false);
});
