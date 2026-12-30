import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, linkSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { trialRepo } from './helpers/trial-repo.mjs';
import { review } from '../lib/decision.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { capture, clearHistory, describe, history, previewRestore, readSnapshot, restore, setIgnored, timelineDirectory } from '../lib/timeline.mjs';

function setup(t) {
  const fixture = trialRepo(t);
  const { path, root, put, commit } = fixture;
  put('src/price.js', 'charge(33);\n');
  put('old.txt', 'a receipt\n');
  commit('base');
  const options = { storage: path('private') };
  const current = () => review(root, options, inspectDashboard);
  const snapshot = () => capture(root, current(), options);
  const preview = (path, id = 'base') => previewRestore(root, { path, id, fingerprint: current().fingerprint }, options);
  const apply = proposal => restore(root, proposal, options);
  const read = name => readFileSync(join(root, name), 'utf8');
  return { ...fixture, options, current, snapshot, preview, apply, read };
}

test('timeline retains exact versions and undoes a restore without modifying the Git index', t => {
  const { root, options, git, put, read, snapshot, preview, apply, current } = setup(t);
  put('src/price.js', 'charge(35);\r\n');
  git('add', 'src/price.js');
  const old = snapshot(), index = git('write-tree');
  assert.equal(snapshot().id, old.id);
  put('src/price.js', 'charge(37);');
  put('note.md', 'leave this edit\n');
  const now = snapshot();
  assert.deepEqual(history(root, options).map(x => x.id), [now.id, old.id]);
  assert.equal(readSnapshot(root, old.id, options).fingerprint, old.fingerprint);
  const a = preview('src/price.js', old.id);
  assert.equal(a.before, 'charge(37);');
  assert.equal(a.after, 'charge(35);\r\n');
  assert.equal(read('src/price.js'), a.before);
  const result = apply(a);
  assert.equal(read('src/price.js'), a.after);
  assert.equal(result.fingerprint, current().fingerprint);
  assert.throws(() => apply(a), /Preview/);
  apply(preview(result.path, result.backupId));
  assert.equal(read('src/price.js'), a.before);
  const undo = apply(preview('src/price.js'));
  assert.equal(read('src/price.js'), 'charge(33);\n');
  apply(preview('src/price.js', undo.backupId));
  assert.equal(read('src/price.js'), 'charge(37);');
  assert.equal(git('write-tree'), index);
  assert.equal(read('note.md'), 'leave this edit\n');
});

test('create and remove require previews, support empty files and have independent undo targets', t => {
  const { root, snapshot, preview, apply, read, put } = setup(t);
  rmSync(join(root, 'old.txt'));
  put('zero.txt', '');
  snapshot();
  const a = preview('old.txt');
  assert.equal(a.action, 'create');
  assert.equal(a.before, null);
  const created = apply(a);
  assert.equal(read('old.txt'), 'a receipt\n');
  const b = preview('zero.txt');
  assert.equal(b.action, 'remove');
  assert.equal(b.before, '');
  assert.equal(b.after, null);
  const removed = apply(b);
  assert.equal(existsSync(join(root, 'zero.txt')), false);
  apply(preview('zero.txt', removed.backupId));
  assert.equal(read('zero.txt'), '');
  apply(preview('old.txt', created.backupId));
  assert.equal(existsSync(join(root, 'old.txt')), false);
});

test('ignore follows only this version and never hides source from review, test evidence or history', t => {
  const { root, options, current, put, snapshot, read, preview, apply } = setup(t);
  put('old.txt', 'one\n');
  const a = snapshot();
  assert.equal(setIgnored(root, { path: 'old.txt', ignored: true, fingerprint: a.fingerprint }, options), true);
  assert.equal(history(root, options)[0].files[0].ignored, true);
  put('src/price.js', 'change\n');
  assert.equal(describe(root, current(), options).files[0].ignored, true);
  assert.equal(read('old.txt'), 'one\n');
  put('old.txt', 'two\n');
  assert.equal(snapshot().files[0].ignored, false);
  assert.throws(() => setIgnored(root, { path: 'old.txt', fingerprint: a.fingerprint, ignored: false }, options), /changed/);
  const permit = preview('old.txt');
  const dir = timelineDirectory(root, options), note = join(dir, 'session-notes.json');
  writeFileSync(note, '{}');
  assert.equal(clearHistory(root, options), 2);
  assert.deepEqual(history(root, options), []);
  assert.equal(existsSync(note), true);
  assert.throws(() => apply(permit), /Preview/);
  assert.equal(read('old.txt'), 'two\n');
});

test('reject stale, tampered, withheld, malformed and damaged restore attempts', t => {
  const { root, options, put, current, snapshot, apply, preview, read } = setup(t);
  put('old.txt', 'one');
  put('other.txt', 'new file');
  put('.env', 'private content');
  put('binary.bin', Buffer.from([0, 1]));
  const a = snapshot();
  assert.ok(a.files.filter(x => x.path === '.env' || x.path === 'binary.bin').every(f => !f.canRestore));
  const folder = timelineDirectory(root, options);
  for (const f of readdirSync(folder)) assert.doesNotMatch(readFileSync(join(folder, f), 'utf8'), /private content/);
  for (const p of ['../outside', '.git/config', 'C:/host', '.env', 'binary.bin', '', 'file:stream']) {
    assert.throws(() => previewRestore(root, { path: p, fingerprint: a.fingerprint, id: 'base' }, options));
  }
  assert.throws(() => readSnapshot(root, '../bad', options));
  assert.throws(() => timelineDirectory(root, { storage: join(root, 'local') }), /outside/);
  const b = preview('old.txt');
  assert.throws(() => apply({ ...b, path: 'other.txt' }), /changed/);
  assert.equal(read('other.txt'), 'new file');
  const c = preview('old.txt');
  put('other.txt', 'concurrent edit');
  assert.throws(() => apply(c), /changed/);
  const d = preview('old.txt');
  put('old.txt', 'two');
  assert.throws(() => apply(d), /changed/);
  assert.equal(read('old.txt'), 'two');
  const file = join(folder, 'snapshot-' + a.id + '.json');
  writeFileSync(file, '{}');
  assert.throws(() => previewRestore(root, { path: 'old.txt', id: a.id, fingerprint: current().fingerprint }, options), /damaged/);
  assert.equal(read('old.txt'), 'two');
});

test('history has bounded retention and is isolated per worktree', t => {
  const { root, options, put, current, snapshot } = setup(t);
  put('old.txt', 'version 1');
  const report = current();
  for (let n = 0; n < 23; n++) capture(root, { ...report, checks: [{ name: 'ci', status: 'passed', durationMs: n }] }, options);
  assert.equal(history(root, options).length, 20);
  const other = setup(t);
  assert.deepEqual(history(other.root, options), []);
  assert.throws(() => readSnapshot(other.root, snapshot().id, options));
});

for (const type of ['link', 'symlink']) test('timeline rejects ' + type + ' aliases', t => {
  const { root, options, put, snapshot, preview, save } = setup(t);
  const outside = save('outside.txt', 'external\n');
  try {
    if (type === 'link') linkSync(outside, join(root, 'alias'));
    else symlinkSync(outside, join(root, 'alias'));
  } catch (err) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(err.code)) return t.skip('Link creation is restricted.');
    throw err;
  }
  put('safe.txt', 'retained');
  const row = snapshot().files.find(f => f.path === 'alias');
  assert.equal(row.canRestore, false);
  assert.throws(() => preview('alias'));
  assert.equal(readFileSync(outside, 'utf8'), 'external\n');
  assert.equal(history(root, options).length, 1);
});
