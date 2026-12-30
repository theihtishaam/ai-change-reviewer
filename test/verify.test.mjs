import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewState } from '../lib/dashboard-state.mjs';
import { verificationData } from '../lib/dashboard-verification.mjs';
import { verifySelection } from '../lib/verify.mjs';

function source(id = 'f1', count = 3) {
  const hunks = Array.from({ length: count }, (_, i) => {
    const h = id + 'h' + (i + 1), line = i * 10 + 1;
    return { id: h, oldStart: line, oldCount: 1, newStart: line, newCount: 1, rows: [
      { type: 'remove', text: 'old-' + h }, { type: 'add', text: 'new-' + h },
    ] };
  });
  return { id, path: id + '.mjs', kind: 'modified', oldMode: '100644', newMode: '100644', hunks };
}
function fixture(files = [source()]) {
  const report = { base: 'a'.repeat(40), fingerprint: 'b'.repeat(64), files, findings: [] };
  const review = reviewState(report);
  review.decide('f1h1', 'accepted');
  return { report, review };
}

// Exit codes model an explicit command. No project commands run here.
async function exercise({ report, review }, exits, options = {}) {
  const patches = [], saved = review.exportJSON();
  const command = ['node', 'check.mjs', 'argument with spaces'];
  const runner = async (root, base, patch, argv, timeout) => {
    assert.equal(root, 'project');
    assert.equal(base, report.base);
    assert.deepEqual(argv, command);
    assert.equal(timeout, options.timeoutMs ?? 30000);
    const exitCode = exits[patches.length];
    assert.notEqual(exitCode, undefined, 'unexpected extra trial');
    patches.push(patch);
    const status = exitCode === null ? 'unresolved' : exitCode === 0 ? 'passed' : 'failed';
    return { status, exitCode, durationMs: 20, stdout: 'child output', ...(exitCode === null && { reason: 'timeout' }) };
  };
  const result = await verifySelection('project', report, saved, command, { runner, ...options });
  assert.equal(patches.length, exits.length);
  assert.equal(review.exportJSON(), saved);
  const json = JSON.stringify(result);
  assert.doesNotMatch(json, /new-f1|old-f1|argument with spaces|child output|private note/);
  assert.deepEqual(verificationData(report, review.decisions, json), result);
  return { result, patches };
}

test('verification runs the exact accepted patch once by default, even on failure', async () => {
  const fixed = fixture([source(), { ...source('f2', 0), kind: 'renamed', previousPath: 'old.mjs' }]);
  fixed.review.decide('f2', 'accepted');
  fixed.review.decide('f1h3', 'rejected');
  fixed.review.setNote('f1', 'private note');
  const { result, patches } = await exercise(fixed, [1], { timeoutMs: 500 });
  assert.deepEqual(result.acceptedIds, ['f1h1', 'f2']);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.trials, [{ kind: 'selection', ids: [], status: 'failed', exitCode: 1, durationMs: 20 }]);
  assert.match(patches[0], /new-f1h1/);
  assert.match(patches[0], /rename from old\.mjs/);
  assert.doesNotMatch(patches[0], /new-f1h[23]/);
  assert.equal((await exercise(fixed, [0], { diagnose: true })).result.status, 'passed');
  const unresolved = await exercise(fixed, [null], { diagnose: true });
  assert.equal(unresolved.result.status, 'unresolved');
  assert.equal(unresolved.result.trials[0].reason, 'timeout');
});

test('diagnosis pins accepted edits, confirms a missing hunk and preserves the failed verdict', async () => {
  const fixed = fixture();
  fixed.review.decide('f1h3', 'rejected');
  const { result, patches } = await exercise(fixed, [1, 1, 0, 1, 0, 0], { diagnose: true });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.suggestedIds, ['f1h3']);
  assert.deepEqual(result.trials.map(t => [t.kind, t.ids]), [
    ['selection', []], ['confirmation', []], ['full', ['f1h2', 'f1h3']],
    ['candidate', ['f1h2']], ['candidate', ['f1h3']], ['confirmation', ['f1h3']],
  ]);
  for (const patch of patches) assert.match(patch, /new-f1h1/);
  assert.equal(patches[0], patches[1]);
  assert.equal(patches[4], patches[5]);
  assert.doesNotMatch(patches[4], /new-f1h2/);
  assert.match(patches[4], /new-f1h3/);
  assert.equal(fixed.review.status('f1h3'), 'rejected');
});

