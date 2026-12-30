import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startLoopback } from '../lib/agent-http.mjs';

const legacy = '2025-11-25';
const modern = '2026-07-28';
const namespace = 'io.modelcontextprotocol/';
const rpc = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });
const meta = { [namespace + 'protocolVersion']: modern, [namespace + 'clientCapabilities']: {} };
const freshToken = () => randomBytes(32).toString('base64url');

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-http-'));
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => server.close()));
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'local checkout');
  mkdirSync(root);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'no-config'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  const source = join(root, 'cart.mjs');
  writeFileSync(source, "export const item = 'original';\n");
  git('add', 'cart.mjs');
  git('commit', '-qm', 'original');
  writeFileSync(source, "export const item = 'source-sentinel';\n");
  const token = freshToken();
  async function start(options = {}) {
    const server = await startLoopback({ root, version: '1.0.0-test', token, ...options });
    servers.push(server);
    const url = new URL(server.url);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.ok(Number(url.port) > 0);
    assert.equal(url.pathname, '/mcp');
    assert.equal(url.search + url.username + url.password, '');

    // Set Host explicitly when testing rejection. The socket always connects
    // to the numeric loopback address and does not use a proxy or DNS.
    async function send(value, extra = {}, method = 'POST', path = '/mcp') {
      const body = typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value);
      const headers = {
        authorization: 'Bearer ' + token, accept: 'application/json, text/event-stream',
        'content-type': 'application/json; charset=utf-8', ...extra,
      };
      for (const key of Object.keys(headers)) if (headers[key] === undefined) delete headers[key];
      const reply = await new Promise((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port: url.port, agent: false, method, path, headers }, res => {
          let text = '';
          res.setEncoding('utf8').on('data', chunk => { text += chunk; });
          res.on('error', reject);
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        });
        req.on('error', reject);
        req.setTimeout(30_000, () => req.destroy(new Error('Loopback request timed out.')));
        req.end(body);
      });
      assert.ok(!JSON.stringify(reply).includes(token), 'the bearer token must stay private');
      assert.equal(reply.headers['cache-control'], 'no-store');
      assert.equal(reply.headers['access-control-allow-origin'], undefined);
      if (reply.status >= 400) assert.doesNotMatch(reply.text, /source-sentinel|acr-http-|local checkout/);
      return reply;
    }
    return { send, origin: url.origin };
  }
  return { start, dir, root, git, source, env };
}

function json(reply, status = 200) {
  assert.equal(reply.status, status);
  assert.match(reply.headers['content-type'], /^application\/json\b/);
  const message = JSON.parse(reply.text);
  assert.equal(message.jsonrpc, '2.0');
  return message;
}

function data(reply) {
  const { result } = json(reply);
  assert.ok(!result.isError);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return result.structuredContent;
}

