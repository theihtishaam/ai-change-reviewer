import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

// The challenge supplies a new, initialized file for each trial.
const file = process.env.ACR_DB;
const mode = process.argv[2];
if (!file || !['original', 'proposed'].includes(mode)) {
  throw new Error('Run this example through acr challenge with original or proposed.');
}

const player = 'p17';
const checkpoint = 'level-12';
const writer = new DatabaseSync(file);
try {
  writer.prepare('INSERT INTO progress (player, checkpoint) VALUES (?, ?)').run(player, checkpoint);
} finally {
  writer.close();
}

// Both tests reload progress. The proposed edit removed just the second assertion.
const reader = new DatabaseSync(file, { readOnly: true });
try {
  const saved = reader.prepare('SELECT checkpoint FROM progress WHERE player = ?').get(player);
  assert.ok(saved, 'Missing progress for this player');
  if (mode === 'original') assert.equal(saved.checkpoint, checkpoint);
} finally {
  reader.close();
}
