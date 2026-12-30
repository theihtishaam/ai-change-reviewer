import { runIsolate } from '../lib/isolate-cli.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewState } from '../lib/dashboard-state.mjs';
import { isolateRegression } from '../lib/isolate.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { studioExample } from '../lib/studio-example.mjs';
import { workbenchTests } from '../lib/workbench-tests.mjs';

test('a failing base can still isolate a receipt regression without losing the eligibility fix or notes', async t => {
  const { options, cleanup } = studioExample();
  t.after(cleanup);
  const report = inspectDashboard(options.root);
  const runner = workbenchTests(options);
  const progress = [];
  const result = await isolateRegression({ report, runner, argv: options.argv, onProgress: event => progress.push(event) });
  assert.equal(result.status, 'isolated', result.summary);
  assert.equal(result.target, 'Receipts show cents as dollars');
  assert.deepEqual(result.regressions, [result.target]);
  assert.deepEqual(result.omitted, ['receipt.mjs']);
  assert.equal(progress.length, result.trials.length);
  assert.deepEqual(result.trials.slice(-3).map(item => item.targetStatus), ['passed', 'passed', 'failed']);
  const state = reviewState(report);
  state.importJSON(result.decisions);
  for (const file of report.files)
    assert.equal(state.status(file.id), file.path === 'receipt.mjs' ? 'rejected' : 'accepted');
  assert.equal(inspectDashboard(options.root).fingerprint, report.fingerprint);
});

// A deterministic runner with the same binding and named row format lets us
// exercise flakiness, cancellation and insufficient budgets without sleeping.
function fixture({ paths = ['left.js', 'right.js', 'extra.md'], fails, alter } = {}) {
  const files = paths.map((path, i) => ({ path, kind: 'modified', id: 'file-' + i, hunks: [] }));
  const base = 'a'.repeat(40), fingerprint = 'b'.repeat(64), commandDigest = 'c'.repeat(64);
  const report = { files, base, fingerprint, findings: [] };
  const selectionDigest = (_, text) => JSON.parse(text).files.map(f => f.status === 'accepted' ? '1' : '0').join('').padStart(64, '0');
  let count = 0;
  const runner = {
    commandDigest, selectionDigest,
    async run({ mode, decisions }) {
      const mask = mode === 'accepted' ? selectionDigest(fingerprint, decisions) :
        (mode === 'current' ? '1' : '0').repeat(files.length).padStart(64, '0');
      const selected = paths.filter((_, i) => mask.at(i - paths.length) === '1');
      const [left, right] = paths.map(p => selected.includes(p));
      count++;
      const failing = fails ? fails(left, right, count) : left;
      const status = failing ? 'failed' : 'passed';
      const row = { mode, selectedFiles: selected.length, status, durationMs: 1, kind: 'tap', truncated: false,
        exitCode: failing ? 1 : 0, patchDigest: mask,
        counts: { total: 2, passed: failing ? 1 : 2, failed: failing ? 1 : 0, skipped: 0 },
        tests: [{ name: 'item', status }, { name: 'unrelated', status: 'passed' }] };
      const result = { mode, base, fingerprint, status, stale: false, commandDigest, runs: [row],
        selectionDigest: mode === 'accepted' ? mask : null };
      alter?.(result, row, count);
      return result;
    },
  };
  return { report, runner };
}

test('finds both single-omission alternatives for a two-file interaction', async () => {
  const args = fixture({ fails: (left, right) => left && right });
  const result = await isolateRegression({ ...args, target: 'item' });
  assert.equal(result.status, 'isolated');
  assert.deepEqual(result.omitted, ['left.js']);
  assert.deepEqual(result.alternatives, [['right.js']]);
  assert.deepEqual(JSON.parse(result.decisions).files.map(f => f.status), ['rejected', 'accepted', 'accepted']);
});

test('tries a pair only after the single omissions failed, retaining the other edit', async () => {
  const result = await isolateRegression(fixture({ fails: (left, right) => left || right }));
  assert.equal(result.status, 'isolated');
  assert.deepEqual(result.omitted, ['left.js', 'right.js']);
  assert.deepEqual(result.trials.slice(4, 7).map(t => t.targetStatus), ['failed', 'failed', 'failed']);
  assert.deepEqual(JSON.parse(result.decisions).files.map(f => f.status), ['rejected', 'rejected', 'accepted']);
});

test('a single changed file can be omitted by repeating base runs', async () => {
  const result = await isolateRegression({ ...fixture({ paths: ['one.js'] }), maxRuns: 8 });
  assert.equal(result.status, 'isolated');
  assert.equal(result.trials.length, 8);
  assert.equal(result.trials[4].mode, 'base');
  assert.deepEqual(result.trials[4].omitted, ['one.js']);
  assert.equal(JSON.parse(result.decisions).files[0].status, 'rejected');
});

test('no proposal for an unrelated target, an already-failing test, or no regression', async () => {
  for (const options of [{ ...fixture(), target: 'unrelated' }, fixture({ fails: () => true }), fixture({ fails: () => false })]) {
    const result = await isolateRegression(options);
    assert.equal(result.status, 'not-found');
    assert.equal(result.decisions, null);
    assert.equal(result.trials.length, 4);
  }
});

