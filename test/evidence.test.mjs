import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readChecks, runCheck } from '../lib/evidence.mjs';

function fixture(t) {
  const temp = mkdtempSync(join(fs.realpathSync.native(tmpdir()), 'review-evidence-'));
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(temp, 'work tree');
  mkdirSync(root);
  const input = join(root, 'input.txt');
  writeFileSync(input, 'version-one');
  const snapshot = () => ({ fingerprint: readFileSync(input, 'utf8') });
  const dir = join(root, '.ai-change-reviewer');
  const records = () => readdirSync(dir).filter(file => file.endsWith('.json')).map(file => join(dir, file));
  const run = (name, program, ...args) => runCheck(root, name, [process.execPath, '-e', program, ...args], snapshot);
  const read = required => readChecks(root, snapshot().fingerprint, required);
  return { temp, root, dir, input, snapshot, records, run, read };
}

test('fresh and required checks are local, redacted, Git-ignored and replaced by name', async t => {
  const f = fixture(t);
  const git = (...args) => execFileSync('git', args, { cwd: f.root, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  assert.deepEqual(f.read(['unit', 'unit']), [{ name: 'unit', status: 'missing' }]);
  assert.deepEqual(readdirSync(f.root).sort(), ['.git', 'input.txt']);
  const result = await f.run('unit', 'console.log("output-marker"); process.exit(process.argv[1] === "arg-marker & |" ? 0 : 7)', 'arg-marker & |');
  assert.equal(result.status, 'passed');
  assert.equal(result.exitCode, 0);
  assert.ok(Number.isInteger(result.durationMs) && result.durationMs >= 0);
  assert.deepEqual(f.read(['unit', 'visual']), [result, { name: 'visual', status: 'missing' }]);
  assert.equal(git('status', '--porcelain', '--untracked-files=all').trim(), '?? input.txt');
  assert.equal(f.records().length, 1);
  assert.doesNotMatch(readFileSync(f.records()[0], 'utf8'), /arg-marker|output-marker|process\.exit|version-one/);
  const failed = await f.run('unit', 'process.exit(9)');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 9);
  assert.deepEqual(f.read(), [failed]);
  assert.equal(f.records().length, 1);
  const missing = await runCheck(f.root, 'Unit', [join(f.temp, 'nonexistent-executable')], f.snapshot);
  assert.equal(missing.status, 'failed');
  assert.equal(missing.exitCode, null);
  assert.deepEqual(f.read(), [missing, failed]);
});

test('evidence becomes stale on a subsequent edit and stays stale if a passing command edited a file', async t => {
  const f = fixture(t);
  await f.run('lint', 'process.exit(0)');
  writeFileSync(f.input, 'version-two');
  assert.equal(f.read()[0].status, 'stale');
  const seen = [];
  const changed = await runCheck(f.root, 'lint', [process.execPath, '-e',
    'require("node:fs").writeFileSync("input.txt", "version-three")'], () => {
    const state = f.snapshot();
    seen.push(state.fingerprint);
    return state;
  });
  assert.deepEqual(seen, ['version-two', 'version-three']);
  assert.equal(changed.status, 'stale');
  assert.equal(changed.exitCode, 0);
  assert.deepEqual(f.read(), [changed]);
  assert.deepEqual(readChecks(f.root, 'version-two'), [changed]);
  const rerun = await f.run('lint', 'process.exit(0)');
  assert.equal(rerun.status, 'passed');
  assert.deepEqual(f.read(), [rerun]);
});

test('a broken final inspection cannot leave an earlier successful record active', async t => {
  const f = fixture(t);
  await f.run('unit', 'process.exit(0)');
  let snapshots = 0;
  await assert.rejects(runCheck(f.root, 'unit', [process.execPath, '-e', 'process.exit(0)'], () => {
    if (++snapshots > 1) throw new Error('Inspection failed');
    return f.snapshot();
  }), /Inspection failed/);
  assert.equal(f.read()[0].status, 'failed');
  assert.equal(f.read()[0].exitCode, null);
});

test('invalid input is rejected before launching a command or writing evidence', async t => {
  const f = fixture(t);
  for (const name of ['.', '../escape', '_unsafe', 'bad name', 'x'.repeat(65), 'unit\n']) {
    await assert.rejects(f.run(name, 'process.exit(0)'), /Check names/);
    assert.throws(() => f.read([name]), /Check names/);
  }
  for (const args of [[], [' '], [process.execPath, null], ['invalid\0command']]) {
    await assert.rejects(runCheck(f.root, 'unit', args, f.snapshot), /executable/);
  }
  assert.deepEqual(readdirSync(f.root), ['input.txt']);
  assert.equal((await f.run('A.1_unit-win32', 'process.exit(0)')).status, 'passed');
});

test('changing a failed result to a pass, oversized data and malformed JSON fail closed', async t => {
  const f = fixture(t);
  await f.run('unit', 'process.exit(3)');
  const [path] = f.records();
  const saved = readFileSync(path, 'utf8');
  for (const tampered of [saved.replace('"exitCode":3', '"exitCode":0'), 'x'.repeat(2048), '{}', '{']) {
    writeFileSync(path, tampered);
    assert.throws(() => f.read(), /Unsafe or corrupt/);
    await assert.rejects(f.run('unit', 'process.exit(0)'), /Unsafe or corrupt/);
  }
});

test('a command replacing the evidence directory cannot redirect the final result', async t => {
  const f = fixture(t);
  await assert.rejects(f.run('unit', [
    'const fs = require("node:fs"), dir = ".ai-change-reviewer";',
    'fs.renameSync(dir, "old-store");',
    'fs.mkdirSync(dir);',
    'fs.writeFileSync(dir + "/.gitignore", "*\\n");',
  ].join('\n')), /Unsafe or corrupt/);
  assert.deepEqual(f.read(['unit']), [{ name: 'unit', status: 'missing' }]);
});

// Exercise rejection even in Windows sandboxes where creating actual links is
// forbidden. The two tests below also exercise live links on supporting hosts.
test('guard rejects link metadata on the directory, ignore file and result', async t => {
  const f = fixture(t);
  await f.run('unit', 'process.exit(0)');
  const [path] = f.records();
  const lstat = fs.lstatSync;
  let target;
  const fake = t.mock.method(fs, 'lstatSync', (name, options) => {
    const info = lstat(name, options);
    if (name === target) {
      if (info.isDirectory()) info.isSymbolicLink = () => true;
      else info.nlink = 2n;
    }
    return info;
  });
  syncBuiltinESMExports();
  try {
    for (target of [f.dir, join(f.dir, '.gitignore'), path]) {
      assert.throws(() => f.read(), /Unsafe or corrupt/, target);
      await assert.rejects(f.run('unit', 'process.exit(0)'), /Unsafe or corrupt/);
    }
  } finally {
    fake.mock.restore();
    syncBuiltinESMExports();
  }
});

test('symlinked evidence directories cannot redirect reads or writes', async t => {
  const f = fixture(t);
  const outside = join(f.temp, 'outside');
  mkdirSync(outside);
  try { symlinkSync(outside, f.dir, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('Cannot create a directory link on this filesystem.');
    throw error;
  }
  assert.throws(() => f.read(), /Unsafe or corrupt/);
  await assert.rejects(f.run('unit', 'process.exit(0)'), /Unsafe or corrupt/);
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(f.dir);
});

test('linked evidence files cannot redirect reads or writes', async t => {
  const f = fixture(t);
  await f.run('unit', 'process.exit(4)');
  const [path] = f.records();
  const original = readFileSync(path, 'utf8');
  const alias = join(f.temp, 'record');
  try { linkSync(path, alias); }
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('Cannot create a hard link on this filesystem.');
    throw error;
  }
  assert.throws(() => f.read(), /Unsafe or corrupt/);
  await assert.rejects(f.run('unit', 'process.exit(0)'), /Unsafe or corrupt/);
  assert.equal(readFileSync(alias, 'utf8'), original);
});