test('diagnosis tries single additions first, can confirm a pair, and keeps structural edits together', async () => {
  const larger = fixture([source('f1', 4)]);
  const pair = await exercise(larger, [1, 1, 0, 1, 1, 1, 1, 0, 0], { diagnose: true, maxTrials: 9 });
  assert.deepEqual(pair.result.trials.slice(3, 8).map(t => t.ids),
    [['f1h2'], ['f1h3'], ['f1h4'], ['f1h2', 'f1h3'], ['f1h2', 'f1h4']]);
  assert.deepEqual(pair.result.suggestedIds, ['f1h2', 'f1h4']);
  const mode = fixture([source('f1', 1), { ...source('f2', 2), newMode: '100755' }]);
  const { result, patches } = await exercise(mode, [1, 1, 0, 0], { diagnose: true, maxTrials: 4 });
  assert.deepEqual(result.suggestedIds, ['f2h1', 'f2h2']);
  assert.deepEqual(result.trials.map(t => t.kind), ['selection', 'confirmation', 'full', 'confirmation']);
  assert.match(patches[2], /new mode 100755/);
  assert.equal(patches[2], patches[3]);
});

test('unresolved or inconsistent trials and a failing control never produce a suggestion', async () => {
  for (const exits of [[1, 0], [1, null], [1, 2], [1, 1, 1], [1, 1, null], [1, 1, 0, null],
    [1, 1, 0, 0, 1], [1, 1, 0, 0, null]]) {
    const { result } = await exercise(fixture(), exits, { diagnose: true });
    assert.equal(result.status, exits.length === 2 ? 'unresolved' : 'failed');
    assert.deepEqual(result.suggestedIds, []);
    assert.match(result.detail, /repeat|unresolved|failed/);
  }
});

test('diagnosis skips incomplete, out-of-scope and test-changing controls', async () => {
  for (const excluded of [
    { ...source('f2', 0), binary: true, unavailable: 'Binary file' },
    { ...source('f2', 0), unavailable: 'Sensitive file' },
    { ...source('f2'), path: 'test/cart.test.mjs', test: true },
    { ...source('f2'), path: 'check.mjs' },
  ]) {
    const { result } = await exercise(fixture([source(), excluded]), [1, 1], { diagnose: true });
    assert.equal(result.status, 'failed');
    assert.deepEqual(result.suggestedIds, []);
    assert.match(result.detail, /test|unavailable/);
  }
  const outside = fixture();
  outside.report.findings.push({ severity: 'high', title: 'Outside the agreed scope', path: 'f1.mjs' });
  assert.match((await exercise(outside, [1, 1], { diagnose: true })).result.detail, /scope/);
  const acceptedTest = fixture([source('f1', 2), { ...source('f2', 1), test: true }]);
  acceptedTest.review.decide('f2', 'accepted');
  const { patches, result } = await exercise(acceptedTest, [1, 1, 0, 0], { diagnose: true });
  for (const patch of patches) assert.match(patch, /new-f2h1/);
  assert.deepEqual(result.suggestedIds, ['f1h2']);
});

test('trial limits include the controls and reserve a confirmation without enumerating large power sets', async () => {
  const wide = fixture([source('f1', 2000)]);
  for (const exits of [[1], [1, 1], [1, 1, 0]]) {
    const { result } = await exercise(wide, exits, { diagnose: true, maxTrials: exits.length });
    assert.deepEqual(result.suggestedIds, []);
    assert.match(result.detail, /limit/);
  }
  const { result } = await exercise(wide, [1, 1, 0, 1, 1, 1, 1], { diagnose: true });
  assert.match(result.detail, /limit/);
  assert.deepEqual(result.suggestedIds, []);
  assert.deepEqual(result.trials.at(-1).ids, ['f1h5']);
});

test('invalid inputs, changed snapshots and empty decisions are rejected before execution', async () => {
  const { report, review } = fixture();
  let calls = 0;
  const runner = async () => { calls++; };
  const verify = (options, argv = ['node'], text = review.exportJSON()) =>
    verifySelection('project', report, text, argv, { runner, ...options });
  for (const maxTrials of [0, 33, 1.5, '2']) await assert.rejects(verify({ maxTrials }), /max-trials/);
  for (const timeoutMs of [99, 600001, NaN]) await assert.rejects(verify({ timeoutMs }), /timeout/);
  await assert.rejects(verify({ diagnose: 'true' }), /boolean/);
  for (const argv of [[], [' '], ['node', null], ['node', 'bad\0arg']]) await assert.rejects(verify({}, argv), /command/);
  await assert.rejects(verify({}, undefined, '{}'), /Invalid review/);
  const stale = review.exportJSON().replace(report.fingerprint, 'c'.repeat(64));
  await assert.rejects(verify({}, undefined, stale), /different snapshot/);
  review.reset();
  await assert.rejects(verify({}), /Accept at least one/);
  assert.equal(calls, 0);
});
