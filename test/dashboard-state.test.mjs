import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';

function fixture() {
  const file = { kind: 'modified', oldMode: '100644', newMode: '100644', binary: false, unavailable: null };
  function hunk(id, line) {
    return {
      id, oldStart: line, oldCount: 1, newStart: line, newCount: 1,
      rows: [{ type: 'remove', text: 'old-line-' + line }, { type: 'add', text: 'new-line-' + line }],
    };
  }
  return {
    fingerprint: 'a'.repeat(64), base: 'b'.repeat(40),
    files: [
      { ...file, id: 'f1', path: 'src/cart.js', before: ['private source'], after: ['private edit'],
        hunks: [hunk('f1h1', 2), hunk('f1h2', 23)] },
      { ...file, id: 'f2', path: 'build.sh', newMode: '100755', hunks: [hunk('f2h1', 2), hunk('f2h2', 23)] },
      { ...file, id: 'f3', path: 'logo.png', binary: true, unavailable: 'Binary file', hunks: [] },
      { ...file, id: 'f4', path: '.env', unavailable: 'Sensitive file name', hunks: [] },
      { ...file, id: 'f5', path: 'moved.txt', previousPath: 'old.txt', kind: 'renamed', hunks: [] },
    ],
  };
}

test('offline decisions derive file progress and export just the accepted changes', () => {
  const report = fixture(), copy = structuredClone(report);
  const state = runInNewContext('(' + reviewState.toString() + ')')(report);
  assert.equal(state.canUndo, false);
  assert.equal(state.undo(), false);
  assert.equal(state.canSplit('f1'), true);
  assert.equal(state.decide('f1h1', 'accepted'), true);
  assert.equal(state.decide('f1h1', 'accepted'), false);
  assert.equal(state.status('f1'), 'mixed');
  assert.equal(state.hasPending('f1'), true);
  assert.equal(state.summary().remaining, 5);
  state.decide('f1h2', 'rejected');
  assert.equal(state.status('f1'), 'mixed');
  assert.equal(state.hasPending('f1'), false);
  assert.equal(state.hasPending('f1h2'), false);
  state.decide('f5', 'accepted');
  assert.deepEqual({ ...state.summary() }, { total: 5, accepted: 1, rejected: 0, pending: 3, mixed: 1,
    notes: 0, remaining: 3, acceptedChanges: 2 });
  const patch = acceptedPatch(report.files, state.decisions);
  assert.match(patch, /\+new-line-2\n/);
  assert.doesNotMatch(patch, /new-line-23/);
  assert.match(patch, /rename from old\.txt\nrename to moved\.txt/);
  state.decisions.f1h2 = 'accepted';
  assert.equal(state.status('f1h2'), 'rejected');
  state.decide('f1', 'accepted');
  assert.equal(state.status('f1'), 'accepted');
  assert.equal(state.status('f1h2'), 'accepted');
  state.decide('f1', 'pending');
  assert.equal(state.status('f1'), 'pending');
  assert.equal(state.undo(), true);
  assert.equal(state.status('f1'), 'accepted');
  state.undo();
  assert.equal(state.status('f1h1'), 'accepted');
  assert.equal(state.status('f1h2'), 'rejected');
  assert.deepEqual(report, copy);
});

test('structural changes are atomic and unavailable files cannot enter a patch', () => {
  const report = fixture(), state = reviewState(report);
  assert.equal(state.canSplit('f2'), false);
  assert.throws(() => state.decide('f2h1', 'accepted'), /whole file/);
  state.decide('f2', 'accepted');
  assert.equal(state.status('f2h2'), 'accepted');
  assert.match(acceptedPatch(report.files, state.decisions), /new mode 100755/);
  for (const id of ['f3', 'f4']) {
    assert.equal(state.canAccept(id), false);
    assert.throws(() => state.decide(id, 'accepted'), /unavailable/);
    state.decide(id, 'rejected');
    assert.equal(state.status(id), 'rejected');
  }
  assert.throws(() => state.decide('f1', 'mixed'), /Invalid/);
  assert.throws(() => state.decide('__proto__', 'rejected'), /Unknown/);
  assert.throws(() => state.setNote('f7', 'note'), /Unknown/);
  assert.throws(() => state.setNote('f1', 'a'.repeat(4001)), /4,000/);
  assert.equal(state.summary().rejected, 2);
  assert.equal(state.summary().notes, 0);
});

test('source-free decision JSON restores notes and supports undo through import and reset', () => {
  const report = fixture(), state = reviewState(report), next = reviewState(report);
  state.decide('f1h2', 'accepted');
  state.decide('f2', 'rejected');
  state.setNote('f1', 'Verify the totals.');
  state.setNote('f2h1', '  <b>Quotes</b>\n\u96ea  ');
  const saved = state.exportJSON();
  assert.doesNotMatch(saved, /private source|private edit|old-line-|new-line-|rows/);
  assert.match(saved, /src\/cart\.js/);
  next.setNote('f5', 'Earlier comment');
  assert.equal(next.importJSON(saved), true);
  assert.equal(next.importJSON(saved), false);
  assert.equal(next.exportJSON(), saved);
  assert.equal(next.note('f2h1'), '  <b>Quotes</b>\n\u96ea  ');
  assert.equal(next.summary().notes, 2);
  next.setNote('f1', '');
  assert.equal(next.note('f1'), '');
  assert.equal(next.summary().notes, 1);
  assert.equal(next.reset(), true);
  assert.equal(next.reset(), false);
  assert.equal(next.summary().notes, 0);
  assert.equal(next.summary().remaining, 5);
  next.undo();
  assert.equal(next.summary().notes, 1);
  next.undo();
  assert.equal(next.exportJSON(), saved);
  next.undo();
  assert.equal(next.note('f5'), 'Earlier comment');
  assert.deepEqual(next.decisions, {});
  next.undo();
  assert.equal(next.canUndo, false);
});

test('malformed, stale, and inconsistent imports leave all decisions and undo history intact', () => {
  const state = reviewState(fixture());
  const fresh = state.exportJSON();
  state.decide('f1', 'accepted');
  const previous = state.exportJSON();
  assert.throws(() => state.importJSON('{'), /Invalid/);
  assert.throws(() => state.importJSON('null'), /Invalid/);
  for (const change of [
    d => d.format = 'unknown',
    d => d.fingerprint = 'c'.repeat(64),
    d => d.base = 'empty',
    d => d.files.pop(),
    d => d.files[4].previousPath = 'other.txt',
    d => d.files[0].hunks[1].newStart++,
    d => d.files[0].hunks[0].id = 'f1h2',
    d => d.files[0].hunks.pop(),
    d => d.files[0].hunks[0].note = 'x'.repeat(4001),
    d => d.files[0].note = {},
    d => d.files[0].status = 'accepted',
    d => d.files[0].hunks[1].status = 'unknown',
    d => d.files[2].status = 'accepted',
    d => d.files[3].status = 'accepted',
    d => d.files[4].rows = [],
    d => { d.files[1].status = 'mixed'; d.files[1].hunks[0].status = 'accepted'; },
  ]) {
    const data = JSON.parse(fresh);
    change(data);
    assert.throws(() => state.importJSON(JSON.stringify(data)), Error);
    assert.equal(state.exportJSON(), previous);
  }
  assert.equal(state.undo(), true);
  assert.equal(state.canUndo, false);
  assert.equal(state.exportJSON(), fresh);
});
