import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const [major, minor] = process.versions.node.split('.').map(Number);
const sqlite = (major > 22 || (major === 22 && minor >= 13)) && process.getBuiltinModule('node:sqlite')?.DatabaseSync;
const requiresSqlite = { skip: sqlite ? false : 'Requires Node 22.13+ with node:sqlite' };
const schema = 'CREATE TABLE notes (ref TEXT PRIMARY KEY, body TEXT NOT NULL);';
const options = ['--schema', 'init.sql', '--table', 'notes', '--key', 'ref', '--field', 'body', '--format', 'json'];
const command = ['--', process.execPath, 'save note.mjs'];
const writer = `
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(process.env.ACR_DB);
const key = 'private-note-key', value = 'private-note-value';
db.prepare('INSERT INTO notes (ref, body) VALUES (?, ?)').run(key, value);
const saved = db.prepare('SELECT body FROM notes WHERE ref = ?').get(key);
db.close();
`;

function fixture(t) {
  const temp = realpathSync.native(tmpdir());
  const cwd = mkdtempSync(join(temp, 'acr-challenge-'));
  t.after(() => {
    assert.equal(dirname(cwd), temp);
    assert.equal(realpathSync.native(cwd), cwd);
    rmSync(cwd, { recursive: true, maxRetries: 3 });
  });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(git_|acr_db$|test_db_path$)/i.test(k)));
  const spawnOptions = { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 30_000 };
  const write = (name, content) => writeFileSync(join(cwd, name), content);
  write('init.sql', schema);
  function run(...args) {
    const result = spawnSync(process.execPath, [cli, ...args], spawnOptions);
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /private-note-(key|value)|private-child-(out|err)/);
    return result;
  }
  function challenge(source, expectedExit, ...flags) {
    write('save note.mjs', source + '\nconsole.log("private-child-out"); console.error("private-child-err");');
    const result = run('challenge', ...options, ...flags, ...command);
    assert.equal(result.status, expectedExit, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.demo, false);
    assert.deepEqual(report.target, { table: 'notes', key: 'ref', field: 'body' });
    assert.equal(report.runs.length, 1);
    assert.equal(report.runs[0].verdict, report.verdict);
    return report.runs[0];
  }
  return { cwd, write, run, challenge, spawnOptions };
}

test('challenge demo demonstrates a missing assertion and a working readback', requiresSqlite, t => {
  const { run } = fixture(t);
  const result = run('challenge', '--demo', '--format', 'json');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.demo, true);
  assert.equal(report.verdict, 'demonstrated');
  assert.deepEqual(report.runs.map(r => [r.label, r.verdict]), [
    ['Response only', 'missed'], ['Read after save', 'rejected'],
  ]);
});

test('a key-only assertion misses a wrong value in both trials', requiresSqlite, t => {
  const { challenge } = fixture(t);
  const result = challenge(writer + 'if (!saved) process.exitCode = 8;', 1);
  assert.equal(result.verdict, 'missed');
  const expected = [
    ['control', 'passed', 0, 1, 1, 1],
    ['drop', 'rejected', 8, 0, 0, 0],
    ['wrong-key', 'rejected', 8, 1, 0, 0],
    ['wrong-value', 'missed', 0, 1, 1, 0],
  ];
  assert.equal(result.cases.length, expected.length);
  for (const [fault, status, exit, rows, keys, exact] of expected) {
    const c = result.cases.find(item => item.fault === fault);
    assert.equal(c?.status, status, fault);
    assert.equal(c.trials.length, 2);
    for (const trial of c.trials) {
      assert.equal(trial.verified, true, trial.reason);
      assert.deepEqual([trial.exitCode, trial.rows, trial.keyMatches, trial.exactMatches], [exit, rows, keys, exact]);
    }
  }
});

test('a test using its own database path variable rejects all three faults on readback', requiresSqlite, t => {
  const { challenge } = fixture(t);
  const source = writer.replace('process.env.ACR_DB', 'process.env.TEST_DB_PATH');
  const result = challenge(source + 'if (saved?.body !== value) process.exitCode = 1;', 0, '--db-env', 'TEST_DB_PATH');
  assert.equal(result.verdict, 'rejected');
  assert.deepEqual(result.cases.map(c => c.status), ['passed', 'rejected', 'rejected', 'rejected']);
});

