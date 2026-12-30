import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { runLive, startLive } from '../lib/live-cli.mjs';

async function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(home, 'acr-live-'));
  let server;
  t.after(async () => {
    if (server) await server.close();
    assert.equal(realpathSync.native(root), root);
    assert.equal(dirname(root), home);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_GLOBAL: join(root, 'no-config'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  const file = join(root, 'cart.mjs');
  writeFileSync(file, 'export const total = 33;\n');
  git('add', 'cart.mjs');
  git('commit', '-qm', 'original');
  writeFileSync(file, 'export const total = 36;\n');
  server = await startLive({ root, interval: 1000 });
  const url = new URL(server.url);
  const auth = { Authorization: 'Bearer ' + url.hash.slice(1) };
  function get(path, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      request(new URL(path, url), { method, headers }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
      }).on('error', reject).end();
    });
  }
  return { url, get, auth, file };
}

test('live confines the watch channel to authenticated same-origin reads', async t => {
  const { url, get, auth } = await fixture(t);
  assert.equal(url.hostname, '127.0.0.1');
  const shell = await get('/');
  assert.equal(shell.status, 200);
  assert.equal(shell.headers['cache-control'], 'no-store');
  assert.match(shell.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.ok(!shell.body.includes(url.hash.slice(1)));
  assert.doesNotMatch(shell.body, /cart\.mjs/);
  for (const endpoint of ['/status', '/snapshot']) {
    assert.equal((await get(endpoint)).status, 401);
    assert.equal((await get(endpoint, { Authorization: 'Bearer ' + 'x'.repeat(43) })).status, 401);
    assert.equal((await get(endpoint, { ...auth, Host: 'else.invalid' })).status, 403);
    assert.equal((await get(endpoint, { ...auth, Origin: 'null' })).status, 403);
    assert.equal((await get(endpoint, { ...auth, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await get(endpoint, auth, 'POST')).status, 405);
    assert.equal((await get(endpoint + '?token=invalid')).status, 404);
  }
  assert.equal((await get('/run', auth)).status, 404);
});

test('live binds snapshots to the current diff and rejects outdated requests', async t => {
  const { get, auth, file } = await fixture(t);
  const status = await get('/status', auth);
  assert.equal(status.status, 200);
  assert.doesNotMatch(status.body, /cart\.mjs/);
  const { id, files } = JSON.parse(status.body);
  assert.equal(files, 1);
  const snapshot = id => get('/snapshot', { ...auth, 'If-Match': '"' + id + '"' });
  assert.equal((await get('/snapshot', auth)).status, 412);
  assert.match((await snapshot(id)).body, /cart\.mjs/);
  writeFileSync(file, 'export const total = 39;\n');
  await wait(1050);
  assert.equal((await snapshot(id)).status, 412);
  const next = JSON.parse((await get('/status', auth)).body);
  assert.notEqual(next.id, id);
  assert.equal((await snapshot(next.id)).status, 200);
  assert.equal(readFileSync(file, 'utf8'), 'export const total = 39;\n');
});

test('live rejects arbitrary commands, host overrides and unbounded polls', async () => {
  await assert.rejects(runLive(['--interval', '0']), /interval/);
  await assert.rejects(runLive(['--host', '0.0.0.0']), /Unknown option/);
  await assert.rejects(runLive(['--run', 'test']), /Unknown option/);
});

test('live retains the active dashboard while a newer revision is available', {
  skip: !process.env.ACR_BROWSER_TESTS,
}, async t => {
  const { url, file } = await fixture(t);
  const { chromium } = createRequire(import.meta.url)(process.env.ACR_BROWSER_TESTS);
  const browser = await chromium.launch(process.env.ACR_BUNDLED_CHROMIUM==='1'?{}:
    {channel:'chrome',args:['--disable-crash-reporter','--disable-crashpad-for-testing']});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(url.href);
    const active = page.frameLocator('iframe:not([hidden])');
    await active.locator('#files .entry').first().waitFor();
    assert.equal(new URL(page.url()).hash, '');
    const first = await page.locator('#history').inputValue();
    const accept = active.getByRole('button', { name: 'Accept file', exact: true });
    await accept.click();
    assert.equal(await accept.getAttribute('aria-pressed'), 'true');
    writeFileSync(file, 'export const total = 39;\n');
    const open = page.getByRole('button', { name: 'Open new review' });
    await open.waitFor();
    assert.equal(await accept.getAttribute('aria-pressed'), 'true');
    await open.click();
    await page.locator('#history option').nth(1).waitFor({ state: 'attached' });
    assert.equal(await accept.getAttribute('aria-pressed'), 'false');
    await page.locator('#history').selectOption(first);
    assert.equal(await accept.getAttribute('aria-pressed'), 'true');
  } finally { await browser.close(); }
});
