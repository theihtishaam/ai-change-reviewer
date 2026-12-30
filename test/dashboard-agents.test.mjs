import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { agentApi, agentProposal } from '../lib/agent-review.mjs';
import { dashboardHtml } from '../lib/dashboard.mjs';
import { dashboardAgents } from '../lib/dashboard-agents.mjs';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';

const item = (id, note, decision = 'discuss') => ({ id, note, decision });
const proposal = ({ base, fingerprint }, ...items) => ({ format: 'acr-agent-proposal/v1', base, fingerprint, items });
const payload = html => JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^]*?)<\/script>/)[1]);

test('preloaded recommendations remain pending and untrusted text stays outside the dashboard script', () => {
  const report = dashboardDemo(), injected = '</script><img src=x onerror=alert(1)>';
  const reviewJSON = agentProposal(report, proposal(report, item('f1h1', injected, 'accept')));
  const page = dashboardHtml(report, { reviewJSON });
  const script = html => html.match(/<script>([^]*?)<\/script>/)[1];
  assert.equal(script(page), script(dashboardHtml(report)));
  assert.match(script(page), /function agentApi\(/);
  assert.match(script(page), /function dashboardAgents\(/);
  assert.ok(!page.includes(injected));
  const loaded = payload(page);
  assert.equal(loaded.replay, undefined);
  const state = reviewState(loaded);
  state.importJSON(loaded.reviewJSON);
  assert.equal(state.note('f1h1'), '[Agent recommends accept] ' + injected);
  assert.deepEqual(state.decisions, {});
  for (const verdict of ['accepted', 'rejected']) {
    state.decide('f1h2', verdict);
    assert.throws(() => dashboardHtml(report, { reviewJSON: state.exportJSON() }), /pending/);
  }
  assert.throws(() => dashboardHtml({ ...report, base: 'empty' }, { reviewJSON }), /snapshot/);
  const raw = payload(dashboardHtml({ ...report, reviewJSON: state.exportJSON(), replay: {} }));
  assert.equal(raw.reviewJSON, undefined);
  assert.equal(raw.replay, undefined);
});

// Exercise the actual serialized offline functions, including the native
// file and clipboard paths, with just the element operations the panel uses.
function harness(report = dashboardDemo(), clipboard = true) {
  let panel, copied, saved, notice, focus, changed = 0, closed = 0;
  const runtime = { TextEncoder, TextDecoder, navigator: {} };
  if (clipboard) runtime.navigator.clipboard = { writeText: async value => { copied = value; } };
  const api = runInNewContext('(' + agentApi + ')(' + reviewState + ')', runtime);
  const create = runInNewContext('(' + dashboardAgents + ')', runtime);
  const state = reviewState(report);
  function el(tag, cls, ...children) {
    return {
      tag, cls, children: children.filter(Boolean), value: '', textContent: '', disabled: false,
      append(...items) { this.children.push(...items); },
      setAttribute(key, value) { this[key] = value; },
      focus() { focus = this.id; },
      select() { this.selected = true; },
    };
  }
  const ui = create({
    ...api, report, state, el, currentFile: () => report.files[0],
    button: (label, click, cls) => ({ ...el('button', cls, label), click }),
    showDialog: (title, body) => { assert.equal(title, 'Agent review'); panel = body; },
    save: (name, content, mime) => { saved = { name, data: JSON.parse(content), mime }; },
    notify: text => { notice = text; }, close: () => { closed++; }, changed: () => { changed++; },
    summaryDialog: () => {},
  });
  const walk = node => [node, ...node.children.flatMap(v => v && typeof v === 'object' ? walk(v) : [])];
  const find = id => walk(panel).find(node => node.id === id);
  const action = ui.action();
  action.click();
  return {
    report, state, find, action, copied: () => copied, saved: () => saved,
    notice: () => notice, focus: () => focus, changed: () => changed, closed: () => closed,
    submit(data) {
      find('agentProposal').value = typeof data === 'string' ? data : JSON.stringify(data);
      find('agentApply').click();
    },
    upload(file) {
      find('agentUpload').files = [file];
      return find('agentUpload').onchange();
    },
  };
}

test('copy and download use the same page with explicit, temporary source opt-in', async () => {
  const h = harness(), { find } = h;
  assert.equal(h.action['aria-haspopup'], 'dialog');
  assert.equal(h.action['aria-keyshortcuts'], 'a');
  assert.equal(h.focus(), 'agentScope');
  assert.equal(find('agentIncludeDiff').checked, false);
  find('agentDownload').click();
  const { data, mime } = h.saved();
  assert.equal(data.includeDiff, false);
  assert.equal(data.format, 'acr-agent-brief/v1');
  assert.equal(mime, 'application/json');
  await find('agentCopy').click();
  assert.equal(h.copied(), find('agentPreview').value);
  assert.ok(h.copied().includes(JSON.stringify(data, null, 2)));
  assert.doesNotMatch(h.copied(), /MAX_ATTEMPTS|"rows"/);
  find('agentIncludeDiff').checked = true;
  find('agentIncludeDiff').onchange();
  find('agentScope').value = 'f1';
  find('agentScope').onchange();
  assert.match(find('agentPreview').value, /MAX_ATTEMPTS/);
  find('agentDownload').click();
  assert.equal(h.saved().data.files.length, 1);
  assert.equal(h.saved().data.fileId, 'f1');
  assert.match(h.saved().name, /-diff\.json$/);
  h.action.click();
  assert.equal(find('agentIncludeDiff').checked, false);
  assert.doesNotMatch(find('agentPreview').value, /MAX_ATTEMPTS/);
});

test('pages advance and reverse by actual cursor and clipboard denial leaves a selectable prompt', async () => {
  const report = dashboardDemo();
  const file = report.files[0];
  file.hunks = Array.from({ length: 48 }, (_, i) => ({ ...file.hunks[0], id: 'f1h' + (i + 1) }));
  const h = harness(report, false), { find } = h;
  assert.equal(find('agentPrevious').disabled, true);
  assert.equal(find('agentNext').disabled, false);
  find('agentNext').click();
  assert.equal(find('agentNext').disabled, true);
  assert.match(find('agentRange').textContent, /41–53 of 53/);
  find('agentDownload').click();
  assert.equal(h.saved().data.offset, 40);
  assert.equal(h.saved().data.files[0].hunks[0].id, 'f1h41');
  find('agentPrevious').click();
  assert.match(find('agentRange').textContent, /1–40 of 53/);
  await find('agentCopy').click();
  assert.equal(find('agentPreview').selected, true);
  assert.equal(h.focus(), 'agentPreview');
  const empty = harness({ ...dashboardDemo(), files: [] });
  assert.equal(empty.find('agentCopy').disabled, true);
  assert.equal(empty.find('agentDownload').disabled, true);
});

test('paste merges notes over human decisions, skips duplicates and is one undoable edit', () => {
  const h = harness(), { report, state } = h;
  state.decide('f1h1', 'accepted');
  state.decide('f1h2', 'rejected');
  state.setNote('f1h1', 'Human note');
  state.setNote('f1', 'Keep this file note.');
  const before = state.exportJSON(), decisions = state.decisions;
  h.submit(proposal(report, item('f1h1', 'Reconsider.', 'reject'), item('f2', 'Check taxes.', 'accept')));
  assert.equal(h.changed(), 1);
  assert.equal(h.closed(), 1);
  assert.equal(state.note('f1h1'), 'Human note\n\n[Agent recommends reject] Reconsider.');
  assert.equal(state.note('f1'), 'Keep this file note.');
  assert.equal(state.note('f2'), '[Agent recommends accept] Check taxes.');
  assert.deepEqual(state.decisions, decisions);
  const first = state.exportJSON();
  h.action.click();
  h.submit(proposal(report, item('f1h1', 'Reconsider.', 'reject')));
  assert.match(h.find('agentStatus').textContent, /already present/);
  assert.equal(h.changed(), 1);
  h.submit(proposal(report, item('f2', 'Check taxes.', 'accept'), item('f3', 'New issue.')));
  assert.match(h.notice(), /Skipped 1 duplicate/);
  assert.equal(state.undo(), true);
  assert.equal(state.exportJSON(), first);
  assert.equal(state.undo(), true);
  assert.equal(state.exportJSON(), before);
});

test('Current file applies to the entire proposal, including file uploads and similar ID prefixes', async () => {
  const report = dashboardDemo();
  for (let n = 7; n <= 10; n++) {
    const file = report.files[0];
    report.files.push({ ...file, id: 'f' + n, path: 'other-' + n + '.js',
      hunks: [{ ...file.hunks[0], id: 'f' + n + 'h1' }] });
  }
  const h = harness(report), { state, find } = h;
  state.decide('f1h1', 'rejected');
  state.setNote('f1', 'Human note.');
  const before = state.exportJSON();
  const scope = find('agentScope');
  scope.value = 'f1';
  scope.onchange();
  assert.match(find('agentScopeHelp').textContent, /current file only/);
  const local = item('f1h1', 'Recheck this.');
  for (const other of ['f2', 'f3h1', 'f10', 'f10h1']) {
    h.submit(proposal(report, local, item(other, 'Different file.')));
    assert.match(find('agentStatus').textContent, /another file/);
    assert.equal(state.exportJSON(), before);
  }
  const upload = proposal(report, item('f1', 'File note.'), item('f2', 'Different file.'));
  await h.upload(new Blob([JSON.stringify(upload)]));
  find('agentApply').click();
  assert.equal(h.changed(), 0);
  assert.equal(h.closed(), 0);
  assert.equal(state.exportJSON(), before);
  h.submit(proposal(report, local, item('f1h2', 'Same file.')));
  assert.equal(state.status('f1h1'), 'rejected');
  assert.match(state.note('f1h2'), /Same file/);
  state.undo();
  assert.equal(state.exportJSON(), before);
  h.action.click();
  find('agentScope').value = 'f1';
  find('agentScope').onchange();
  h.submit(proposal(report, item('f1', 'Only this file.')));
  assert.equal(state.note('f1'), 'Human note.\n\n[Agent recommends discuss] Only this file.');
});

test('invalid, oversized or stale replies and merged notes over 4,000 characters fail atomically', () => {
  const h = harness(), { report, state, find } = h;
  state.setNote('f2', 'a'.repeat(3990));
  const before = state.exportJSON();
  const data = proposal(report, item('f1h1', 'First valid note.'), item('f2', 'Too much.'));
  for (const [raw, error] of [
    [data, /4,000/], ['{', /single JSON/], ['雪'.repeat(360000), /1 MiB/],
    [{ ...data, fingerprint: 'stale' }, /snapshot/], [proposal(report, item('f4', 'Out of scope.')), /withheld/],
  ]) {
    h.submit(raw);
    assert.match(find('agentStatus').textContent, error);
    assert.equal(find('agentProposal')['aria-invalid'], 'true');
    assert.equal(state.exportJSON(), before);
  }
  assert.equal(h.closed(), 0);
  assert.equal(h.changed(), 0);
});

test('file import validates UTF-8 and size, waits for Add notes and shares the paste validator', async () => {
  const h = harness(), { state, report, find } = h;
  await h.upload(new Blob([Uint8Array.of(255)]));
  assert.match(find('agentStatus').textContent, /UTF-8/);
  await h.upload({ size: 1024 * 1024 + 1 });
  assert.match(find('agentStatus').textContent, /1 MiB/);
  const data = proposal(report, item('f1h1', 'Needs coverage.'));
  await h.upload(new Blob([JSON.stringify(data)]));
  assert.deepEqual(JSON.parse(find('agentProposal').value), data);
  assert.equal(state.canUndo, false);
  find('agentApply').click();
  assert.equal(state.note('f1h1'), '[Agent recommends discuss] Needs coverage.');
  assert.equal(h.changed(), 1);
  assert.deepEqual(state.decisions, {});
});