test('compare identifies the lost value assertion even when both controls pass outside Git', requiresSqlite, t => {
  const { write, run } = fixture(t);
  write('original.mjs', writer + 'if (saved?.body !== value) process.exitCode = 1;');
  write('proposed.mjs', writer + 'if (!saved) process.exitCode = 1;');
  const result = run('challenge', ...options, '--compare', '--', process.execPath, 'original.mjs',
    '--vs', process.execPath, 'proposed.mjs');
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.verdict, 'missed');
  assert.deepEqual(report.comparison, { newlyMissed: ['wrong-value'], newlyRejected: [], uncertain: [] });
  assert.deepEqual(report.runs.map(r => [r.label, r.verdict, r.cases[0].fault, r.cases[0].status]), [
    ['Original test', 'rejected', 'control', 'passed'],
    ['Proposed test', 'missed', 'control', 'passed'],
  ]);
});

test('a schema rejecting the injected value cannot count as a successful assertion', requiresSqlite, t => {
  const { write, challenge } = fixture(t);
  write('init.sql', "CREATE TABLE notes (ref TEXT PRIMARY KEY, body TEXT CHECK(body = 'private-note-value'));");
  const result = challenge(writer + 'if (saved?.body !== value) process.exitCode = 1;', 2);
  assert.equal(result.verdict, 'inconclusive');
  const fault = result.cases.find(c => c.fault === 'wrong-value');
  assert.equal(fault?.status, 'inconclusive');
  assert.equal(fault.trials[0].verified, false);
  assert.notEqual(fault.trials[0].exitCode, 0);
});

test('a zero-exit no-op and a crashing test both stop at the control', requiresSqlite, t => {
  const { challenge } = fixture(t);
  for (const [source, exit] of [['', 0], [writer + 'throw new Error("private-child-err");', 1]]) {
    const result = challenge(source, 2);
    assert.equal(result.verdict, 'inconclusive');
    assert.equal(result.cases.length, 1);
    const [control] = result.cases;
    assert.equal(control.fault, 'control');
    assert.equal(control.status, 'inconclusive');
    assert.equal(control.trials[0].exitCode, exit);
  }
});

test('a successful first control cannot mask a flaky second trial', requiresSqlite, t => {
  const { challenge } = fixture(t);
  const source = `import { existsSync, writeFileSync } from 'node:fs';
    ${writer}
    if (existsSync('attempted')) process.exitCode = 6;
    else writeFileSync('attempted', 'yes');`;
  const result = challenge(source, 2);
  assert.equal(result.verdict, 'inconclusive');
  assert.deepEqual(result.cases.map(c => c.fault), ['control']);
  assert.deepEqual(result.cases[0].trials.map(t => [t.verified, t.exitCode]), [[true, 0], [true, 6]]);
});

test('ordinary review and invalid challenge input never launch a child test', requiresSqlite, t => {
  const { cwd, write, run, spawnOptions } = fixture(t);
  assert.equal(spawnSync('git', ['init', '-q'], spawnOptions).status, 0);
  write('save note.mjs', "import { writeFileSync } from 'node:fs'; writeFileSync('started', 'yes');");
  assert.equal(run('review', '--format', 'json').status, 0);
  assert.equal(run('review', ...options, ...command).status, 2);
  assert.equal(run('challenge', '--demo', ...command).status, 2);
  assert.equal(run('challenge', ...options).status, 2);
  assert.equal(run('challenge', ...options, '--db-env', 'PATH', ...command).status, 2);
  assert.equal(run('challenge', ...options, '--compare', ...command, '--vs').status, 2);
  write('init.sql', schema + " INSERT INTO notes VALUES ('private-note-key','private-note-value');");
  assert.equal(run('challenge', ...options, ...command).status, 2);
  assert.equal(existsSync(join(cwd, 'started')), false);
});
