import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { trialRepo } from './helpers/trial-repo.mjs';
import { startStudio } from '../lib/studio.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';

function fixture(t) {
  const repo = trialRepo(t);
  repo.put('app.cjs', 'module.exports = 3;\n');
  repo.put('app.test.cjs', [
    "const test = require('node:test');",
    "const assert = require('node:assert/strict');",
    "test('order amount', () => assert.equal(require('./app.cjs'), 3));",
    '',
  ].join('\n'));
  repo.commit('base');
  repo.put('app.cjs', 'module.exports = 9;\n');
  const options = { root: repo.root, storage: repo.path('studio-data') };
  return { ...repo, options };
}

async function connect(options) {
  const server = await startStudio(options);
  const { origin, hash, host } = new URL(server.url);
  const token = hash.slice(1);
  const send = (path, input = {}, headers = {}, method = 'POST') => new Promise((resolve, reject) => {
    const body = method === 'POST' ? JSON.stringify(input) : '';
    const defaults = method === 'POST' ? { authorization: 'Bearer ' + token, 'content-type': 'application/json',
      origin, 'content-length': Buffer.byteLength(body), 'sec-fetch-site': 'same-origin' } : {};
    const req = request(origin + path, { method, headers: { host, ...defaults, ...headers }, agent: false }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', piece => { text += piece; });
      res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
      res.on('error', reject);
    });
    req.setTimeout(90000, () => req.destroy(Error('Timeout in local Studio fixture')));
    req.on('error', reject);
    req.end(body);
  });
  async function post(path, body = {}, expected = 200) {
    const result = await send(path, body);
    assert.equal(result.status, expected, path + ' ' + result.text.slice(0, 220));
    return JSON.parse(result.text);
  }
  return { ...server, send, post, token };
}

test('Studio protects private source and requires loopback host, same-origin JSON and an active session', async t => {
  const { options } = fixture(t);
  const client = await connect(options);
  try {
    const { send, post, token } = client;
    const page = await send('/', {}, {}, 'GET');
    assert.equal(page.status, 200);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    assert.ok(page.text.includes("connect-src 'self'"));
    assert.ok(!page.text.includes(token));
    assert.doesNotMatch(page.text, /module\.exports = 9/);
    for (const [headers, expected] of [
      [{ authorization: '' }, 401],
      [{ authorization: 'Bearer ' + 'A'.repeat(token.length) }, 401],
      [{ host: 'other.invalid' }, 403],
      [{ origin: 'https://other.invalid' }, 403],
      [{ origin: 'null' }, 403],
      [{ 'sec-fetch-site': 'cross-site' }, 403],
      [{ 'content-type': 'text/plain' }, 403],
    ]) {
      const result = await send('/open', {}, headers);
      assert.equal(result.status, expected);
      assert.doesNotMatch(result.text, /module\.exports = 9/);
    }
    assert.equal((await send('/open', {}, {}, 'GET')).status, 403);
    await post('/run-command', { command: 'not-a-command' }, 404);
    await post('/open', { id: '../invalid' }, 409);
    const { report, meta } = await post('/open');
    assert.equal(meta.test, null);
    assert.equal(meta.enableRestore, false);
    assert.ok(report.files[0].after.includes('module.exports = 9;'));
    const fingerprint = report.fingerprint;
    await post('/test', { mode: 'current', fingerprint }, 409);
    await post('/isolate', { job:'a'.repeat(36), fingerprint }, 409);
    await post('/carry', { id:meta.id, fingerprint }, 409);
    await post('/preview', { id: 'base', path: 'app.cjs', fingerprint }, 409);
  } finally { await client.close(); }
  await assert.rejects(startStudio({ ...options, argv: [process.execPath] }), /trust-edits/);
});

test('Studio saves a review across restarts, rejects conflicting tabs and keeps historical agent labels', async t => {
  const { options, put } = fixture(t);
  const config = { ...options, agent: 'Later session' };
  let client = await connect(config);
  try {
    const { report, meta } = await client.post('/open');
    const { fingerprint } = report;
    const request = { fingerprint, path: 'app.cjs' };
    assert.equal(meta.labels[0].agent, null);
    const label = await client.post('/label', { ...request, agent: 'Earlier session' });
    assert.equal(label[0].source, 'manual');
    const files = await client.post('/ignore', { ...request, ignored: true });
    assert.equal(files[0].ignored, true);
    const state = reviewState(report);
    state.decide(report.files[0].id, 'accepted');
    state.setNote(report.files[0].id, 'Preserve this choice');
    const text = state.exportJSON();
    const draft = { fingerprint, version: meta.version, id: meta.id, text };
    const { version } = await client.post('/save', draft);
    state.decide(report.files[0].id, 'rejected');
    await client.post('/save', { ...draft, text: state.exportJSON() }, 409);
    const oldToken = client.token;
    await client.close();
    client = await connect(config);
    assert.equal((await client.send('/open', {}, { authorization: 'Bearer ' + oldToken })).status, 401);
    const fresh = await client.post('/open');
    assert.equal(fresh.report.reviewJSON, text);
    assert.equal(fresh.meta.version, version);
    assert.equal(fresh.meta.files[0].ignored, true);
    assert.equal(fresh.meta.labels[0].agent, 'Earlier session');
    put('app.cjs', 'module.exports = 42;\n');
    assert.notEqual((await client.post('/status')).stamp, fresh.meta.stamp);
    const newest = await client.post('/open');
    assert.equal(newest.meta.labels[0].agent, 'Later session');
    assert.equal(newest.meta.files[0].ignored, false);
    assert.equal(newest.report.reviewJSON, undefined);
    const preview = { id: meta.id, fingerprint: newest.report.fingerprint };
    const carried = await client.post('/carry', preview);
    assert.equal(carried.summary.files, 0);
    assert.equal(carried.reset[0].path, 'app.cjs');
    assert.equal((await client.post('/open')).report.reviewJSON, undefined);
    await client.post('/carry', { ...preview, fingerprint }, 409);
    await client.post('/carry', { ...preview, text }, 409);
    await client.post('/ignore', { ...request, ignored: false }, 409);
    await client.post('/label', { ...request, agent: 'Incorrect attribution' }, 409);
    const history = await client.post('/history');
    assert.ok(history.some(x => x.id === meta.id));
    const earlier = await client.post('/open', { id: meta.id });
    assert.equal(earlier.meta.historical, true);
    assert.equal(earlier.report.reviewJSON, text);
    assert.equal(earlier.meta.labels[0].agent, 'Earlier session');
    const activity = await client.post('/activity', { scope: 'local', agent: 'Earlier session', format: 'csv' });
    assert.match(activity.content, /Earlier session/);
    assert.doesNotMatch(activity.content, /Later session|Preserve this choice|module\.exports/);
    const current = newest.report.fingerprint;
    await client.post('/clear', { fingerprint: current }, 409);
    await client.post('/clear', { fingerprint: current, confirm: 'CLEAR' });
    await client.post('/open', { id: meta.id }, 409);
    assert.equal((await client.post('/history')).length, 1);
  } finally { await client.close(); }
});

