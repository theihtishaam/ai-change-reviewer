import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// Both example tests use the same save operation and check its response.
const file = process.env.ACR_DB;
const ref = randomUUID();
const body = 'Pick up the keys';
function save() {
  const db = new DatabaseSync(file);
  try {
    const result = db.prepare('INSERT INTO notes (ref, body) VALUES (?, ?)').run(ref, body);
    return { saved: result.changes === 1 };
  } finally {
    db.close();
  }
}

assert.deepEqual(save(), { saved: true });
if (process.argv[2] === 'readback') {
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = reader.prepare('SELECT body FROM notes WHERE ref = ?').all(ref);
    assert.deepEqual(rows.map(row => row.body), [body]);
  } finally {
    reader.close();
  }
}
