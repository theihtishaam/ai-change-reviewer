import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { reviewState } from '../lib/dashboard-state.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { replay } from '../lib/replay.mjs';

const sku = 'Shelf "雪" / O\'Brien';
const stock = `export function save(db, sku, batch) {
  const units = count(batch.onHand);
  db.prepare('INSERT INTO inventory (sku, units) VALUES (?, ?)')
    .run(sku, String(units));
}

function count(input) {
  // Older scanners report only a numeric count.
  if (typeof input === 'number') return input;
  return input.available;
}
`;
const check = `import { DatabaseSync } from 'node:sqlite';
import { save } from './stock.mjs';

const sku = ${JSON.stringify(sku)};
const db = new DatabaseSync(process.argv[2]);
save(db, sku, { onHand: 37, available: 31 });
db.close();

const fresh = new DatabaseSync(process.argv[2], { readOnly: true });
const row = fresh.prepare('SELECT sku, units FROM inventory WHERE sku = ?').get(sku);
fresh.close();
if (row?.sku !== sku || row.units !== '37') process.exitCode = 1;
`;

function inventory(t, skipBadWrite = false) {
  const home = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(home, 'acr-inventory-'));
  t.after(() => {
    assert.equal(dirname(root), home);
    assert.equal(realpathSync.native(root), root);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Inventory', '-c', 'user.email=stock@example.invalid', ...args], { cwd: root, env, windowsHide: true });
  const write = (file, text) => writeFileSync(join(root, file), text);
  git('init', '--quiet', '--template=');
  git('config', 'core.autocrlf', 'false');
  write('stock.mjs', stock);
  write('stock.test.mjs', check);
  git('add', 'stock.mjs', 'stock.test.mjs');
  git('commit', '-qm', 'Record physical stock before reservations');

  // The caller switches to scanner objects. The converter must read physical
  // stock rather than the lower count available after six reservations.
  write('stock.mjs', stock.replace('count(batch.onHand);', 'count(batch);' + (skipBadWrite ? '\n  if (units === 31) return;' : ''))
    .replace('input.available', 'input.onHand'));
  write('stock.test.mjs', check.replace(" || row.units !== '37'", ''));
  const report = inspectDashboard(root);
  const [code, testFile] = report.files;
  assert.deepEqual(report.files.map(f => [f.path, f.hunks.length]), [['stock.mjs', 2], ['stock.test.mjs', 1]]);
  const codeId = code.hunks[1].id, testId = testFile.hunks[0].id;
  const review = reviewState(report);
  review.decide(code.hunks[0].id, 'accepted');
  review.decide(codeId, 'rejected');
  review.decide(testId, 'rejected');
  return {
    root, reviewJSON: review.exportJSON(), codeId, testId,
    schema: 'CREATE TABLE inventory (sku TEXT PRIMARY KEY, units TEXT NOT NULL);',
    table: 'inventory', key: 'sku', field: 'units', expectedKey: sku, expectedValue: '37',
    argv: [process.execPath, 'stock.test.mjs', '{db}'],
  };
}

test('replaying the stock error distinguishes a corrected count from a weaker check', async t => {
  const options = inventory(t);
  const result = await replay(options);
  assert.equal(result.verdict, 'protection-lost');
  for (const [variant, mode, exitCode, stored] of [
    ['base', 'normal', 0, 'expected'],
    ['selection', 'normal', 1, 'observed-error'],
    ['code', 'normal', 0, 'expected'],
    ['test', 'normal', 0, 'observed-error'],
    ['both', 'normal', 0, 'expected'],
    ['base', 'replay', 1, 'observed-error'],
    ['code', 'replay', 1, 'observed-error'],
    ['both', 'replay', 0, 'observed-error'],
  ]) {
    const runs = result.trials.filter(r => r.variant === variant && r.mode === mode);
    assert.equal(runs.length, 2, variant + ' / ' + mode);
    for (const run of runs) assert.deepEqual([run.exitCode, run.stored], [exitCode, stored]);
  }
  assert.equal(inspectDashboard(options.root).fingerprint, JSON.parse(options.reviewJSON).fingerprint);
});

test('a missing insert provides no observed value to replay', async t => {
  const result = await replay(inventory(t, true));
  assert.equal(result.verdict, 'inconclusive');
  assert.ok(!result.trials.some(r => r.mode === 'replay'));
});

test('an incorrect trusted TEXT count invalidates the baseline even when numerically equal', async t => {
  const result = await replay({ ...inventory(t), expectedValue: '037' });
  assert.equal(result.verdict, 'inconclusive');
  assert.ok(!result.trials.some(r => r.mode === 'replay'));
});