test('Studio test results bind the fixed command, checkout and accepted decisions, and survive reload', async t => {
  const { options, put, git } = fixture(t);
  const client = await connect({ ...options, trustEdits: true, argv: [process.execPath, '--test', '--test-reporter=tap'] });
  try {
    const { post } = client;
    const { report, meta } = await post('/open');
    const state = reviewState(report);
    state.decide(report.files[0].id, 'accepted');
    const request = { mode: 'compare', fingerprint: report.fingerprint, decisions: state.exportJSON() };
    const job = 'b'.repeat(36);
    const search = { job, fingerprint: report.fingerprint };
    await post('/isolate', { ...search, argv: [process.execPath, '--version'] }, 409);
    await post('/isolate', { ...search, maxRuns: 100 }, 409);
    assert.deepEqual(await post('/stop', {job}), {running:false});
    await post('/test', { ...request, argv: [process.execPath, '--version'] }, 409);
    const result = await post('/test', request);
    assert.equal(result.commandDigest, meta.test.commandDigest);
    assert.match(result.binding, /^[a-f0-9]{64}$/);
    assert.deepEqual(result.runs.map(x => x.status), ['passed', 'failed', 'failed']);
    assert.equal(result.runs[2].tests[0].name, 'order amount');
    assert.equal((await post('/open')).meta.results[0].selectionDigest, result.selectionDigest);
    put('app.cjs', 'module.exports = 8;\n');
    await post('/test', request, 409);
    assert.notEqual((await post('/open')).report.fingerprint, result.fingerprint);
    assert.equal(git('diff', '--cached', '--name-only'), '');
  } finally { await client.close(); }
});

test('Studio requires preview and explicit confirmation, supports undo and preserves the Git index', async t => {
  const { options, read, path, git } = fixture(t);
  const client = await connect({ ...options, enableRestore: true });
  try {
    const { post } = client;
    const { report } = await post('/open');
    const first = { fingerprint: report.fingerprint, path: 'app.cjs', id: 'base' };
    const preview = await post('/preview', first);
    assert.equal(preview.after, 'module.exports = 3;\n');
    await post('/restore', { ...first, token: preview.token }, 409);
    const confirmed = { ...first, token: preview.token, confirm: first.path };
    const restored = await post('/restore', confirmed);
    assert.equal(read(path('repository/app.cjs')), preview.after);
    const backup = (await post('/open')).meta.lastRestore;
    assert.equal(backup.backupId, restored.backupId);
    const undo = { fingerprint: backup.fingerprint, path: backup.path, id: backup.backupId };
    const earlier = await post('/preview', undo);
    await post('/restore', { ...undo, token: earlier.token, confirm: undo.path });
    assert.equal(read(path('repository/app.cjs')), preview.before);
    await post('/restore', confirmed, 409);
    assert.equal(git('diff', '--cached', '--name-only'), '');
  } finally { await client.close(); }
});

test('Studio cancels a scoped search between trials without recording a test pass', async t => {
  const { options, git } = fixture(t);
  const client = await connect({ ...options, trustEdits:true, argv:[process.execPath,'--test','--test-reporter=tap'] });
  try {
    const { post } = client;
    const { report } = await post('/open');
    const job='c'.repeat(36);
    const result=post('/isolate',{job,fingerprint:report.fingerprint});
    let progress;
    for(let i=0;i<100;i++){
      progress=await post('/progress',{job});
      if(progress.running) break;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.equal(progress.running,true);
    assert.deepEqual(await post('/stop',{job:'a'.repeat(36)}),{running:false});
    assert.equal((await post('/stop',{job})).stopping,true);
    assert.equal((await result).status,'cancelled');
    const after=await post('/open');
    assert.equal(after.meta.results.length,0);
    assert.equal(after.report.reviewJSON,undefined);
    assert.equal(after.report.fingerprint,report.fingerprint);
    assert.equal(git('diff','--cached','--name-only'),'');
  } finally {await client.close();}
});
