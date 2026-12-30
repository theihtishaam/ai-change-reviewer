import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';
import { inspect, inspectDashboard } from '../lib/review.mjs';

function fixture(t, files) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-dashboard-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'editing'), target = join(dir, 'clean');
  mkdirSync(root);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'empty'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (args, cwd = root, input) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd, input, encoding: 'utf8', env, windowsHide: true });
  function write(path, data) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  git(['init', '-q']);
  git(['config', 'core.autocrlf', 'false']);
  git(['config', 'core.filemode', 'false']);
  for (const [path, data] of Object.entries(files)) write(path, data);
  git(['add', '--all']);
  git(['commit', '--allow-empty', '-q', '-m', 'test setup']);
  git(['worktree', 'add', '--quiet', '--detach', target, 'HEAD']);
  function apply(patch) {
    git(['apply', '--check', '--index', '--whitespace=nowarn', '-'], target, patch);
    git(['apply', '--index', '--whitespace=nowarn', '-'], target, patch);
  }
  return { root, target, write, git, apply, read: path => readFileSync(join(target, path), 'utf8') };
}

function acceptAll(files) {
  return Object.fromEntries(files.flatMap(file => (file.hunks.length ? file.hunks : [file]).map(h => [h.id, 'accepted'])));
}

test('dashboard uses three context lines, exact offsets and a source-free ordinary snapshot', t => {
  const before = Array.from({ length: 40 }, (_, i) => 'line ' + (i + 1));
  const { root, write, read, apply } = fixture(t, { 'note.txt': before.join('\n') + '\n' });
  const after = [...before];
  after.splice(18, 2);
  after.splice(2, 1, 'new one', 'new two', 'new three');
  write('note.txt', after.join('\n'));
  const plain = inspect(root), snapshot = inspectDashboard(root);
  assert.equal(snapshot.fingerprint, plain.fingerprint);
  assert.deepEqual(snapshot.findings, plain.findings);
  assert.doesNotMatch(JSON.stringify(plain), /new one|line 40|before|after|hunks|oldMode/);
  const [file] = snapshot.files;
  assert.deepEqual(file.before, before);
  assert.deepEqual(file.after, after);
  assert.equal(file.id, 'f1');
  assert.equal(file.unavailable, null);
  assert.deepEqual(file.hunks.map(h => [h.id, h.oldStart, h.oldCount, h.newStart, h.newCount]), [
    ['f1h1', 1, 6, 1, 8], ['f1h2', 16, 8, 18, 6], ['f1h3', 37, 4, 37, 4],
  ]);
  assert.deepEqual(file.hunks[0].rows[2], { type: 'remove', text: 'line 3', oldNo: 3, newNo: null, noNewline: false });
  assert.deepEqual(file.hunks[0].rows[3], { type: 'add', text: 'new one', oldNo: null, newNo: 3, noNewline: false });
  assert.deepEqual(file.hunks[2].rows.at(-1), { type: 'add', text: 'line 40', oldNo: null, newNo: 40, noNewline: true });
  assert.equal(acceptedPatch(snapshot.files, {}), '');
  const decisions = { f1h1: 'rejected', f1h2: 'accepted', f1h3: 'accepted' };
  const patch = acceptedPatch(snapshot.files, decisions);
  assert.doesNotMatch(patch, /new one/);
  assert.match(patch, /@@ -16,8 \+16,6 @@/);
  assert.match(patch, /@@ -37,4 \+35,4 @@/);
  assert.match(patch, /\\ No newline at end of file/);
  apply(patch);
  const partial = [...before];
  partial.splice(18, 2);
  assert.equal(read('note.txt'), partial.join('\n'));
});

test('browser-exported patch applies adds, deletes, exact renames, modes, CRLF and empty sides', t => {
  const old = 'a space \u96ea.txt', moved = 'renamed \u96ea.txt';
  const { root, target, write, git, read, apply } = fixture(t, {
    [old]: 'no final newline', 'old empty.txt': '', 'gone.txt': 'deleted',
    'bits.sh': 'echo hello\n', 'changed.txt': 'old\r\n\r\nsame\r\n', 'empty-now': 'removed\n', 'filled-now': '',
  });
  renameSync(join(root, old), join(root, moved));
  rmSync(join(root, 'old empty.txt'));
  rmSync(join(root, 'gone.txt'));
  write('new/empty.txt', '');
  write('new/has spaces [x].txt', 'a\n\nb');
  write('changed.txt', 'new\r\n\r\nsame\r\n');
  write('empty-now', '');
  write('filled-now', 'text');
  git(['update-index', '--chmod=+x', 'bits.sh']);
  const { files } = inspectDashboard(root);
  assert.equal(new Set(files.flatMap(f => [f.id, ...f.hunks.map(h => h.id)])).size,
    files.reduce((sum, f) => sum + 1 + f.hunks.length, 0));
  assert.equal(files.find(f => f.path === moved).previousPath, old);
  assert.deepEqual(files.find(f => f.path === 'changed.txt').after, ['new', '', 'same']);
  const browserPatch = runInNewContext('(' + acceptedPatch.toString() + ')', { TextEncoder });
  const patch = browserPatch(files, acceptAll(files));
  assert.equal(patch, acceptedPatch(files, acceptAll(files)));
  assert.match(patch, /old mode 100644\nnew mode 100755/);
  assert.match(patch, /similarity index 100%/);
  apply(patch);
  for (const name of [old, 'old empty.txt', 'gone.txt']) assert.equal(existsSync(join(target, name)), false);
  assert.equal(read(moved), 'no final newline');
  assert.equal(read('new/empty.txt'), '');
  assert.equal(read('new/has spaces [x].txt'), 'a\n\nb');
  assert.equal(read('changed.txt'), 'new\r\n\r\nsame\r\n');
  assert.equal(read('empty-now'), '');
  assert.equal(read('filled-now'), 'text');
  assert.match(git(['ls-files', '-s', '--', 'bits.sh'], target), /^100755 /);
});

