import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { reviewState } from '../lib/dashboard-state.mjs';
import { studioExample } from '../lib/studio-example.mjs';
import { startStudio } from '../lib/studio.mjs';

async function inExample(run) {
  const example = studioExample();
  try {
    const server = await startStudio(example.options);
    try {
      const { origin, hash } = new URL(server.url);
      const post = async (route, body = {}, expected = 200) => {
        const response = await fetch(origin + route, {
          method: 'POST',
          headers: { origin, authorization: 'Bearer ' + hash.slice(1), 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(120000),
        });
        const data = await response.json();
        assert.equal(response.status, expected, route + ' ' + (data.error || response.status));
        return data;
      };
      await run(post, example.options.root);
    } finally { await server.close(); }
  } finally { example.cleanup(); }
}

test('Studio omits a labelled group in a trial copy without changing user decisions, ignores or source', () =>
  inExample(async (post, root) => {
    const { report, meta } = await post('/open');
    const { fingerprint } = report;
    const files = ['checkout.mjs', 'receipt.mjs', 'notes.md', 'checkout.test.mjs'];
    const readFiles = () => files.map(path => readFileSync(join(root, path)));
    const before = readFiles();
    const state = reviewState(report);
    // Deliberately disagree with the temporary selection so leaking it to the saved review is visible.
    for (const f of report.files) state.decide(f.id, f.path === 'receipt.mjs' ? 'accepted' : 'rejected');
    state.setNote(report.files[0].id, 'Keep the original review.');
    const text = state.exportJSON();
    const draft = await post('/save', { id: meta.id, fingerprint, text, version: meta.version });
    await post('/ignore', { path: 'receipt.mjs', fingerprint, ignored: true });
    const result = await post('/without', { agent: 'Example B', fingerprint });
    assert.deepEqual(result.omission, { agent: 'Example B', paths: ['notes.md', 'receipt.mjs'] });
    assert.equal(result.commandDigest, meta.test.commandDigest);
    assert.equal(result.fingerprint, fingerprint);
    assert.equal(result.status, 'passed');
    assert.equal(result.stale, false);
    assert.deepEqual(result.runs.map(r => [r.mode, r.status, r.counts.total, r.counts.passed]), [
      ['base', 'failed', 3, 2],
      ['current', 'failed', 3, 2],
      ['accepted', 'passed', 3, 3],
    ]);
    assert.ok(result.changes.some(x => x.name === 'Receipts show cents as dollars' &&
      x.base === 'passed' && x.current === 'failed' && x.accepted === 'passed'));
    const after = await post('/open');
    assert.equal(after.report.fingerprint, fingerprint);
    assert.equal(after.report.reviewJSON, text);
    assert.equal(after.meta.version, draft.version);
    assert.equal(after.meta.files.find(f => f.path === 'receipt.mjs').ignored, true);
    assert.deepEqual(after.meta.results[0].omission, result.omission);
    assert.deepEqual(readFiles(), before);
  }));

test('Studio rejects unknown groups, injected runner options, stale versions and removal of test files', () =>
  inExample(async (post, root) => {
    const { report } = await post('/open');
    const request = { agent: 'Example B', fingerprint: report.fingerprint };
    for (const change of [{ agent: 'Unknown' }, { agent: '' }, { argv: [process.execPath, '--version'] },
      { mode: 'base' }, { paths: ['checkout.test.mjs'] }, { decisions: '{}' }]) {
      await post('/without', { ...request, ...change }, 409);
    }
    appendFileSync(join(root, 'checkout.test.mjs'), '// Additional review context.\n');
    await post('/without', request, 409);
    const { fingerprint } = (await post('/open')).report;
    await post('/label', { path: 'checkout.test.mjs', agent: 'Example B', fingerprint });
    const rejection = await post('/without', { agent: 'Example B', fingerprint }, 409);
    assert.match(rejection.error, /test or configuration file/i);
    assert.equal((await post('/open')).meta.results.length, 0);
  }));