test('loopback requires a bounded base64url token and never accepts a report destination', async t => {
  const { start, dir, root, env } = fixture(t);
  for (const token of [undefined, '', 'short', freshToken().slice(0, 42), freshToken() + '=']) {
    await assert.rejects(start({ token }), /token|base64url/i);
  }
  await assert.rejects(start({ reports: dir }), /reports/);
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  for (const [token, args, expected] of [
    ['short', [], /token/i], [freshToken(), ['--reports', dir], /reports/], [freshToken(), ['--stdio'], /stdio/i],
  ]) {
    const child = spawnSync(process.execPath, [cli, 'mcp', '--http', '--root', root, ...args],
      { cwd: dir, env: { ...env, ACR_MCP_TOKEN: token }, encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    assert.ifError(child.error);
    assert.equal(child.status, 2);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, expected);
    assert.ok(!child.stderr.includes(token));
  }
});

test('local HTTP checks the host, origin, bearer, endpoint and JSON framing before dispatch', async t => {
  const { send } = await fixture(t).start();
  const ping = rpc(1, 'ping');
  for (const authorization of [undefined, 'Bearer ' + freshToken(), 'Basic ' + freshToken()]) {
    const denied = await send(ping, { authorization });
    assert.equal(denied.status, 401);
    assert.match(denied.headers['www-authenticate'], /^Bearer\b/);
  }
  for (const headers of [{ host: 'other.invalid' }, { origin: 'https://other.invalid' }, { origin: 'null' },
    { 'sec-fetch-site': 'cross-site' }]) assert.equal((await send(ping, headers)).status, 403);
  assert.equal((await send(undefined, {}, 'GET')).status, 405);
  assert.equal((await send(ping, {}, 'POST', '/other')).status, 404);
  assert.equal((await send(ping, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send(ping, { 'content-encoding': 'gzip' })).status, 415);
  assert.equal((await send(Buffer.alloc(1024 * 1024 + 1))).status, 413);
  for (const malformed of ['{', Buffer.from([34, 255, 34])]) {
    assert.equal(json(await send(malformed), 400).error.code, -32700);
  }
  assert.equal(json(await send([]), 400).error.code, -32600);
});

test('legacy HTTP binds review and proposal calls to an initialized, revocable session', async t => {
  const { start, root, git, source } = fixture(t);
  const { send, origin } = await start();
  const hello = rpc(1, 'initialize', { protocolVersion: legacy, clientInfo: { name: 'Example Client', version: '1' }, capabilities: {} });
  const handshake = await send(hello, { origin });
  assert.equal(json(handshake).result.protocolVersion, legacy);
  const sid = handshake.headers['mcp-session-id'];
  assert.ok(sid);
  const headers = { 'Mcp-Session-Id': sid, 'MCP-Protocol-Version': legacy };
  const list = rpc(2, 'tools/list');
  assert.equal((await send(list)).status, 400);
  assert.equal((await send(list, { ...headers, 'Mcp-Session-Id': freshToken() })).status, 404);
  assert.equal((await send(list, { ...headers, authorization: undefined })).status, 401);
  assert.equal((await send(list, { ...headers, 'MCP-Protocol-Version': '2025-06-18' })).status, 400);
  const ready = await send({ jsonrpc: '2.0', method: 'notifications/initialized' }, headers);
  assert.equal(ready.status, 202);
  assert.equal(ready.text, '');
  assert.deepEqual(json(await send(list, headers)).result.tools.map(tool => tool.name), ['acr_review', 'acr_propose']);
  const call = (id, name, args) => send(rpc(id, 'tools/call', { name, arguments: args }), headers);
  const brief = data(await call(3, 'acr_review', {}));
  assert.equal(brief.includeDiff, false);
  assert.doesNotMatch(JSON.stringify(brief), /source-sentinel|"rows"/);
  assert.equal(json(await call(4, 'acr_review', { includeDiff: true })).result.isError, true);
  const proposal = { ...brief.replyTemplate, items: [
    { id: brief.files[0].targetIds[0], decision: 'accept', note: 'Confirm the value before merging.' },
  ] };
  assert.deepEqual(data(await call(5, 'acr_propose', proposal)), proposal);
  assert.equal(json(await call(6, 'acr_dashboard', { fingerprint: brief.fingerprint })).error.code, -32602);
  assert.deepEqual(readdirSync(root).sort(), ['.git', 'cart.mjs']);
  assert.match(readFileSync(source, 'utf8'), /source-sentinel/);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  assert.equal((await send(undefined, headers, 'DELETE')).status, 204);
  assert.equal((await send(list, headers)).status, 404);
});

test('modern HTTP validates mirrored headers, accepts stateless calls and shares source only by request', async t => {
  const { send } = await fixture(t).start({ includeDiff: true });
  const headers = { 'MCP-Protocol-Version': modern, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'acr_review' };
  const inline = rpc('inline', 'tools/call', { _meta: meta, name: 'acr_review', arguments: {} });
  for (const override of [
    { 'Mcp-Name': 'acr_propose' }, { 'Mcp-Method': 'tools/list' }, { 'MCP-Protocol-Version': legacy },
    { 'Mcp-Name': undefined }, { 'Mcp-Method': undefined }, { 'MCP-Protocol-Version': undefined },
  ]) {
    const error = json(await send(inline, { ...headers, ...override }), 400);
    assert.equal(error.id, inline.id);
    assert.equal(error.error.code, -32020);
  }
  const missing = rpc(1, 'tools/list', { _meta: { [namespace + 'protocolVersion']: modern } });
  const method = value => ({ 'MCP-Protocol-Version': modern, 'Mcp-Method': value });
  assert.equal(json(await send(missing, method(missing.method)), 400).error.code, -32602);
  const unknown = rpc(2, 'other/method', { _meta: meta });
  assert.equal(json(await send(unknown, method(unknown.method)), 404).error.code, -32601);
  const unsupported = rpc('future', 'server/discover', { _meta: { ...meta, [namespace + 'protocolVersion']: '2099-01-01' } });
  const headersForFuture = { ...method(unsupported.method), 'MCP-Protocol-Version': '2099-01-01' };
  assert.equal(json(await send(unsupported, headersForFuture), 400).error.code, -32022);
  const result = await send(inline, headers);
  assert.equal(result.headers['mcp-session-id'], undefined);
  assert.equal(json(result).result.resultType, 'complete');
  assert.doesNotMatch(JSON.stringify(data(result)), /source-sentinel|"rows"/);
  const discover = rpc(3, 'server/discover', { _meta: meta });
  const found = await send(discover, method(discover.method));
  assert.ok(json(found).result.supportedVersions.includes(modern));
  assert.equal(found.headers['mcp-session-id'], undefined);
  const encoded = '=?base64?' + Buffer.from('acr_review').toString('base64') + '?=';
  const diff = rpc(4, 'tools/call', { ...inline.params, arguments: { includeDiff: true } });
  const review = data(await send(diff, { ...headers, 'Mcp-Name': encoded }));
  assert.equal(review.includeDiff, true);
  assert.ok(review.files[0].hunks[0].rows.some(row => row.text.includes('source-sentinel')));
});
