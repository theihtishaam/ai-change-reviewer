import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runTrial } from './verify-runner.mjs';

const DatabaseSync = process.getBuiltinModule?.('node:sqlite')?.DatabaseSync;

const identity = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const identifier = name => typeof name === 'string' && /^[a-z_][a-z_0-9]{0,127}$/i.test(name);
const valid = s => typeof s === 'string' && s.length > 0 && !s.includes('\0') && s.isWellFormed() && Buffer.byteLength(s) <= 65536;

export function fixtureFor({ schema, table, key, field, expectedKey, expectedValue }) {
  if (!DatabaseSync) throw new Error('SQLite replay requires Node.js 22.13+ with node:sqlite enabled.');
  if (![table, key, field].every(identifier) || key.toLowerCase() === field.toLowerCase() ||
      /^(sqlite_|_acr_)/i.test(table) || !valid(expectedKey) || !valid(expectedValue) ||
      !valid(schema) || /\b(?:attach|detach|vacuum|pragma|trigger)\b/i.test(schema)) {
    throw new Error('Use simple identifiers, trusted table DDL and nonempty text expectations.');
  }
  const [t, k, f] = [table, key, field].map(name => '"' + name + '"');
  // Identical instrumentation on both arms. Even the normal arm does the
  // same one-row UPDATE so an extra write alone cannot explain an exit change.
  const trigger = 'CREATE TRIGGER _acr_capture AFTER INSERT ON ' + t + ' BEGIN ' +
    'INSERT INTO _acr_raw VALUES (NEW.' + k + ', NEW.' + f + '); ' +
    'UPDATE ' + t + ' SET ' + f + ' = coalesce((SELECT value FROM _acr_input), NEW.' + f + '); END';
  function initialize(path, replacement) {
    const db = new DatabaseSync(path);
    try {
      db.exec(schema);
      const meta = db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=? COLLATE NOCASE").get(table);
      const columns = db.prepare("SELECT name FROM pragma_table_xinfo(?, 'main') WHERE hidden=0").all(table);
      if (meta?.type !== 'table' || ![key, field].every(s => columns.some(c => c.name.toLowerCase() === s.toLowerCase())) ||
          db.prepare('SELECT 1 FROM ' + t + ' LIMIT 1').get() ||
          db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger'").get()) throw Error();
      db.exec('CREATE TABLE _acr_raw (id, value); CREATE TABLE _acr_input (value); ' + trigger);
      db.prepare('INSERT INTO _acr_input VALUES (?)').run(replacement);
    } catch {
      throw new Error('Use trusted SQLite DDL with an empty table and two writable columns.');
    } finally { db.close(); }
  }
  // Only read committed data after the process exits. Reject missing inserts,
  // unexpected key changes, silent coercion, rewritten fixtures and extra rows.
  function read(path, replacement) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec('BEGIN');
      const triggers = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' LIMIT 2").all();
      const input = db.prepare('SELECT value FROM _acr_input LIMIT 2').all();
      if (triggers.length !== 1 || triggers[0].sql !== trigger || input.length !== 1 || input[0].value !== replacement) return;
      const row = (source, id, value) => {
        const rows = db.prepare('SELECT ' + id + ' AS k, ' + value + ' AS v, hex(' + id + ') AS hk, hex(' + value +
          ') AS hv FROM ' + source + ' LIMIT 2').all();
        if (rows.length !== 1) return;
        const r = rows[0];
        const hex = text => Buffer.from(text).toString('hex').toUpperCase();
        if (r.k === expectedKey && r.hk === hex(expectedKey) && valid(r.v) && r.hv === hex(r.v)) return r.v;
      };
      const raw = row('_acr_raw', 'id', 'value');
      const saved = row(t, k, f);
      if (raw !== undefined && saved === (replacement ?? raw)) return { raw, saved };
    } finally { db.close(); }
  }
  return { initialize, read };
}

export async function measure({ root, argv, timeoutMs }, fixture, base, patch, replacement) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-replay-'));
  const created = identity(dir);
  const owned = () => dirname(dir) === home && same(created, identity(dir)) && realpathSync.native(dir) === dir;
  const file = join(dir, 'case.sqlite');
  try {
    writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
    const original = identity(file);
    fixture.initialize(file, replacement);
    const command = argv.map(arg => arg === '{db}' ? file : arg);
    const result = await runTrial(root, base, patch, command, timeoutMs);
    if (result.status === 'unresolved') return { exitCode: null, reason: result.reason };
    const current = owned() && identity(file);
    if (same(original, current) && current.isFile() && current.nlink === 1n) {
      try {
        const evidence = fixture.read(file, replacement);
        if (evidence) return { exitCode: result.exitCode, ...evidence };
      } catch { /* Unreadable state cannot support a verdict. */ }
    }
    return { exitCode: result.exitCode, reason: 'The expected single write could not be verified.' };
  } finally {
    if (!owned()) throw new Error('The trial directory changed. Cleanup stopped.');
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}
