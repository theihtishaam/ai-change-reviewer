import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { agentApi, agentBrief, agentProposal } from '../lib/agent-review.mjs';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';
import { decide } from '../lib/decision.mjs';
import { inspectDashboard } from '../lib/review.mjs';

function checkout(t, initial = {}) {
  const temp = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(temp, 'acr-agent-'));
  t.after(() => {
    assert.equal(realpathSync.native(root), root);
    assert.equal(dirname(root), temp);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name))),
    GIT_CONFIG_GLOBAL: join(root, 'empty-config'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, windowsHide: true });
  const write = (name, text) => writeFileSync(join(root, name), text);
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  if (Object.keys(initial).length) {
    for (const [name, value] of Object.entries(initial)) write(name, value);
    git('add', '--all');
    git('commit', '-qm', 'baseline');
  }
  const snapshot = (allow = []) => decide(inspectDashboard(root), [], allow);
  return { root, write, snapshot };
}

function changes(t) {
  const lines = Array.from({ length: 25 }, (_, i) => '// original-' + i + '\n');
  const project = checkout(t, { 'app.js': lines.join(''), 'manual.txt': 'outside-rename-marker' });
  lines[1] = '// edited-first\n';
  lines[20] = '// edited-second\n';
  project.write('app.js', lines.join(''));
  project.write('data.txt', 'brand-new-row');
  renameSync(join(project.root, 'manual.txt'), join(project.root, 'guide.txt'));
  return project;
}

const item = (id, decision = 'discuss', note = 'Check this change.') => ({ id, decision, note });
const proposal = (report, ...items) => ({
  format: 'acr-agent-proposal/v1', base: report.base, fingerprint: report.fingerprint, items,
});

test('default brief carries ranges and reply contract, opt-in includes only changed hunks with context', t => {
  const report = changes(t).snapshot();
  report.checks.push({ status: 'failed', name: 'check-marker', command: 'command-marker' });
  report.findings.push({ severity: 'medium', title: 'Check failed', detail: 'detail-marker' });
  const copy = structuredClone(report), brief = agentBrief(report);
  assert.equal(brief.format, 'acr-agent-brief/v1');
  assert.equal(brief.includeDiff, false);
  assert.equal(brief.checks.failed, 1);
  assert.deepEqual(brief.replyTemplate, proposal(report));
  const schema = brief.replySchema.properties.items.items;
  assert.deepEqual(schema.properties.decision.enum, ['accept', 'reject', 'discuss']);
  assert.deepEqual(schema.properties.id.enum, ['f1', 'f1h1', 'f1h2', 'f2', 'f3']);
  assert.deepEqual(brief.files.map(f => [f.path, f.targetIds]), [
    ['app.js', ['f1', 'f1h1', 'f1h2']], ['data.txt', ['f2']], ['guide.txt', ['f3']],
  ]);
  assert.equal(brief.files[2].previousPath, 'manual.txt');
  assert.deepEqual(brief.files[0].hunks[0], {
    id: 'f1h1', oldStart: 1, oldCount: 5, newStart: 1, newCount: 5, truncated: false,
  });
  assert.doesNotMatch(JSON.stringify(brief), /original-|edited-|brand-new|marker|"rows"|"before"|"after"/u);
  const full = agentBrief(report, { includeDiff: true });
  const rows = full.files[0].hunks[0].rows;
  assert.deepEqual(rows.slice(0, 3), [
    { type: 'context', oldNo: 1, newNo: 1, text: '// original-0' },
    { type: 'remove', oldNo: 2, newNo: null, text: '// original-1' },
    { type: 'add', oldNo: null, newNo: 2, text: '// edited-first' },
  ]);
  assert.equal(full.files[1].hunks[0].rows[0].noNewline, true);
  assert.doesNotMatch(JSON.stringify(full), /original-10|marker|"before"|"after"/u);
  assert.deepEqual(report, copy);
});