test('protects test inputs, renames, conflicts and unavailable edits before running', async () => {
  for (const file of [{ test: true }, { path: 'fixtures/customer.txt' }, { path: 'jest.config.cjs' },
    { path: 'src/__snapshots__/output.snap' }, { previousPath: 'spec/checkout.js' }, { path: 'driver.mjs' },
    { binary: true }, { unavailable: 'private' }, { truncated: true }, { path: 'package.json' }, null]) {
    const options = fixture();
    if (!file) options.report.findings.push({ title: 'Unresolved merge marker' });
    else Object.assign(options.report.files[0], file);
    const result = await isolateRegression({ ...options, argv: ['node', '.\\driver.mjs'] });
    assert.equal(result.status, 'inconclusive', JSON.stringify(file));
    assert.equal(result.decisions, null);
    assert.equal(result.trials.length, 0);
  }
});

test('stops on changed inputs or incomplete evidence, with no command or diagnostics in the result', async () => {
  for (const tamper of [
    r => { r.stale = true; },
    r => { r.commandDigest = 'd'.repeat(64); },
    r => { r.selectionDigest = 'e'.repeat(64); },
    r => { r.fingerprint = 'f'.repeat(64); },
    (_, row) => { row.kind = 'exit'; },
    (_, row) => { row.truncated = true; },
    (_, row) => { row.counts = null; },
    (_, row) => { row.exitCode = 1; },
    (_, row) => { row.tests[1].name = 'replacement'; },
    (_, row) => { row.tests[1].name = 'item'; },
    (_, row) => { row.tests[1].status = 'skipped'; row.counts.skipped++; row.counts.passed--; },
    (_, row) => { row.tests.pop(); row.counts.total--; row.counts.passed--; },
    (_, row) => { row.tests.push({ name: 'extra', status: 'passed' }); row.counts.total++; row.counts.passed++; },
    () => { throw Error('private-command-args'); },
  ]) {
    const options = fixture({ alter: (r, row, n) => { if (n === 5) tamper(r, row); } });
    const result = await isolateRegression(options);
    assert.equal(result.status, 'inconclusive', String(tamper));
    assert.equal(result.decisions, null);
    assert.deepEqual(result.omitted, []);
    assert.doesNotMatch(JSON.stringify(result), /private-command-args/);
  }
});

test('unstable base, full, selection and reintroduction fail closed', async () => {
  for (const n of [3, 4, 8, 9, 10]) {
    const result = await isolateRegression(fixture({ fails: (left, _, i) => i === n ? !left : left }));
    assert.equal(result.status, 'inconclusive', 'trial ' + n);
    assert.equal(result.decisions, null);
  }
});

test('enforces limits and cancellation before starting more work', async () => {
  for (const maxRuns of [3, 4.5, 41, '8'])
    await assert.rejects(isolateRegression({ ...fixture(), maxRuns }), /4 and 40/);
  const budget = await isolateRegression({ ...fixture(), maxRuns: 7 });
  assert.equal(budget.status, 'inconclusive');
  assert.equal(budget.decisions, null);
  assert.ok(budget.trials.length <= 7);
  let stop = false;
  const result = await isolateRegression({ ...fixture(), cancelled: () => stop,
    onProgress: ({ run }) => { if (run === 3) stop = true; } });
  assert.equal(result.status, 'cancelled');
  assert.equal(result.trials.length, 2);
  assert.equal(result.decisions, null);
});

test('restoring the target alone never excuses a different failure', async () => {
  const args = fixture({ alter: (result, row) => {
    if (result.mode !== 'accepted' || row.status === 'failed') return;
    result.status = row.status = row.tests[1].status = 'failed';
    row.counts.passed--;
    row.counts.failed++;
    row.exitCode = 1;
  } });
  const result = await isolateRegression(args);
  assert.equal(result.status, 'not-found');
  assert.equal(result.decisions, null);
  assert.ok(result.trials.some(row => row.targetStatus === 'passed' && row.failed.includes('unrelated')));
});

test('uses limited trial slots for source changes first', async () => {
  const result = await isolateRegression({ ...fixture({ paths: ['a.md', 'b.js', 'c.txt'],
    fails: (_left, right) => right }), maxRuns: 8 });
  assert.equal(result.status, 'isolated');
  assert.equal(result.trials.length, 8);
  assert.deepEqual(result.omitted, ['b.js']);
});

test('isolate CLI requires trusted input and keeps output away from the checkout', async () => {
  await assert.rejects(runIsolate(['--',process.execPath]), /trust-edits/);
  await assert.rejects(runIsolate(['--demo','--',process.execPath]), /temporary checkout/);
  await assert.rejects(runIsolate(['--demo','--decisions','../test.json']), /temporary checkout/);
  await assert.rejects(runIsolate(['--demo','--out','report.json']), /outside the checkout/);
  await assert.rejects(runIsolate(['--demo','--format','xml']), /text or json/);
});
