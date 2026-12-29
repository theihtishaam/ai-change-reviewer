import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { inspect } from '../lib/review.mjs';

function repo(t) {
  const home = realpathSync.native(tmpdir());
  const tmp = mkdtempSync(join(home, 'review-fixture-'));
  const root = join(tmp, 'work');
  mkdirSync(root);
  t.after(() => {
    assert.equal(realpathSync.native(tmp), tmp);
    assert.equal(dirname(tmp), home);
    rmSync(tmp, { recursive: true, maxRetries: 3 });
  });
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
      GIT_CONFIG_GLOBAL: join(tmp, 'empty'), GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  function write(path, text) {
    const absolute = join(root, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
  }
  function snapshot() {
    git('add', '--all');
    git('commit', '-q', '-m', 'synthetic baseline');
    return git('rev-parse', 'HEAD');
  }
  return { root, tmp, write, git, snapshot };
}

test('unborn HEAD includes staged and untracked files, without storing source text or reviewing its own evidence', t => {
  const { root, git, write } = repo(t);
  const empty = inspect(root);
  assert.equal(empty.base, 'empty');
  assert.deepEqual(empty.files, []);
  write('src/new client.js', 'const apiKey = "PRIVATE_CANARY_9021";\n');
  git('add', 'src/new client.js');
  write('.env.local', 'SECRET=PRIVATE_CANARY_9021\n');
  write('tmp.dat', Buffer.from([0, 1, 255]));
  const report = inspect(root);
  assert.deepEqual(report.files.map(f => f.path), ['.env.local', 'src/new client.js', 'tmp.dat']);
  assert.equal(report.files[2].binary, true);
  assert.deepEqual(report.totals, { added: 2, removed: 0 });
  assert.match(report.fingerprint, /^[0-9a-f]{64}$/);
  assert.ok(report.findings.some(f => f.title.includes('Sensitive')));
  assert.ok(report.findings.some(f => f.title.includes('credential') && f.line === 1));
  assert.ok(report.findings.some(f => f.title.includes('without new test')));
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_CANARY|const apiKey/);
  write('.ai-change-reviewer/receipt.json', 'sensitive');
  assert.deepEqual(inspect(root), report);
  write('tmp.dat', Buffer.from([0, 2, 255]));
  assert.notEqual(inspect(root).fingerprint, report.fingerprint);
});

test('refuses evidence supplied by the Git index or the baseline, even after a staged deletion', t => {
  const { root, git, write, snapshot } = repo(t);
  write('.ai-change-reviewer/check.json', 'untrusted');
  git('add', '-f', '.ai-change-reviewer/check.json');
  assert.throws(() => inspect(root), /Tracked .ai-change-reviewer/);
  snapshot();
  git('rm', '-q', '--cached', '.ai-change-reviewer/check.json');
  assert.throws(() => inspect(root), /Tracked .ai-change-reviewer/);
});

test('net edits use the final bytes, including unstaged edits after staging, deleted files and exact moves', t => {
  const { root, git, write, snapshot } = repo(t);
  const unicode = 'src/\u652f\u4ed8 \u{1f9ea} version.js';
  write('src/a.js', 'one\ntwo\nthree\nfour\nfive\n');
  write('src/b.js', 'old\n');
  write('src/original.js', 'stable\n');
  write('delete me.txt', 'gone\nlast line');
  const base = snapshot();
  assert.deepEqual(inspect(root).files, []);
  write('src/a.js', 'intermediate\n');
  write('src/b.js', 'intermediate\n');
  git('add', '--all');
  write('src/a.js', 'one\nnew\nthree\nconsole.log(x)\nfive\n');
  write('src/b.js', 'old\n');
  renameSync(join(root, 'src/original.js'), join(root, unicode));
  rmSync(join(root, 'delete me.txt'));
  const report = inspect(root);
  assert.equal(report.base, base);
  assert.deepEqual(report.files.map(f => [f.kind, f.path]), [
    ['deleted', 'delete me.txt'], ['modified', 'src/a.js'], ['renamed', unicode],
  ]);
  assert.equal(report.files[2].previousPath, 'src/original.js');
  assert.equal(report.files[1].previousPath, undefined);
  assert.deepEqual(report.totals, { added: 2, removed: 4 });
  assert.ok(report.findings.some(f => f.title.includes('Debug') && f.line === 4));
  git('add', '--all');
  assert.deepEqual(inspect(root), report);
  write('src/a.js', 'one\nNEW\nthree\nconsole.log(x)\nfive\n');
  assert.notEqual(inspect(root).fingerprint, report.fingerprint);
});

