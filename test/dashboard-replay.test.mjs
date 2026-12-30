import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { dashboardHtml } from '../lib/dashboard.mjs';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { dashboardReplay } from '../lib/dashboard-replay.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';
import { validateReplay } from '../lib/replay-evidence.mjs';

function fixture() {
  const report = { ...dashboardDemo(), demo: false, findings: [], verdict: 'review' };
  const [source, , testFile] = report.files;
  report.files = [source, testFile];
  const state = reviewState(report);
  state.decide(source.hunks[0].id, 'accepted');
  state.decide(testFile.id, 'rejected');
  const edit = (file, hunk) => {
    const line = hunk.rows.find(r => r.type !== 'context');
    return { id: hunk.id, path: file.path, side: line.newNo == null ? 'before' : 'after', line: line.newNo ?? line.oldNo };
  };
  const trials = ['base', 'selection', 'code', 'test', 'both', 'base', 'code', 'both'].flatMap((variant, i) =>
    Array.from({ length: 2 }, () => ({
      variant, mode: i < 5 ? 'normal' : 'replay', exitCode: [1, 5, 6].includes(i) ? 1 : 0,
      stored: [0, 2, 4].includes(i) ? 'expected' : 'observed-error',
    })));
  const replay = {
    format: 'acr-observed-replay/v2', kind: 'sqlite', fingerprint: report.fingerprint, base: report.base,
    acceptedIds: [source.hunks[0].id], code: edit(source, source.hunks[1]), test: edit(testFile, testFile.hunks[0]),
    verdict: 'protection-lost', detail: 'The weaker check missed this error.', trials,
  };
  return { report, state, replay };
}

// Exercise the same serialized function as the offline HTML, with only its
// element factory and button handlers supplied by this harness.
function panel({ report, state }) {
  let body, downloaded, jumped;
  function el(tag, cls, ...children) {
    return {
      tag, cls, children, append(...items) { this.children.push(...items); },
      replaceChildren(...items) { this.children = items; },
      setAttribute(name, value) { this[name] = value; },
    };
  }
  const walk = node => [node, ...node.children.flatMap(v => typeof v === 'object' ? walk(v) : [])];
  const text = node => node.children.map(v => typeof v === 'object' ? text(v) : v).join(' ');
  const find = (tag, key) => walk(body).find(item => item.tag === tag && (!key || item['aria-label'] === key || text(item) === key));
  const upload = {};
  const noop = () => {};
  const create = runInNewContext('(' + dashboardReplay.toString() + ')');
  const ui = create({
    report, state, validateReplay, upload, el, icon: name => el('svg', name), notify: noop,
    button: (label, click, cls) => ({ ...el('button', cls, label), click }),
    showDialog: (_, node) => { body = node; }, refresh: noop, close: noop, exportReview: noop,
    save: (name, data) => { downloaded = JSON.parse(data); },
    jumpToChange: (file, hunk) => { jumped = [file.path, hunk.id]; },
  });
  ui.action().click();
  return {
    ui, find, text: () => text(body), downloaded: () => downloaded, jumped: () => jumped,
    buttons: cls => walk(body).filter(node => node.tag === 'button' && node.cls === cls),
    load: data => upload.onchange({ target: { files: [{ text: async () => JSON.stringify(data) }] } }),
    pick(label, value) { const menu = find('select', label); menu.value = value; menu.onchange(); },
  };
}

test('preloaded evidence is validated before rendering and kept outside executable code', () => {
  const { report, state, replay } = fixture();
  const injected = '</script><img src=x onerror=alert(1)>';
  state.setNote('f1', injected);
  replay.detail = injected;
  const reviewJSON = state.exportJSON();
  const html = dashboardHtml(report, { replay, reviewJSON });
  const script = page => page.match(/<script>([^]*?)<\/script>/)[1];
  assert.equal(script(html), script(dashboardHtml(report)));
  assert.ok(!html.includes(injected));
  const snapshot = JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^]*?)<\/script>/)[1]);
  assert.equal(snapshot.reviewJSON, reviewJSON);
  assert.deepEqual(snapshot.replay, replay);
  assert.throws(() => dashboardHtml(report, { reviewJSON, replay: { ...replay, fingerprint: 'other' } }), /snapshot/);
  state.decide('f1', 'accepted');
  assert.throws(() => dashboardHtml(report, { reviewJSON: state.exportJSON(), replay }), /selection/);
});

test('setup only offers omitted hunks and builds inert JSON and SQLite instructions', () => {
  const data = fixture();
  data.report.files[0].path = 'file with spaces & shell syntax.mjs';
  const page = panel(data);
  assert.equal(page.find('pre'), undefined);
  assert.deepEqual(page.find('select', 'Source edit').children.map(o => o.value), ['', data.replay.code.id]);
  page.pick('Source edit', data.replay.code.id);
  page.pick('Test edit', data.replay.test.id);
  const json = page.find('pre').children[0];
  assert.match(json, /--code f1h2 --test f3h1 --out .* --trust-edits -- node output\.mjs "\{record\}" --check node check\.test\.mjs "\{record\}"/);
  assert.ok(!json.includes(data.report.files[0].path));
  assert.match(page.text(), /pending or rejected edits.*--allow/);
  page.find('button', 'Case template').click();
  assert.equal(page.downloaded().kind, 'json');
  page.pick('Case type', 'sqlite');
  assert.match(page.find('pre').children[0], /--trust-edits -- node check\.test\.mjs "\{db\}"/);
  page.find('button', 'Case template').click();
  assert.equal(page.downloaded().kind, 'sqlite');
  assert.equal(page.downloaded().expectedValue, '12');
});

test('loading a replay shows repeated outcomes and links to both omitted edits without changing decisions', async () => {
  const data = fixture(), page = panel(data), saved = data.state.exportJSON();
  await page.load({ ...data.replay, base: 'other' });
  assert.equal(page.find('table'), undefined);
  await page.load(data.replay);
  assert.match(page.text(), /Protection lost.*SQLite.*16 runs/);
  assert.match(page.text(), /Pass ×2 Expected value/);
  assert.match(page.text(), /Caught ×2 Observed error/);
  assert.match(page.text(), /Missed ×2 Observed error/);
  const links = page.buttons('replayJump');
  for (const [i, item] of [data.replay.code, data.replay.test].entries()) {
    links[i].click();
    assert.deepEqual(page.jumped(), [item.path, item.id]);
  }
  assert.equal(data.state.exportJSON(), saved);
  data.state.setNote('f1', 'Check this again');
  page.ui.sync();
  assert.match(page.ui.action()['aria-label'], /Protection lost/);
  data.state.decide(data.replay.code.id, 'rejected');
  page.ui.sync();
  page.ui.open();
  assert.equal(page.find('table'), undefined);
});

test('inconclusive repeats show disagreement and missing trials explicitly', () => {
  const data = fixture();
  const [first] = data.replay.trials;
  data.report.replay = { ...data.replay, verdict: 'inconclusive', detail: 'Unstable run.',
    trials: [first, { ...first, exitCode: null, stored: 'other' }] };
  const page = panel(data);
  assert.match(page.text(), /Inconclusive.*Pass ×1.*Unresolved ×1.*No run/);
  assert.doesNotMatch(page.text(), /×2/);
});
