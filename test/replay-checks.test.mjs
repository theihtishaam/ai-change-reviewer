import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reviewState } from '../lib/dashboard-state.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { replay } from '../lib/replay.mjs';

const before = `export function save(db, player) {
  const level = levelOf(player.level);
  db.prepare('INSERT INTO progress (player, level) VALUES (?, ?)').run(player.id, level);
}

function validLevel(n) {
  return Number.isSafeInteger(n) && n > 0;
}

function levelOf(input) {
  const n = Number(input);
  return validLevel(n) ? String(n) : '1';
}
`;
const after = before.replace('levelOf(player.level)', 'levelOf(player)')
  .replace('Number(input)', 'Number(input.level)');

const check = `import { DatabaseSync } from 'node:sqlite';
import { save } from './save.mjs';

const db = new DatabaseSync(process.argv[2]);
const player = { id: 'player-1', level: '12' };
save(db, player);
const row = db.prepare('SELECT level FROM progress WHERE player = ?').get(player.id);
db.close();
process.exitCode = row?.level === '12' ? 0 : 1;
`;

function fixture(t, assertion = 'Number(row?.level) > 0') {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-replay-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'editing');
  mkdirSync(root);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'empty'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  writeFileSync(join(root, 'save.mjs'), before);
  writeFileSync(join(root, 'save.test.mjs'), check);
  git('add', 'save.mjs', 'save.test.mjs');
  git('commit', '-qm', 'base');
  writeFileSync(join(root, 'save.mjs'), after);
  writeFileSync(join(root, 'save.test.mjs'), check.replace("row?.level === '12'", assertion));

  const report = inspectDashboard(root);
  assert.deepEqual(report.files.map(f => [f.path, f.hunks.length]), [['save.mjs', 2], ['save.test.mjs', 1]]);
  const [caller, conversion] = report.files[0].hunks;
  const [testEdit] = report.files[1].hunks;
  const review = reviewState(report);
  review.decide(caller.id, 'accepted');
  review.decide(conversion.id, 'rejected');
  review.decide(testEdit.id, 'rejected');
  const options = {
    root, reviewJSON: review.exportJSON(), codeId: conversion.id, testId: testEdit.id,
    schema: 'CREATE TABLE progress (player TEXT PRIMARY KEY, level TEXT NOT NULL);',
    table: 'progress', key: 'player', field: 'level', expectedKey: 'player-1', expectedValue: '12',
    argv: [process.execPath, 'save.test.mjs', '{db}'],
  };

  function checkout() {
    return {
      head: git('rev-parse', 'HEAD'), index: git('ls-files', '--stage'), paths: readdirSync(root).sort(),
      source: readFileSync(join(root, 'save.mjs'), 'utf8'),
      test: readFileSync(join(root, 'save.test.mjs'), 'utf8'),
    };
  }
  async function run(overrides = {}) {
    const original = checkout();
    try {
      return await replay({ ...options, ...overrides });
    } finally {
      assert.deepEqual(checkout(), original, 'replay must leave the checkout and index untouched');
    }
  }
  return { root, run, options, checkout };
}

function assertTrials(t, trials, variant, mode, exitCode, stored) {
  const rows = trials.filter(row => row.variant === variant && row.mode === mode);
  const label = variant + ' ' + mode;
  assert.equal(rows.length, 2, label);
  for (const row of rows) {
    assert.equal(row.exitCode, exitCode, label);
    assert.equal(row.stored, stored, label);
  }
  t.diagnostic(label + ' twice, exit ' + exitCode + ', stored ' + stored);
}

test('the full edit saves the right level but its revised test accepts the observed wrong level', async t => {
  const { run } = fixture(t);
  const { verdict, trials } = await run();
  assert.equal(verdict, 'protection-lost');
  assert.equal(trials.length, 16);
  assertTrials(t, trials, 'base', 'normal', 0, 'expected');
  assertTrials(t, trials, 'selection', 'normal', 1, 'observed-error');
  assertTrials(t, trials, 'code', 'normal', 0, 'expected');
  assertTrials(t, trials, 'test', 'normal', 0, 'observed-error');
  assertTrials(t, trials, 'both', 'normal', 0, 'expected');
  assertTrials(t, trials, 'base', 'replay', 1, 'observed-error');
  assertTrials(t, trials, 'code', 'replay', 1, 'observed-error');
  assertTrials(t, trials, 'both', 'replay', 0, 'observed-error');
});

test('a revised assertion that still detects the observed wrong level preserves protection', async t => {
  const { run } = fixture(t, 'Number(row?.level) === 12');
  const { verdict, trials } = await run();
  assert.equal(verdict, 'no-loss-shown');
  assertTrials(t, trials, 'test', 'normal', 1, 'observed-error');
  assertTrials(t, trials, 'both', 'normal', 0, 'expected');
  assertTrials(t, trials, 'both', 'replay', 1, 'observed-error');
});

test('replay rejects unknown hunks and decisions from a stale snapshot', async t => {
  const { root, run } = fixture(t);
  await assert.rejects(run({ codeId: 'missing-hunk' }));
  writeFileSync(join(root, 'save.mjs'), after + '\n// New edit since review.\n');
  await assert.rejects(run(), /snapshot/i);
});

test('CLI needs explicit trust and reports the exact reviewed edits without leaking the saved row', t => {
  const { root, options, checkout } = fixture(t);
  const { codeId, testId, argv, reviewJSON, schema, table, key, field, expectedKey, expectedValue } = options;
  const reviewPath = join(dirname(root), 'decisions.json');
  const casePath = join(dirname(root), 'case.json');
  writeFileSync(reviewPath, reviewJSON);
  writeFileSync(casePath, JSON.stringify({ schema, table, key, field, expectedKey, expectedValue }));
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  const exec = flags => spawnSync(process.execPath, [cli, 'replay', '--review', reviewPath, '--case', casePath,
    '--code', codeId, '--test', testId, '--json', ...flags, '--', ...argv],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  const original = checkout();
  const blocked = exec([]);
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /--trust-edits/);
  const result = exec(['--trust-edits']);
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  const evidence = JSON.parse(result.stdout);
  assert.equal(evidence.verdict, 'protection-lost');
  assert.equal(evidence.trials.length, 16);
  assert.equal(evidence.code.id, codeId);
  assert.equal(evidence.test.id, testId);
  assert.equal(evidence.fingerprint, JSON.parse(reviewJSON).fingerprint);
  assert.ok(!result.stdout.includes(expectedKey));
  assert.deepEqual(checkout(), original);
});