test('withholds both versions on old, new, deleted and renamed sensitive content', t => {
  const marker = 'PRIVATE_DASHBOARD_TEST_CANARY';
  const { root, write } = fixture(t, {
    'used-to.js': 'const apiKey = "' + marker + '";\n',
    'removed': 'authorization: Bearer ' + marker + '\n',
    '.env.local': marker + '1', 'notes.txt': 'token=' + marker + '\n' + '\n'.repeat(30) + 'old\n',
  });
  write('used-to.js', 'redacted\n');
  rmSync(join(root, 'removed'));
  renameSync(join(root, '.env.local'), join(root, 'innocent.txt'));
  write('notes.txt', 'token=' + marker + '\n' + '\n'.repeat(30) + 'new\n');
  write('config.json', '{"client_secret":"' + marker + '"}');
  write('.ssh/settings', marker + '2');
  write('binary', Buffer.from('\0' + marker));
  write('invalid', Buffer.from([0xff, 0xfe]));
  write('large.txt', 'x'.repeat(4 * 1024 * 1024 + 1));
  write('dense', '\n'.repeat(100_001));
  const report = inspectDashboard(root);
  assert.equal(report.files.length, 10);
  assert.ok(!JSON.stringify(report).includes(marker));
  for (const f of report.files) {
    assert.equal(f.before, null, f.path);
    assert.equal(f.after, null, f.path);
    assert.deepEqual(f.hunks, []);
    assert.ok(f.unavailable);
    assert.throws(() => acceptedPatch([f], { [f.id]: 'accepted' }), /unavailable/);
  }
});

test('reports aggregate preview bounds and refuses partial mode or invalid path exports', t => {
  const { root, write, git } = fixture(t, { 'a.js': 'first\n' + 'middle\n'.repeat(8) + 'last\n' });
  write('a.js', 'new\n' + 'middle\n'.repeat(8) + 'updated\n');
  git(['update-index', '--chmod=+x', 'a.js']);
  write('b', 'line\n'.repeat(55_000));
  write('c', 'line\n'.repeat(55_000));
  const { files } = inspectDashboard(root);
  const [a, b, c] = files;
  assert.equal(a.hunks.length, 2);
  assert.equal(b.after.length, 55_000);
  assert.match(c.unavailable, /100,000/);
  assert.equal(c.after, null);
  assert.throws(() => acceptedPatch(files, { [a.hunks[0].id]: 'accepted' }), /entire file/);
  assert.throws(() => acceptedPatch([{ ...a, path: '../oops' }], acceptAll([a])), /Unsupported file path/);
});

test('exposes ordinary token handling but still hides literals, config and a second assignment', t => {
  const { root, write } = fixture(t, {});
  const source = [
    'type Access = { token: string, expiresAt: number }',
    'const token = process.env.API_TOKEN;',
    'const privateKey = readKey();',
    'const authorization = req.headers.authorization;',
    'function parse(token: string) { return token.length; }',
    'const registry = process.env.npm_config_registry;',
    'const id = "task-abcdefghijklmnop";',
    'const same = token === suppliedToken;',
  ];
  write('src/token.ts', source.join('\n'));
  const marker = 'PRIVATE_DASHBOARD_TEST_CANARY';
  write('src/login.ts', 'const token = process.env.API_TOKEN, password = "' + marker + '";');
  write('src/logout.ts', 'const apiKey = "process.env.' + marker + '";');
  write('src/fallback.ts', 'const password = process.env.PASSWORD || "' + marker + '";');
  write('src/headers.ts', 'fetch(url, { headers: { authorization: `Bearer ' + marker + '` } });');
  write('cache/token.json', JSON.stringify([marker]));
  write('staging.yml', 'token: process.env.' + marker);
  const report = inspectDashboard(root);
  assert.deepEqual(report.files.filter(f => !f.unavailable).map(f => f.path), ['src/token.ts']);
  assert.deepEqual(report.files.find(f => f.path === 'src/token.ts').after, source);
  assert.ok(!JSON.stringify(report).includes(marker));
});

test('net review and accepted patch use final working text after staging and Git CRLF conversion', t => {
  const { root, git, write, read, apply } = fixture(t, {
    'edit.txt': 'a\nb\nc\n', 'canceled.txt': 'unchanged\n',
  });
  git(['config', 'core.autocrlf', 'true']);
  write('edit.txt', 'a\r\nstaged\r\nc\r\n');
  write('canceled.txt', 'intermediate\r\n');
  write('added.txt', 'initial\r\n');
  git(['add', '--all']);
  write('edit.txt', 'a\r\nfinal\r\nc\r\n');
  write('canceled.txt', 'unchanged\r\n');
  write('added.txt', 'new\r\n');
  const index = readFileSync(join(root, '.git/index'));
  const report = inspectDashboard(root);
  assert.deepEqual(readFileSync(join(root, '.git/index')), index);
  assert.deepEqual(report.files.map(file => file.path), ['added.txt', 'edit.txt']);
  assert.doesNotMatch(JSON.stringify(report), /intermediate|staged|initial/);
  assert.deepEqual(report.totals, { added: 2, removed: 1 });
  assert.equal(report.fingerprint, inspect(root).fingerprint);
  const patch = acceptedPatch(report.files, acceptAll(report.files));
  assert.ok(!patch.includes('\r'));
  apply(patch);
  assert.equal(read('edit.txt').replace(/\r\n/g, '\n'), 'a\nfinal\nc\n');
  assert.equal(read('added.txt').replace(/\r\n/g, '\n'), 'new\n');
});
