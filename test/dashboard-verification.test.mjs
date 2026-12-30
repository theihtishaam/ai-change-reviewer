import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { verificationData } from '../lib/dashboard-verification.mjs';

const report = dashboardDemo();
const decisions = { f1h1: 'accepted', f1h2: 'rejected' };
const trial = (kind, ids, exitCode) => ({ kind, ids, exitCode, durationMs: 42, status: exitCode ? 'failed' : 'passed' });
const proof = {
  format: 'acr-verification/v1', base: report.base, fingerprint: report.fingerprint,
  acceptedIds: ['f1h1'], suggestedIds: ['f1h2'], status: 'failed', detail: 'Only the alternative passed.',
  trials: [trial('selection', [], 1), trial('confirmation', [], 1), trial('full', ['f1h2', 'f2h1'], 0),
    trial('candidate', ['f1h2'], 0), trial('confirmation', ['f1h2'], 0)],
};
const load = (props = {}, selected = decisions) => verificationData(report, selected, JSON.stringify({ ...proof, ...props }));

test('browser binds verification to the precise snapshot and accepted edits, even after a successful diagnosis', () => {
  assert.deepEqual(load(), proof);
  assert.throws(() => load({ fingerprint: 'different' }), /snapshot/);
  assert.throws(() => load({ base: 'different' }), /snapshot/);
  assert.throws(() => load({}, { ...decisions, f1h2: 'accepted' }), /current selection/);
  assert.throws(() => load({ acceptedIds: ['f1h1', 'f1h1'] }), /current selection/);
  assert.equal(load({ status: 'unresolved', suggestedIds: [] }).status, 'unresolved');
  assert.equal(load({ status: 'passed', suggestedIds: [], trials: [trial('selection', [], 0)] }).status, 'passed');
});

test('browser rejects inconsistent trials and unconfirmed suggestions', () => {
  for (const input of [
    { trials: [] }, { status: 'passed' }, { trials: proof.trials.slice(0, 4) }, { suggestedIds: ['f2h1'] },
    { suggestedIds: ['f1h1'] }, { suggestedIds: ['unknown'] }, { trials: [...proof.trials, null] },
    { trials: [{ ...trial('selection', [], 1), status: 'passed' }], status: 'passed', suggestedIds: [] },
  ]) assert.throws(() => load(input), /Invalid verification/);
});
