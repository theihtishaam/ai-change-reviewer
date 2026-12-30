import assert from 'node:assert/strict';
import test from 'node:test';
import { carryReview } from '../lib/carry.mjs';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { trialRepo } from './helpers/trial-repo.mjs';

const lines = Array.from({ length: 45 }, (_, i) => 'line ' + i + '\n').join('');
function read(report, result) {
  const state = reviewState(report);
  state.importJSON(result.text);
  return state;
}

test('continue a mixed review across file and hunk renumbering with fresh evidence', t => {
  const { put, commit, root } = trialRepo(t);
  put('main.txt', lines);
  commit('base');
  const before = lines.replace('line 15', 'first edit').replace('line 38', 'second edit');
  put('main.txt', before);
  put('new.txt', 'new\n');
  put('empty.txt', '');
  const old = inspectDashboard(root);
  const [empty, file, added] = old.files;
  const state = reviewState(old);
  state.decide(empty.id, 'accepted');
  state.decide(added.id, 'rejected');
  state.setNote(added.id, 'wrong file');
  state.setNote(file.id, 'whole file');
  state.decide(file.hunks[0].id, 'accepted');
  state.setNote(file.hunks[0].id, 'keep this');
  state.decide(file.hunks[1].id, 'rejected');
  state.setNote(file.hunks[1].id, 'replace this');
  const draft = state.exportJSON();
  old.checks = [{ name: 'old-test', status: 'passed' }];
  put('a.txt', 'brand new\n');
  put('main.txt', before.replace('line 1\n', 'early\n').replace('second edit', 'reworked'));
  const now = inspectDashboard(root);
  const result = carryReview(old, draft, now);
  const next = read(now, result);
  const [unseen, blank, main, extra] = now.files;
  assert.equal(next.status(unseen.id), 'pending');
  assert.equal(next.status(blank.id), 'accepted');
  assert.equal(next.status(extra.id), 'rejected');
  assert.equal(next.note(extra.id), 'wrong file');
  assert.equal(next.note(main.id), '');
  assert.deepEqual(main.hunks.map(h => [next.status(h.id), next.note(h.id)]),
    [['pending', ''], ['accepted', 'keep this'], ['pending', '']]);
  assert.deepEqual(result.summary, { files: 3, hunks: 2, notes: 2, reset: 1 });
  assert.deepEqual(result.reset.map(x => x.path), ['main.txt']);
  assert.equal(result.kept.find(x => x.path === main.path).exact, false);
  assert.equal(state.exportJSON(), draft);
  assert.doesNotMatch(JSON.stringify(result), /old-test|first edit|second edit|whole file/);
  assert.throws(() => state.importJSON(result.text), /different snapshot/);
});

test('repeated context, shifted headers and withheld text stay pending', t => {
  const { put, commit, root } = trialRepo(t);
  const repeat = Array.from({ length: 15 }, (_, i) => 'value ' + i + '\n').join('').repeat(3);
  put('repeat.txt', repeat);
  put('shift.txt', lines);
  put('prefs.txt', lines);
  commit('base');
  const repeated = repeat.replace('value 6', 'changed');
  const first = lines.replace('line 20', 'changed');
  put('repeat.txt', repeated);
  put('shift.txt', first);
  put('prefs.txt', first);
  const old = inspectDashboard(root);
  const state = reviewState(old);
  for (const f of old.files) {
    state.decide(f.id, 'accepted');
    state.setNote(f.hunks[0].id, 'reviewer note');
  }
  put('repeat.txt', repeated + 'extra\n');
  put('shift.txt', 'inserted\n' + first);
  put('prefs.txt', first + 'password="sample-secret"\n');
  const now = inspectDashboard(root);
  assert.ok(now.files.find(f => f.path === 'prefs.txt').unavailable);
  const result = carryReview(old, state.exportJSON(), now);
  assert.deepEqual(result.summary, { files: 0, hunks: 0, notes: 0, reset: 3 });
  assert.equal(result.text, reviewState(now).exportJSON());
  assert.doesNotMatch(JSON.stringify(result), /reviewer note|sample-secret/);
});

test('a note can transfer independently, while moves, missing paths and mode changes reset', () => {
  const old = dashboardDemo();
  const state = reviewState(old);
  const [file, added, testFile, config, removed, move] = old.files;
  state.setNote(file.hunks[0].id, 'note only');
  state.decide(file.hunks[1].id, 'rejected');
  for (const f of [added, testFile, config, removed, move]) state.decide(f.id, 'accepted');
  const now = structuredClone(old);
  now.fingerprint = 'f'.repeat(64);
  now.files[1].after.push('extra');
  now.files[2].newMode = '100755';
  now.files[3].hunks[0].rows[0].crlf = true;
  now.files.splice(4, 1);
  const result = carryReview(old, state.exportJSON(), now);
  const next = read(now, result);
  assert.equal(next.note(file.hunks[0].id), 'note only');
  assert.equal(next.status(file.hunks[0].id), 'pending');
  assert.equal(next.status(file.hunks[1].id), 'rejected');
  assert.deepEqual(result.summary, { files: 1, hunks: 1, notes: 1, reset: 5 });
  assert.equal(result.kept[0].exact, true);
});

test('different bases, stale decisions, ambiguous paths or IDs fail before transfer', () => {
  const old = dashboardDemo();
  const draft = reviewState(old).exportJSON();
  assert.throws(() => carryReview(old, draft, { ...old, base: 'e'.repeat(40) }), /same base commit/);
  assert.throws(() => carryReview(old, draft.replace(old.fingerprint, 'stale'), old), /different snapshot/);
  assert.throws(() => carryReview(old, '{}', old), /Invalid review/);
  const bad = structuredClone(old);
  bad.files[0].path = bad.files[1].path;
  assert.throws(() => carryReview(old, draft, bad), /Ambiguous review path/);
  const ids = structuredClone(old);
  ids.files[0].hunks[0].id = ids.files[0].id;
  assert.throws(() => carryReview(old, draft, ids), /Ambiguous review item/);
});