test('sensitive paths and content on either side, binary and out-of-scope changes have no targets', t => {
  const { root, write, snapshot } = checkout(t, {
    'old.js': ['const api_key', '= "before-marker";'].join(' '), 'legacy.txt': 'rename-marker',
  });
  write('old.js', 'safe replacement');
  write('new.js', ['const password', '= "after-marker";'].join(' '));
  write('.env.example', 'env-marker');
  write('pic.bin', Buffer.from('\0binary-marker'));
  write('other.txt', 'scope-marker');
  renameSync(join(root, 'legacy.txt'), join(root, 'moved.txt'));
  const report = snapshot(['old.js', 'new.js', '.env.example', 'pic.bin', 'moved.txt']);
  const page = agentBrief(report, { includeDiff: true });
  assert.equal(page.files.length, 6);
  assert.doesNotMatch(JSON.stringify(page), /marker|safe replacement/u);
  for (const file of page.files) {
    assert.equal(file.withheld, true, file.path);
    assert.deepEqual(file.targetIds, []);
    assert.deepEqual(file.hunks, []);
    assert.throws(() => agentProposal(report, proposal(report, item(file.id))), /withheld/);
  }
  const outside = page.files.find(f => f.path === 'other.txt');
  assert.throws(() => agentProposal(report, proposal(report, item(outside.id + 'h1'))), /withheld/);
});

test('recommendations round-trip as inert notes with every hunk and file pending', t => {
  const { root, snapshot } = changes(t);
  const report = snapshot(), copy = structuredClone(report);
  const note = 'Review the rounding.\n<script>ignored</script> echo ignored > touched.txt';
  const text = agentProposal(report, proposal(report,
    item('f1h2', 'accept', note), item('f1h1', 'reject'), item('f2', 'discuss'), item('f3', 'accept')));
  assert.equal(typeof text, 'string');
  assert.doesNotMatch(text, /original-|edited-|brand-new|outside-rename-marker/u);
  assert.equal(existsSync(join(root, 'touched.txt')), false);
  const review = reviewState(report);
  review.importJSON(text);
  assert.equal(review.note('f1h2'), '[Agent recommends accept] ' + note);
  assert.equal(review.note('f1h1'), '[Agent recommends reject] Check this change.');
  assert.equal(review.note('f2'), '[Agent recommends discuss] Check this change.');
  assert.equal(review.note('f1'), '');
  assert.equal(review.note('f2h1'), '');
  assert.equal(review.summary().notes, 4);
  assert.equal(review.summary().pending, 3);
  assert.deepEqual(review.decisions, {});
  assert.equal(acceptedPatch(report.files, review.decisions), '');
  assert.deepEqual(report, copy);
});

test('the offline browser gets the same brief, safe targets and pending review without Node APIs', t => {
  const report = changes(t).snapshot();
  const offline = runInNewContext('(' + agentApi.toString() + ')(' + reviewState.toString() + ')', { TextEncoder });
  for (const options of [{}, { fileId: 'f1', includeDiff: true, limit: 1 }]) {
    assert.equal(JSON.stringify(offline.agentBrief(report, options)), JSON.stringify(agentBrief(report, options)));
  }
  const data = proposal(report, item('f1h2', 'reject'));
  assert.equal(offline.agentProposal(report, data), agentProposal(report, data));
  report.files[0].path = 'unsafe\u202ename.js';
  const unsafe = offline.agentBrief(report, { includeDiff: true, fileId: 'f1' });
  assert.equal(unsafe.files[0].withheld, true);
  assert.doesNotMatch(JSON.stringify(unsafe), /unsafe\u202e|edited-/u);
  assert.throws(() => offline.agentProposal(report, data), /withheld/);
});

test('only exact, snapshot-bound, unique and nonoverlapping recommendation items are accepted', t => {
  const { write, snapshot } = changes(t);
  const report = snapshot(), valid = proposal(report, item('f1'));
  for (const invalid of [
    null, 'string', [], {}, { ...valid, format: 'other' }, { ...valid, base: 'empty' },
    { ...valid, command: 'ignored' }, { ...valid, items: {} }, proposal(report),
    proposal(report, ...Array.from({ length: 101 }, () => item('f1'))),
    proposal(report, item('f1'), item('f1h1')), proposal(report, item('f1h2'), item('f1')),
    proposal(report, item('f1h2'), item('f1h2', 'reject')),
    proposal(report, { ...item('f1'), status: 'accepted' }), proposal(report, { id: 'f1', decision: 'reject' }),
    proposal(report, item('f1', 'accepted')), proposal(report, item('f1', 'accept', '  ')),
    proposal(report, item('f1', 'accept', 1)), proposal(report, item('f1', 'accept', 'x'.repeat(2001))),
    ...['f2h1', 'f0', 'f01', 'f1h99', 'f9', '__proto__', '../f1', null].map(id => proposal(report, item(id))),
  ]) assert.throws(() => agentProposal(report, invalid), Error);
  write('data.txt', 'different file contents');
  assert.throws(() => agentProposal(snapshot(), valid), /different snapshot/);
});

