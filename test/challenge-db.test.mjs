import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const [major, minor] = process.versions.node.split('.').map(Number);
const sqlite = (major > 22 || (major === 22 && minor >= 13)) && process.getBuiltinModule('node:sqlite');
const { prepare, observe } = sqlite ? await import('../lib/challenge-db.mjs') : {};
const trial = sqlite ? test : test.skip;
const spec = { table: 'notes', key: 'id', field: 'body' };
const schema = 'CREATE TABLE notes(id TEXT PRIMARY KEY, body TEXT COLLATE NOCASE) WITHOUT ROWID;';
const key = "private'key";
const body = 'private-body-\u732b';

function fixture(t) {
  const root = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(root, 'acr-sqlite-test-'));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(dir)), root);
    assert.equal(realpathSync.native(dir), dir);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const file = join(dir, 'trial.db');
  writeFileSync(file, '', { flag: 'wx' });
  return file;
}

function execute(file, sql, ...args) {
  const db = new sqlite.DatabaseSync(file);
  try { db.prepare(sql).run(...args); } finally { db.close(); }
}

function unverified(report) {
  assert.deepEqual(report, { verified: false, rows: null, keyMatches: null, exactMatches: null, reason: report.reason });
  assert.ok(report.reason && !report.reason.includes('private'));
}

for (const [fault, rows, keyMatches, exactMatches] of [
  ['control', 1, 1, 1], ['drop', 0, 0, 0], ['wrong-key', 1, 0, 0], ['wrong-value', 1, 1, 0],
]) {
  trial('independent read verifies only the requested trial: ' + fault, t => {
    const file = fixture(t);
    prepare(file, schema, spec, fault);
    execute(file, 'INSERT INTO notes VALUES (?, ?)', key, body);
    const before = readFileSync(file);
    assert.deepEqual(observe(file, spec, fault), { verified: true, rows, keyMatches, exactMatches, reason: null });
    unverified(observe(file, spec, fault === 'control' ? 'drop' : 'control'));
    assert.deepEqual(readFileSync(file), before);
  });
}

trial('ordinary quoted identifiers and SQL keywords work', t => {
  const file = fixture(t);
  const target = { table: 'order', key: 'from', field: 'to' };
  prepare(file, 'CREATE TABLE "order"("from" TEXT, "to" TEXT)', target, 'wrong-key');
  execute(file, 'INSERT INTO "order" VALUES (?, ?)', key, body);
  assert.ok(observe(file, target, 'wrong-key').verified);
});

trial('rejects invalid identifiers, nonempty files and external-file SQL without writing', t => {
  const file = fixture(t);
  for (const options of [{ key: 'BODY' }, { table: 'main.notes' }, { field: 'body";--' }, { key: '' }]) {
    assert.throws(() => prepare(file, schema, { ...spec, ...options }, 'drop'), /Cannot prepare/);
  }
  assert.throws(() => prepare(file, schema, spec, 'surprise'), /Cannot prepare/);
  for (const command of ["AtTaCh ':memory:' AS secondary", 'VACUUM', 'detach secondary']) {
    assert.throws(() => prepare(file, schema + command, spec, 'drop'), /Cannot prepare/);
  }
  assert.equal(readFileSync(file).length, 0);
  execute(file, schema);
  const before = readFileSync(file);
  assert.throws(() => prepare(file, 'DROP TABLE notes; ' + schema, spec, 'control'), /Cannot prepare/);
  assert.deepEqual(readFileSync(file), before);
});

trial('requires an empty real table and two ordinary writable columns', t => {
  for (const sql of [
    'CREATE TABLE other(id TEXT, body TEXT)',
    'CREATE TABLE notes(id TEXT, payload TEXT)',
    'CREATE TABLE notes(id TEXT, body TEXT AS (upper(id)))',
    'CREATE VIEW notes AS SELECT 1 AS id, 2 AS body WHERE 0',
    'BEGIN; ' + schema,
    schema + "INSERT INTO notes VALUES ('private-key', 'private-value')",
  ]) {
    assert.throws(() => prepare(fixture(t), sql, spec, 'drop'), /Cannot prepare/);
  }
});

trial('empty, ambiguous and rolled back writes cannot establish a lost row', t => {
  const file = fixture(t);
  prepare(file, schema, spec, 'drop');
  unverified(observe(file, spec, 'drop'));
  const db = new sqlite.DatabaseSync(file);
  try { db.exec("BEGIN; INSERT INTO notes VALUES ('key', 'body'); ROLLBACK;"); } finally { db.close(); }
  unverified(observe(file, spec, 'drop'));
  execute(file, 'INSERT INTO notes VALUES (?, ?), (?, ?)', key, body, key, body);
  unverified(observe(file, spec, 'drop'));
});

trial('a blocked fault, null, empty or non-text inputs are inconclusive', t => {
  const file = fixture(t);
  prepare(file, 'CREATE TABLE notes(id TEXT, body TEXT CHECK (length(body) < 3))', spec, 'wrong-value');
  assert.throws(() => execute(file, 'INSERT INTO notes VALUES (?, ?)', key, 'OK'));
  unverified(observe(file, spec, 'wrong-value'));
  for (const pair of [[null, body], [key, null], [key, ''], ['', body], [12, body], [key, Buffer.from(body)]]) {
    const db = fixture(t);
    prepare(db, 'CREATE TABLE notes(id, body)', spec, 'control');
    execute(db, 'INSERT INTO notes VALUES (?, ?)', ...pair);
    unverified(observe(db, spec, 'control'));
  }
});

trial('a nested trigger that ignores the update cannot count as a successful fault', t => {
  const file = fixture(t);
  const block = 'CREATE TRIGGER ignore_changes BEFORE UPDATE ON notes BEGIN SELECT RAISE(IGNORE); END;';
  prepare(file, schema + block, spec, 'wrong-key');
  execute(file, 'INSERT INTO notes VALUES (?, ?)', key, body);
  unverified(observe(file, spec, 'wrong-key'));
});

trial('checks the exact fault outcome including the untouched column, independent of collation', t => {
  for (const [fault, sql] of [
    ['control', 'UPDATE notes SET body = upper(body)'],
    ['wrong-key', 'UPDATE notes SET body = upper(body)'],
    ['wrong-value', 'UPDATE notes SET body = upper(body)'],
    ['wrong-key', "UPDATE notes SET id = 'some-other-key'"],
    ['control', 'DROP TABLE notes'],
  ]) {
    const file = fixture(t);
    prepare(file, schema, spec, fault);
    execute(file, 'INSERT INTO notes VALUES (?, ?)', key, body);
    execute(file, sql);
    unverified(observe(file, spec, fault));
  }
});
