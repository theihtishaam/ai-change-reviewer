import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

function fixture(t) {
  const temp = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(temp, 'acr-cli-dashboard-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), temp);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const cwd = join(dir, 'project');
  mkdirSync(cwd);
  const options = {
    cwd, windowsHide: true, encoding: 'utf8',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_.*|TEMP|TMP|TMPDIR)$/i.test(key))),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty'), TMP: dir, TEMP: dir, TMPDIR: dir,
    },
  };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], options);
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], options);
  function dashboard(status, ...args) {
    const result = run('dashboard', ...args);
    assert.equal(result.status, status, result.stderr);
    const url = result.stdout.split(/\r?\n/).find(line => line.startsWith('file://'));
    assert.ok(url, result.stdout);
    const path = fileURLToPath(url);
    assert.equal(dirname(path), dir);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0);
    return { path, html: readFileSync(path, 'utf8'), message: result.stdout };
  }
  return { cwd, dir, run, git, dashboard };
}

test('dashboard demo is self-contained and supports independent decisions on one file', () => {
  const report = dashboardDemo();
  assert.equal(report.demo, true);
  assert.equal(report.verdict, 'blocked');
  assert.deepEqual(new Set(report.files.map(file => file.kind)), new Set(['added', 'modified', 'renamed', 'deleted']));
  assert.ok(report.findings.some(f => f.title === 'Outside the agreed scope'));
  assert.ok(report.findings.some(f => f.title === 'Skipped or isolated test'));
  const [first, second] = report.files[0].hunks;
  const patch = acceptedPatch(report.files, { [first.id]: 'accepted', [second.id]: 'rejected' });
  assert.match(patch, /MAX_ATTEMPTS = 3/);
  assert.doesNotMatch(patch, /console\.debug|capturePayments/);
});

test('dashboard writes unique private files outside the project and honors explicit output paths', t => {
  const { cwd, dir, dashboard, run } = fixture(t);
  const a = dashboard(0, '--demo');
  const b = dashboard(1, '--demo', '--strict');
  assert.notEqual(a.path, b.path);
  assert.match(a.path, /\.html$/);
  assert.match(a.html, /<!doctype html>/i);
  assert.match(a.html, /MAX_ATTEMPTS/);
  assert.match(a.message, /demo dashboard/i);
  const target = join(dir, 'review #1.html');
  const custom = dashboard(0, '--demo', '--out', target);
  assert.equal(custom.path, target);
  writeFileSync(target, 'keep my work');
  assert.equal(run('dashboard', '--demo', '--out', target).status, 2);
  assert.equal(readFileSync(target, 'utf8'), 'keep my work');
  assert.deepEqual(readdirSync(cwd), []);
});

test('dashboard uses the chosen base, real check evidence and scope, with source confined to HTML', t => {
  const { cwd, dashboard, run, git } = fixture(t);
  git('init', '-q');
  const file = join(cwd, 'total.mjs');
  writeFileSync(file, 'export const ORIGINAL_VALUE = 2;\n');
  git('add', 'total.mjs');
  git('commit', '-qm', 'base');
  git('tag', 'baseline');
  writeFileSync(file, 'export const REVISED_VALUE = 3;\n');
  git('commit', '-qam', 'revision');
  const pass = run('check', 'total-unit', '--base', 'baseline', '--', process.execPath, '-e', 'process.exit(0)');
  assert.equal(pass.status, 0, pass.stderr);
  const args = ['--base', 'baseline', '--require', 'total-unit', '--strict'];
  const correct = dashboard(0, ...args, '--allow', 'total.mjs');
  assert.match(correct.message, /private/);
  assert.doesNotMatch(correct.message, /ORIGINAL_VALUE|REVISED_VALUE/);
  assert.match(correct.html, /ORIGINAL_VALUE/);
  assert.match(correct.html, /REVISED_VALUE/);
  assert.match(correct.html, /total-unit/);
  const plain = run('review', ...args, '--format', 'json');
  assert.equal(plain.status, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout, /ORIGINAL_VALUE|REVISED_VALUE/);
  assert.ok(correct.html.includes(JSON.parse(plain.stdout).fingerprint));
  const scope = dashboard(1, ...args, '--allow', 'test', '--allow', 'src');
  assert.match(scope.html, /Outside the agreed scope/);
  writeFileSync(file, 'export const LATEST_VALUE = 4;\n');
  const stale = dashboard(1, ...args);
  assert.match(stale.html, /LATEST_VALUE/);
  assert.match(stale.message, /blocked/);
  writeFileSync(join(cwd, '.env'), 'CANARY_SHOULD_BE_WITHHELD');
  const missing = dashboard(1, ...args, '--require', 'missing-integration');
  assert.match(missing.html, /missing-integration/);
  assert.doesNotMatch(missing.html, /CANARY_SHOULD_BE_WITHHELD/);
  assert.equal(readFileSync(file, 'utf8'), 'export const LATEST_VALUE = 4;\n');
  assert.equal(git('diff', '--cached', '--name-only'), '');
});

test('dashboard help and invalid options never create a report or run a command', t => {
  const { dir, run } = fixture(t);
  const help = run('dashboard', '--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--demo/);
  assert.match(help.stdout, /source code/);
  for (const args of [
    ['--demo', '--base', 'main'], ['--demo', '--allow', 'src'], ['--demo', '--require', 'unit'],
    ['--format', 'json'], ['--', 'node', '-e', 'process.exit(0)'],
  ]) assert.equal(run('dashboard', ...args).status, 2, args.join(' '));
  assert.deepEqual(readdirSync(dir), ['project']);
});
