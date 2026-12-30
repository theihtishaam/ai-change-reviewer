import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { dashboardHtml } from '../lib/dashboard.mjs';
import { dashboardDemo } from '../lib/dashboard-demo.mjs';
import { displayRows } from '../lib/dashboard-lines.mjs';
import { attachDashboardDiff, dashboardBudget } from '../lib/dashboard-diff.mjs';

function sides(rows) {
  return ['left', 'right'].map((key, i) => {
    const lines = rows.map(row => row[key]).filter(Boolean);
    lines.forEach((line, index) => assert.equal(i ? line.newNo : line.oldNo, index + 1));
    return lines.map(line => line.text);
  });
}

test('full file and selected results restore gaps in both versions and handle structural changes', () => {
  const { files } = dashboardDemo();
  for (const f of files) {
    const all = Object.fromEntries(f.hunks.map(h => [h.id, 'accepted']));
    assert.deepEqual(sides(displayRows(f, 'full')), [f.before, f.after]);
    assert.deepEqual(sides(displayRows(f, 'result', all)), [f.before, f.after]);
    assert.deepEqual(sides(displayRows(f, 'result')), [f.before, f.before]);
    assert.deepEqual(displayRows(f, 'unified').filter(r => r.line).map(r => r.line),
      f.hunks.flatMap(h => h.rows));
  }
});

test('rejecting an earlier multi-line insertion leaves correct result text and line numbers', () => {
  const a = Array.from({ length: 26 }, (_, i) => 'A' + i + '\n');
  const b = [...a];
  b[21] = 'replacement\n';
  b.splice(3, 0, 'inserted\n', 'second\n');
  const file = { path: 'rows.txt', kind: 'modified' };
  const version = lines => ({ mode: '100644', size: lines.join('').length });
  attachDashboardDiff(file, 1, version(a), version(b), a, b, { added: [3, 4, 23], removed: [21] },
    dashboardBudget(), null, false, /(?!)/);
  const [first, second] = file.hunks;
  const result = displayRows(file, 'result', { [first.id]: 'rejected', [second.id]: 'accepted' });
  const expected = [...file.before];
  expected[21] = 'replacement';
  assert.deepEqual(sides(result), [file.before, expected]);
  assert.deepEqual(sides(displayRows(file, 'full')), [file.before, file.after]);
});

test('standalone dashboard treats filenames, code and diagnostics as data under a fixed script policy', () => {
  const report = dashboardDemo();
  const unsafe = '</script><img src=x onerror="alert(1)">\u2028<!--';
  report.files[0].path = unsafe;
  report.files[0].hunks[0].rows[0].text = unsafe;
  report.findings[0].detail = unsafe;
  const html = dashboardHtml(report);
  assert.equal(html.includes(unsafe), false);
  assert.equal(html.includes('unsafe-inline'), false);
  assert.equal((html.match(/<script/g) ?? []).length, 2);
  const [, data, script] = html.match(/<script id="snapshot" type="application\/json">([^]*?)<\/script>\s*<script>([^]*?)<\/script>/);
  assert.deepEqual(JSON.parse(data), report);
  assert.doesNotThrow(() => new Script(script));
  for (const source of [script, html.match(/<style>([^]*?)<\/style>/)[1]]) {
    const hash = createHash('sha256').update(source).digest('base64');
    assert.ok(html.includes("'sha256-" + hash + "'"));
  }
  assert.ok(html.includes("default-src 'none'"));
  assert.doesNotMatch(script, /\.innerHTML\b|\.insertAdjacentHTML\b|document\.write\b|\beval\(|\bfetch\(/);
});