test('an explicit revision covers committed work plus local edits and rejects options, ranges and invalid commits', t => {
  const { root, write, snapshot } = repo(t);
  write('api.test.js', 'test("p", () => {\n  expect(result).toBe(3)\n})\n');
  const base = snapshot();
  write('api.test.js', 'test.skip("p", () => {\n})\n');
  snapshot();
  write('package.json', '{}\n');
  const report = inspect(root, base);
  assert.deepEqual(inspect(root, 'HEAD~1'), report);
  assert.equal(report.files.length, 2);
  assert.ok(report.files[0].test);
  for (const term of ['Skipped', 'Fewer test assertions', 'Dependencies']) {
    assert.ok(report.findings.some(f => f.title.includes(term)), term);
  }
  for (const bad of ['--help', '../main', 'HEAD..main', 'HEAD; git status', 'missingbranch', 'HEAD:package.json', '']) {
    assert.throws(() => inspect(root, bad), /base|commit/);
  }
});

test('honors Git ignores and does not execute clean filters, fsmonitor or external diff', t => {
  const { root, write, snapshot, git } = repo(t);
  write('file.js', 'before\n');
  write('.gitignore', 'ignored.js\n');
  snapshot();
  write('ignored.js', 'NOT_SHOWN_ANYWHERE');
  write('.gitattributes', '*.js filter=example diff=example\n');
  const command = 'echo INVOKED > called.txt';
  git('config', 'core.fsmonitor', command);
  git('config', 'filter.example.clean', command);
  git('config', 'diff.example.textconv', command);
  git('config', 'diff.external', command);
  write('file.js', 'after\n');
  const index = readFileSync(join(root, '.git/index'));
  assert.deepEqual(inspect(root).files.map(item => item.path), ['.gitattributes', 'file.js']);
  assert.equal(existsSync(join(root, 'called.txt')), false);
  assert.deepEqual(readFileSync(join(root, '.git/index')), index);
});

test('handles several baseline blobs in a single batch, without flagging quoted fixture code', t => {
  const { root, write, snapshot, git } = repo(t);
  write('src/contest.js', 'const score = 1;\n');
  write('specs/parser.js', 'const value = null;\n');
  write('specs/raw.dat', Buffer.from([1, 0, 2, 3]));
  snapshot();
  write('src/contest.js', 'const score = 2;\n');
  write('specs/parser.js', 'const value = "test.skip()";\n');
  write('specs/raw.dat', Buffer.from([0, 1, 4, 3]));
  const report = inspect(root);
  assert.deepEqual(report.totals, { added: 2, removed: 2 });
  assert.equal(report.files.find(f => f.path === 'src/contest.js').test, false);
  assert.deepEqual(report.findings, []);
  git('update-index', '--skip-worktree', 'src/contest.js');
  assert.throws(() => inspect(root), /skip-worktree/);
});

test('never follows a link replacing a tracked directory into an external location', t => {
  const { root, tmp, write, snapshot } = repo(t);
  write('folder/code.js', 'original\n');
  snapshot();
  const outside = join(tmp, 'outside');
  renameSync(join(root, 'folder'), outside);
  try { symlinkSync(outside, join(root, 'folder'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows denied junction creation.');
    throw error;
  }
  const initial = inspect(root);
  assert.ok(initial.files.some(f => f.path === 'folder/code.js' && f.kind === 'deleted'));
  writeFileSync(join(outside, 'code.js'), 'debugger;\n');
  assert.deepEqual(inspect(root), initial);
});

test('line-ending conversion, Unicode, literal filenames and large changes have stable results', t => {
  const { root, write, snapshot, git } = repo(t);
  write('eol.js', 'const n = 0;\n');
  snapshot();
  git('config', 'core.autocrlf', 'true');
  write('eol.js', 'const n = 0;\r\n');
  assert.deepEqual(inspect(root).files, []);
  const name = process.platform === 'win32' ? '-x  [report].txt' : '-x  [a]\n\treport.txt';
  write(name, 'a\nb\n');
  write('large.data', Buffer.alloc(4 * 1024 * 1024 + 1, 7));
  const report = inspect(root);
  assert.equal(report.files[0].path, name);
  assert.equal(report.files[0].added, 2);
  assert.ok(report.findings.some(item => item.title.includes('Large file')));
  assert.deepEqual(inspect(root), report);
});
