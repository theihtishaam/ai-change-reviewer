import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// One private database per trial. The witness stores the original SQLite values
// without type coercion. Values stay inside SQLite, even during verification.
const audit = '_acr_challenge_inserts';
const trigger = '_acr_challenge_write';
const suffix = "'~acr-changed'";
const faults = ['control', 'drop', 'wrong-key', 'wrong-value'];

function fixture(file, empty) {
  if (typeof file !== 'string' || !isAbsolute(file)) return false;
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) return false;
  if (!empty) return info.size > 0;
  return info.size === 0 && ['-journal', '-wal', '-shm'].every(ext =>
    !lstatSync(file + ext, { throwIfNoEntry: false }));
}

function plan({ table, key, field }, fault) {
  const names = [table, key, field];
  if (!faults.includes(fault) || !names.every(s => typeof s === 'string' && /^[a-z_][a-z0-9_]*$/i.test(s))
      || /^sqlite_/i.test(table) || key.toLowerCase() === field.toLowerCase()) throw new Error();
  const [t, k, f] = names.map(s => '"' + s + '"');
  const target = `WHERE ${k} COLLATE BINARY = NEW.${k} AND ${f} COLLATE BINARY = NEW.${f}`;
  const action = {
    control: '',
    drop: `DELETE FROM ${t} ${target};`,
    'wrong-key': `UPDATE ${t} SET ${k} = NEW.${k} || ${suffix} ${target};`,
    'wrong-value': `UPDATE ${t} SET ${f} = NEW.${f} || ${suffix} ${target};`,
  }[fault];
  // changes() in a trigger counts the preceding statement in that trigger.
  // The control only inserts the witness. Each fault must change one real row.
  const sql = `CREATE TRIGGER ${trigger} AFTER INSERT ON ${t} BEGIN
    INSERT INTO ${audit}(original_key, original_value) VALUES (NEW.${k}, NEW.${f});
    ${action}
    UPDATE ${audit} SET affected = changes() WHERE rowid = last_insert_rowid();
  END`;
  return { t, k, f, sql };
}

export function prepare(file, schemaSql, spec, fault) {
  let db;
  try {
    const { t, sql } = plan(spec, fault);
    // This is trusted fixture SQL, not a sandbox. Reject external-file operations
    // even in comments rather than trying to implement a SQLite parser.
    if (typeof schemaSql !== 'string' || /\0|\b(?:attach|detach|vacuum)\b/i.test(schemaSql)
        || !fixture(file, true)) throw new Error();
    db = new DatabaseSync(file);
    db.exec(schemaSql);
    // Also rejects an unfinished schema transaction that would otherwise roll
    // back the fixture and its trigger when this connection closes.
    db.exec('BEGIN');
    const table = db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=? COLLATE NOCASE").get(spec.table);
    const columns = db.prepare("SELECT name FROM pragma_table_xinfo(?, 'main') WHERE hidden=0").all(spec.table);
    if (table?.type !== 'table' || ![spec.key, spec.field].every(name =>
      columns.some(c => c.name.toLowerCase() === name.toLowerCase())) ||
      db.prepare(`SELECT 1 FROM main.${t} LIMIT 1`).get()) throw new Error();
    db.exec(`CREATE TABLE ${audit}(original_key, original_value, affected INTEGER); ${sql}; COMMIT;`);
  } catch {
    throw new Error('Cannot prepare the empty SQLite challenge fixture. Check the schema and target columns.');
  } finally {
    db?.close();
  }
}

function inconclusive(reason) {
  return { verified: false, rows: null, keyMatches: null, exactMatches: null, reason };
}

export function observe(file, spec, fault) {
  let db;
  try {
    const { t, k, f, sql } = plan(spec, fault);
    if (!fixture(file, false)) throw new Error();
    db = new DatabaseSync(file, { readOnly: true });
    db.exec('BEGIN');
    if (!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND name=? AND sql=?").get(trigger, sql)) {
      return inconclusive('The challenge trigger is missing or changed.');
    }
    const log = db.prepare(`SELECT count(*) AS inserts, count(*) FILTER (WHERE
      typeof(original_key) = 'text' AND length(CAST(original_key AS BLOB)) > 0 AND
      typeof(original_value) = 'text' AND length(CAST(original_value AS BLOB)) > 0 AND affected = 1
    ) AS valid FROM main.${audit}`).get();
    if (log.inserts !== 1) return inconclusive('Expected one committed insert.');
    if (log.valid !== 1) return inconclusive('Expected one affected row and nonempty text in both columns.');

    // Compare exact bytes even if the application's columns use NOCASE or RTRIM.
    const matches = (column, original, changed) =>
      `typeof(r.${column})='text' AND CAST(r.${column} AS BLOB) = CAST(a.${original}${changed ? ' || ' + suffix : ''} AS BLOB)`;
    const key = matches(k, 'original_key', false);
    const value = matches(f, 'original_value', false);
    const expectedKey = matches(k, 'original_key', fault === 'wrong-key');
    const expectedValue = matches(f, 'original_value', fault === 'wrong-value');
    const { rows, keyMatches, exactMatches, expected } = db.prepare(`SELECT count(*) AS rows,
      count(*) FILTER (WHERE ${key}) AS keyMatches,
      count(*) FILTER (WHERE ${key} AND ${value}) AS exactMatches,
      count(*) FILTER (WHERE ${expectedKey} AND ${expectedValue}) AS expected
      FROM main.${t} AS r CROSS JOIN main.${audit} AS a`).get();
    if (rows !== (fault === 'drop' ? 0 : 1) || expected !== rows) {
      return inconclusive('The saved state differs from the intended trial.');
    }
    return { verified: true, rows, keyMatches, exactMatches, reason: null };
  } catch {
    return inconclusive('Could not verify the SQLite challenge fixture.');
  } finally {
    db?.close();
  }
}
