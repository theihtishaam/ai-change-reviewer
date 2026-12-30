import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderChallenge } from '../lib/challenge-report.mjs';

const formats = ['text', 'markdown', 'html'];
const target = { table: 'notes', key: 'ref', field: 'body' };
function run(label, verdict) {
  const cases = [
    ['control', 1, 1, 1], ['drop', 0, 0, 0], ['wrong-key', 1, 0, 0], ['wrong-value', 1, 1, 0],
  ].map(([fault, rows, keyMatches, exactMatches]) => {
    const status = fault === 'control' ? 'passed' : verdict;
    const trial = { exitCode: status === 'rejected' ? 7 : 0, verified: true, rows, keyMatches, exactMatches, reason: null };
    return { fault, status, trials: [trial, { ...trial }] };
  });
  return { label, verdict, cases };
}
const demo = () => ({ target, demo: true, verdict: 'demonstrated',
  runs: [run('Response only', 'missed'), run('Read after save', 'rejected')] });

test('challenge reports keep both trials, distinguish stored data from exit codes and never mutate the report', () => {
  const report = demo(), before = structuredClone(report);
  for (const format of [...formats, 'json']) {
    const doc = renderChallenge(report, format);
    assert.equal(doc, renderChallenge(report, format));
    assert.ok(doc.endsWith('\n'));
    assert.deepEqual(report, before);
    if (format === 'json') {
      assert.deepEqual(JSON.parse(doc), report);
      continue;
    }
    for (const expected of ['Synthetic example', 'Demonstrated', 'Response only', 'Read after save', 'Normal save',
      'Dropped write', 'Wrong key', 'Wrong value', '0, 0', '7, 7', 'Missed', 'Rejected', 'independent read',
      'confirm its cause', 'fresh connection', 'original request', 'all three counts equal 1']) {
      assert.ok(doc.includes(expected), expected);
    }
  }
  const text = renderChallenge(report);
  assert.match(text, /Normal save +0, 0 +1, 1 +1, 1 +1, 1 +Passed/);
  assert.match(text, /Dropped write +0, 0 +0, 0 +0, 0 +0, 0 +Missed/);
  assert.match(text, /Wrong key +7, 7 +1, 1 +0, 0 +0, 0 +Rejected/);
  assert.match(text, /Wrong value +0, 0 +1, 1 +1, 1 +0, 0 +Missed/);
  const page = renderChallenge(report, 'html');
  assert.match(page, /default-src 'none'/);
  assert.match(page, /@media\(max-width:/);
  assert.match(page, /scope="row"/);
  assert.match(page, /scope="col"/);
  assert.doesNotMatch(page, /<script|<link|<iframe|\s(src|href)=|url\(/i);
  assert.throws(() => renderChallenge(report, 'constructor'), /--format/);
});

test('advice identifies only the missed assertions and avoids claiming a failure proves the cause', () => {
  const selected = run('Selected test', 'rejected');
  const report = { target, demo: false, verdict: 'rejected', runs: [selected] };
  for (const format of formats) {
    const doc = renderChallenge(report, format);
    assert.match(doc, /confirm its cause/);
    assert.doesNotMatch(doc, /SELECT COUNT|Synthetic example|Missed means/);
  }
  report.verdict = selected.verdict = selected.cases[3].status = 'missed';
  for (const trial of selected.cases[3].trials) trial.exitCode = 0;
  for (const format of formats) {
    const doc = renderChallenge(report, format);
    assert.match(doc, /Check the stored value/);
    assert.doesNotMatch(doc, /Count the rows|Match the requested key/);
  }
});

test('inconclusive output keeps unavailable counts distinct from zero and treats diagnostics as inert text', () => {
  const attack = '</style><script>alert(1)</script>\n# Faked\u001b[2J\u202e [link](https://example.invalid) | @mention';
  const trial = { exitCode: null, verified: false, rows: null, keyMatches: null, exactMatches: null, reason: attack };
  const report = { target, demo: false, verdict: 'inconclusive', runs: [{ label: attack, verdict: 'inconclusive',
    cases: [{ fault: 'control', status: 'inconclusive', trials: [trial, { ...trial, exitCode: 0, reason: null }] }] }] };
  for (const format of formats) {
    const doc = renderChallenge(report, format);
    assert.match(doc, /Inconclusive/);
    assert.match(doc, /trial 1/);
    assert.match(doc, /did not verify/);
    assert.doesNotMatch(doc, /[\u001b\u202e]|\n# Faked|0, 0|SELECT COUNT|Missed means|undefined/);
    if (format !== 'text') assert.doesNotMatch(doc, /<script/i);
    if (format === 'markdown') assert.doesNotMatch(doc, /\]\(|@mention|https:/);
  }
  const bad = { ...demo(), target: { table: 'x"; DROP TABLE notes; --', key: attack, field: attack } };
  for (const format of formats) assert.doesNotMatch(renderChallenge(bad, format), /DROP TABLE|<script/);
});

test('comparison highlights changes, limits advice to current misses and distinguishes unchanged outcomes', () => {
  const original = run('Original test', 'rejected'), proposed = run('Proposed test', 'missed');
  original.verdict = 'inconclusive';
  original.cases[1].status = 'inconclusive';
  original.cases[1].trials[1].exitCode = 0;
  [original.cases[2], proposed.cases[2]] = [proposed.cases[2], original.cases[2]];
  const report = { target, demo: false, verdict: 'inconclusive', runs: [original, proposed],
    comparison: { newlyMissed: ['wrong-value'], newlyRejected: ['wrong-key'], uncertain: ['drop'] } };
  for (const format of formats) {
    const doc = renderChallenge(report, format);
    assert.match(doc, /Now passes despite a wrong value/);
    assert.ok(doc.indexOf('Now passes') < doc.indexOf('Original test'));
    assert.match(doc, /Now returns a failure for a wrong key/);
    assert.match(doc, /inconclusive for a dropped write/);
    assert.match(doc, /cannot identify the cause/);
    assert.doesNotMatch(doc, /Match the requested key/);
    const equal = { ...report, verdict: 'rejected', comparison: { newlyMissed: [], newlyRejected: [], uncertain: [] },
      runs: [run('Original test', 'rejected'), run('Proposed test', 'rejected')] };
    assert.match(renderChallenge(equal, format), /same outcome for each verified fault/);
  }
});

test('a single lost check distinguishes normal saves from deliberately changed data', () => {
  const original = run('Original test', 'rejected');
  const proposed = structuredClone(original);
  proposed.label = 'Proposed test';
  proposed.verdict = proposed.cases[3].status = 'missed';
  for (const trial of proposed.cases[3].trials) trial.exitCode = 0;
  const report = { target, demo: false, verdict: 'missed', runs: [original, proposed],
    comparison: { newlyMissed: ['wrong-value'], newlyRejected: [], uncertain: [] } };
  for (const format of formats) {
    const doc = renderChallenge(report, format);
    assert.match(doc, /The edited test accepted the wrong saved value/);
    assert.match(doc, /Both tests passed on normal saves/);
    assert.match(doc, /original failed twice and the edited test passed twice/);
  }
});

const sqlite = process.getBuiltinModule?.('node:sqlite');
test('the reusable SQL in every report checks all three counts, even for case-insensitive columns',
  { skip: !sqlite && 'Requires node:sqlite' }, t => {
    const db = new sqlite.DatabaseSync(':memory:');
    t.after(() => db.close());
    db.exec('CREATE TABLE "order" ("key" TEXT COLLATE NOCASE, "content" TEXT COLLATE NOCASE);');
    const report = { ...demo(), target: { table: 'order', key: 'key', field: 'content' } };
    const query = renderChallenge(report).match(/SELECT COUNT[^;]+;/u)[0];
    assert.equal(renderChallenge(report, 'markdown').split('```sql\n')[1].split('\n```')[0], query);
    const html = renderChallenge(report, 'html').split('<pre><code>')[1].split('</code>')[0];
    assert.equal(html.replaceAll('&quot;', '"'), query);
    const check = db.prepare(query);
    const read = () => Object.values(check.get({ ':expected_key': 'a', ':expected_value': 'hello' }));
    assert.deepEqual(read(), [0, 0, 0]);
    db.exec(`INSERT INTO "order" VALUES ('A', 'hello')`);
    assert.deepEqual(read(), [1, 0, 0]);
    db.exec(`UPDATE "order" SET "key" = 'a', "content" = 'Hello'`);
    assert.deepEqual(read(), [1, 1, 0]);
    db.exec(`UPDATE "order" SET "content" = 'hello'`);
    assert.deepEqual(read(), [1, 1, 1]);
  });