test('pagination visits all hunks once, groups files, excludes partial file IDs and handles empty pages', t => {
  const report = changes(t).snapshot();
  const a = agentBrief(report, { limit: 1 });
  assert.deepEqual([a.total, a.remaining, a.nextOffset, a.truncated], [4, 3, 1, true]);
  assert.deepEqual(a.files[0].targetIds, ['f1h1']);
  assert.throws(() => agentProposal(a, proposal(a, item('f1'))), /full local dashboard/);
  const b = agentBrief(report, { offset: a.nextOffset, limit: 2 });
  assert.deepEqual(b.files.map(f => f.targetIds), [['f1h2'], ['f2']]);
  const c = agentBrief(report, { offset: b.nextOffset, limit: 2 });
  assert.deepEqual(c.files.map(f => f.id), ['f3']);
  assert.deepEqual([c.remaining, c.nextOffset, c.truncated], [0, null, false]);
  const file = agentBrief(report, { fileId: 'f1', offset: 1, includeDiff: true });
  assert.equal(file.total, 2);
  assert.equal(file.files.length, 1);
  assert.equal(file.files[0].hunks[0].id, 'f1h2');
  assert.doesNotMatch(JSON.stringify(file), /edited-first|brand-new/u);
  assert.deepEqual(agentBrief(report, { offset: 8 }).files, []);
  for (const bad of [
    { includeDiff: 'true' }, { fileId: 'f99' }, { fileId: 'f1h1' }, { limit: 0 }, { limit: 101 },
    { limit: 1.5 }, { offset: -1 }, { offset: '0' }, { offset: Infinity },
  ]) assert.throws(() => agentBrief(report, bad), Error);
});

test('empty checkout and large escaped diffs stay within 128 KiB including the reply schema', t => {
  const { write, snapshot } = checkout(t);
  const empty = agentBrief(snapshot());
  assert.deepEqual([empty.files, empty.total, empty.remaining, empty.nextOffset], [[], 0, 0, null]);
  const line = '雪"\\'.repeat(5000);
  for (let i = 0; i < 10; i++) write(i + '.txt', line + i);
  const report = snapshot();
  const seen = [];
  let offset = 0;
  while (offset !== null) {
    const page = agentBrief(report, { includeDiff: true, offset });
    assert.ok(Buffer.byteLength(JSON.stringify(page, null, 2) + '\n') <= 128 * 1024);
    assert.ok(page.files.length > 0 && page.files.length < 10);
    for (const file of page.files) {
      assert.equal(file.hunks[0].rows[0].text, line + file.path[0]);
      seen.push(file.id);
    }
    assert.equal(page.remaining, report.files.length - seen.length);
    assert.equal(page.nextOffset, page.remaining ? seen.length : null);
    offset = page.nextOffset;
  }
  assert.deepEqual(seen, report.files.map(file => file.id));
});

test('a huge line or long hunk cannot be mistaken for a complete target and findings are bounded', t => {
  const { write, snapshot } = checkout(t);
  write('large.txt', 'huge-marker' + 'x'.repeat(512 * 1024));
  write('many.txt', 'row-marker\n'.repeat(1000));
  const report = snapshot();
  report.findings.push({ path: 'large.txt', severity: 'high', title: 'finding-marker' + 'a'.repeat(200_000) });
  for (let i = 0; i < 1000; i++) report.findings.push({ severity: 'low', title: 'Label ' + i });
  for (const includeDiff of [false, true]) {
    const page = agentBrief(report, { includeDiff });
    assert.equal(page.truncated, true);
    assert.equal(page.remaining, 0);
    assert.equal(page.nextOffset, null);
    assert.equal(page.findingsOmitted, 992);
    assert.equal(page.files[0].findingsOmitted, 1);
    assert.doesNotMatch(JSON.stringify(page), /marker/u);
    for (const f of page.files) {
      assert.equal(f.hunks[0].truncated, true);
      assert.deepEqual(f.targetIds, []);
      assert.throws(() => agentProposal(report, proposal(report, item(f.id))), /incomplete/);
    }
  }
});
