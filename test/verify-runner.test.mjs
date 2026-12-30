import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runTrial } from '../lib/verify-runner.mjs';

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-test-runner-'));
  const root = join(dir, process.platform === 'win32' ? 'work; sample' : 'work: sample');
  mkdirSync(root);
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'unused'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true }).trim();
  function write(name, data) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), data);
  }
  function commit() {
    git('commit', '--allow-empty', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  git('init', '--quiet', '--template=');
  git('config', 'core.autocrlf', 'false');
  return { dir, root, git, write, commit };
}

const node = code => [process.execPath, '-e', code];
const patch = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-base\n+patched\n';

test('each trial uses fresh committed blobs and a separate index, ignoring source filters, staged and local files', async t => {
  const { root, dir, git, write, commit } = fixture(t);
  write('.gitignore', 'ignored.txt\nnode_modules/\n');
  write('.gitattributes', 'value.txt filter=trap\nkeep.txt export-ignore\nraw.txt export-subst\n');
  write('value.txt', 'base\n');
  write('keep.txt', 'included');
  write('raw.txt', '$Format:%H$\r\n');
  write('nested/empty', '');
  write('nested/large.bin', Buffer.alloc(12 * 1024 * 1024 + 1, 0xab));
  write('check.cjs', `
    const fs = require('node:fs'), assert = require('node:assert/strict');
    const [expected, marker, literal] = process.argv.slice(2);
    fs.appendFileSync(marker, process.cwd() + '\\n');
    assert.equal(literal, 'arg with spaces ; $ !');
    assert.equal(process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES, undefined);
    for (const p of ['.git', 'untracked.txt', 'ignored.txt', 'node_modules', 'staged.txt', 'prior']) {
      assert.equal(fs.existsSync(p), false);
    }
    assert.equal(fs.readFileSync('value.txt', 'utf8'), expected + '\\n');
    assert.equal(fs.readFileSync('keep.txt', 'utf8'), 'included');
    assert.equal(fs.readFileSync('raw.txt', 'utf8'), '$Format:%H$\\r\\n');
    assert.equal(fs.statSync('nested/empty').size, 0);
    const big = fs.readFileSync('nested/large.bin');
    assert.equal(big.length, 12 * 1024 * 1024 + 1);
    assert.equal(big.at(-1), 0xab);
    fs.writeFileSync('value.txt', 'temporary edit');
    fs.writeFileSync('prior', 'unique each trial');
  `);
  git('add', '--all');
  const base = commit();
  write('staged.txt', 'proposed');
  git('add', 'staged.txt');
  write('untracked.txt', 'draft');
  write('node_modules/dependency/index.js', 'unavailable');
  write('ignored.txt', 'local settings');
  write('value.txt', 'working tree');
  git('config', 'filter.trap.smudge', 'exit 1');
  git('config', 'filter.trap.required', 'true');
  const snapshot = () => readdirSync(root, { recursive: true }).sort().map(name => {
    const path = join(root, name);
    return [name, lstatSync(path).isFile() ? readFileSync(path) : null];
  });
  const before = snapshot();
  const marker = join(dir, 'trial-cwds');
  for (const [expected, change] of [['base', ''], ['patched', patch]]) {
    const args = [process.execPath, 'check.cjs', expected, marker, 'arg with spaces ; $ !'];
    const outcome = await runTrial(root, base, change, args, 10_000);
    assert.equal(outcome.status, 'passed', JSON.stringify(outcome));
    assert.equal(outcome.exitCode, 0);
    assert.ok(Number.isSafeInteger(outcome.durationMs) && outcome.durationMs >= 0);
    assert.deepEqual(snapshot(), before);
  }
  const folders = readFileSync(marker, 'utf8').trim().split('\n');
  assert.equal(new Set(folders).size, 2);
  for (const path of folders) {
    assert.ok(!path.startsWith(root));
    assert.equal(existsSync(dirname(path)), false);
  }
});

test('an empty base supports a clean control and a patch with a new executable file', async t => {
  const { root } = fixture(t);
  const control = await runTrial(root, 'empty', '', node("process.exit(require('fs').readdirSync('.').length)"), 5000);
  assert.equal(control.status, 'passed');
  const add = 'diff --git a/bin/demo b/bin/demo\nnew file mode 100755\n--- /dev/null\n+++ b/bin/demo\n@@ -0,0 +1 @@\n+test\n';
  const args = node(`const fs = require('node:fs');
    if (fs.readFileSync('bin/demo','utf8') !== 'test\\n') process.exit(2);
    if (process.platform !== 'win32' && !(fs.statSync('bin/demo').mode & 0o100)) process.exit(3);`);
  assert.equal((await runTrial(root, 'empty', add, args, 5000)).status, 'passed');
  assert.equal(existsSync(join(root, 'bin')), false);
});

test('reports failures, unavailable commands and timeout without recording arguments or output', async t => {
  const { root } = fixture(t);
  const sentinel = 'PRIVATE_TRIAL_MARKER_ABCD';
  const failure = await runTrial(root, 'empty', '', node(`console.error('${sentinel}'); process.exit(17)`), 5000);
  assert.equal(failure.status, 'failed');
  assert.equal(failure.exitCode, 17);
  assert.ok(!JSON.stringify(failure).includes(sentinel));
  for (const [argv, error] of [
    [[join(root, sentinel)], /start/],
    [node('setTimeout(() => {}, 60000)'), /timed out/],
  ]) {
    const outcome = await runTrial(root, 'empty', '', argv, 150);
    assert.equal(outcome.status, 'unresolved');
    assert.equal(outcome.exitCode, null);
    assert.match(outcome.reason, error);
    assert.ok(!JSON.stringify(outcome).includes(sentinel));
  }
});

test('refuses unsupported base entries or malformed patches before launching any command', async t => {
  const { root, dir, git, write, commit } = fixture(t);
  write('value.txt', 'another line\n');
  git('add', 'value.txt');
  const base = commit();
  git('update-index', '--add', '--cacheinfo', '120000', git('rev-parse', 'HEAD:value.txt'), 'link');
  const symlink = commit();
  git('update-index', '--force-remove', 'link');
  git('update-index', '--add', '--cacheinfo', '160000', base, 'nested');
  const gitlink = commit();
  const marker = join(dir, 'ran');
  const args = [...node("require('node:fs').writeFileSync(process.argv[1], 'ran')"), marker];
  for (const [input, change, reason] of [
    [base, patch, /patch/], [base, 'not a patch', /patch/],
    [symlink, '', /symlinks/], [gitlink, '', /submodules/], ['HEAD', '', /arguments/],
  ]) {
    const outcome = await runTrial(root, input, change, args, 5000);
    assert.equal(outcome.status, 'unresolved');
    assert.equal(outcome.exitCode, null);
    assert.match(outcome.reason, reason);
    assert.equal(existsSync(marker), false);
  }
});

test('refuses temporary storage inside the source checkout without creating anything there', async t => {
  const { root } = fixture(t);
  const snapshot = readdirSync(root, { recursive: true }).sort();
  const keys = ['TEMP', 'TMP', 'TMPDIR'];
  const saved = keys.map(key => process.env[key]);
  try {
    for (const key of keys) process.env[key] = root;
    const outcome = await runTrial(root, 'empty', '', node('process.exit(0)'), 5000);
    assert.equal(outcome.status, 'unresolved');
    assert.match(outcome.reason, /outside/);
    assert.deepEqual(readdirSync(root, { recursive: true }).sort(), snapshot);
  } finally {
    keys.forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    });
  }
});
