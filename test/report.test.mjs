import assert from 'node:assert/strict';
import { test } from 'node:test';
import { html, markdown } from '../lib/report.mjs';

const sample = () => ({
  base: '7'.repeat(40), fingerprint: 'a'.repeat(64), verdict: 'blocked', demo: true,
  files: [
    { path: 'src/cart.ts', kind: 'modified', added: 25, removed: 3, binary: false, test: false },
    { path: 'test/cart.spec.ts', kind: 'added', added: 8, removed: 0, binary: false, test: true },
    { path: 'logo.png', kind: 'deleted', added: 0, removed: 0, binary: true, test: false },
    { path: 'release.md', previousPath: 'draft.md', kind: 'renamed', added: 0, removed: 0, binary: false, test: false },
  ],
  totals: { added: 33, removed: 3 },
  findings: [
    { severity: 'low', title: 'Check the release note', detail: 'Verify the revised filename.' },
    { severity: 'high', title: 'Review discount behavior', path: 'src/cart.ts', line: 123, detail: 'The old check was removed.' },
  ],
  checks: [
    { name: 'unit', status: 'passed', durationMs: 1250, exitCode: 0 },
    { name: 'lint', status: 'failed', durationMs: 8, exitCode: 1 },
    { name: 'smoke', status: 'stale', durationMs: 12, exitCode: 0 },
    { name: 'integration', status: 'missing' },
  ],
});

test('standalone reports preserve the snapshot, order findings and distinguish current results from previous passes', () => {
  const report = sample();
  const copy = structuredClone(report);
  for (const render of [html, markdown]) {
    const doc = render(report);
    assert.equal(doc, render(report));
    assert.deepEqual(report, copy);
    for (const name of ['AI Change Reviewer', 'Blocked', 'Checks failed', 'Sample report', '1.25 s', '8 ms', 'Exit 1',
      'Earlier state', 'No recorded result', 'Review discount behavior', 'The old check was removed.', 'Binary', 'Renamed', 'draft.md', 'src/cart.ts:123',
      report.fingerprint, report.base, ...report.files.map(f => f.path), ...report.checks.map(c => c.name)]) {
      assert.ok(doc.includes(name), name);
    }
    assert.ok(doc.indexOf('Review discount behavior') < doc.indexOf('Check the release note'));
    assert.doesNotMatch(doc, /undefined|NaN|Infinity/);
  }
  const page = html(report);
  assert.match(page, /2 \/ 4/);
  assert.match(page, /src\/cart\.ts:123/);
  assert.match(page, /1 current pass</);
  assert.match(page, /default-src 'none'/);
  assert.match(page, /@media\(max-width:/);
  assert.doesNotMatch(page, /<script|<link|<iframe|\s(?:src|href)=|url\(/i);
  assert.match(markdown(report), /2 of 4 current/);
});

test('a stale exit zero or a missing check does not claim a current pass', () => {
  const report = { ...sample(), verdict: 'review', demo: false, findings: [] };
  report.checks = [{ name: 'smoke', status: 'stale', exitCode: 0 }];
  for (const render of [html, markdown]) {
    assert.match(render(report), /Rerun stale checks/);
    assert.doesNotMatch(render(report), /Recorded checks passed|Sample report/);
  }
  assert.match(markdown(report), /0 of 1 current/);
  report.checks = [{ name: 'build', status: 'missing' }];
  assert.match(html(report), /Required checks are missing/);
  report.checks = [{ name: 'unit', status: 'passed', exitCode: 0, durationMs: 0 }];
  report.verdict = 'checked';
  assert.match(markdown(report), /Recorded checks passed/);
  assert.match(html(report), /0 ms/);
  assert.match(html(report), /Read the diff/);
});

test('a clean tree with no receipts never implies that tests ran', () => {
  const report = { ...sample(), demo: false, verdict: 'clean', base: 'empty', files: [], findings: [], checks: [],
    totals: { added: 0, removed: 0 } };
  for (const render of [html, markdown]) {
    assert.match(render(report), /No changes to review/);
    assert.match(render(report), /No recorded checks/);
    assert.doesNotMatch(render(report), /Recorded checks passed|Sample report|NaN|undefined/);
  }
});

test('filenames and diagnostics cannot introduce active HTML, Markdown links or deceptive new lines', () => {
  const attack = 'مراجعة♡</style><img src=x onerror="x"><script>alert(1)</script>&amP; ' +
    '![png](https://example.invalid) [data](file:///x) www.example.invalid @everyone | `x`\n## Forged\u202E';
  const report = sample();
  report.files[0].path = attack;
  report.findings[0] = { severity: 'medium', title: attack, detail: attack, path: attack };
  report.checks[0].name = attack;
  const page = html(report), text = markdown(report);
  assert.match(page, /&lt;script&gt;/);
  assert.match(page, /&amp;amP;/);
  assert.doesNotMatch(page, /<img|<script|<\/style><img/i);
  assert.doesNotMatch(text, /<img|<script|\]\(|@everyone|www\.example|https:|file:|`x`/i);
  assert.match(text, /&#124;/);
  for (const doc of [page, text]) {
    assert.match(doc, /مراجعة♡/);
    assert.doesNotMatch(doc, /\n## Forged|\u202E/);
  }
});
