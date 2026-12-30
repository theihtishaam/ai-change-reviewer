import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const modern = '2026-07-28';
const namespace = 'io.modelcontextprotocol/';
const meta = {
  [namespace + 'protocolVersion']: modern,
  [namespace + 'clientCapabilities']: {},
  [namespace + 'clientInfo']: { name: '@team/new-agent', version: '1' },
};

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-mcp-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'project with spaces'), reports = join(dir, 'private reports');
  mkdirSync(root);
  mkdirSync(reports);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'no-config'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  const write = (name, content) => writeFileSync(join(root, name), content);
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  write('cart.mjs', "export const code = 'before-sentinel';\n");
  git('add', 'cart.mjs');
  git('commit', '-qm', 'base');
  write('cart.mjs', "export const code = 'after-sentinel';\n");
  write('receipt.txt', 'second-file-sentinel\n');
  mkdirSync(join(root, '.shadow-brain'));
  write('.shadow-brain/private.json', '"session-sentinel"');
  return { dir, root, reports, env, git, write };
}

// Keep a real server alive across edits. The working directory is deliberately
// different from the selected checkout. A notification must produce no reply.
async function connect({ dir, env, root }, flags, exercise) {
  const child = spawn(process.execPath, [cli, 'mcp', '--stdio', '--root', root, ...flags],
    { cwd: dir, env, windowsHide: true, timeout: 120_000 });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let stderr = '', counter = 0;
  child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
  child.stdin.on('error', error => { stderr += error.message; });
  async function send(line, id) {
    child.stdin.write(line + '\n');
    if (id === undefined) return;
    const reply = await lines.next();
    assert.equal(reply.done, false, stderr);
    const message = JSON.parse(reply.value);
    assert.equal(message.jsonrpc, '2.0');
    assert.equal(message.id, id);
    return message;
  }
  const rpc = (method, params = {}, id = ++counter) => send(JSON.stringify({ jsonrpc: '2.0', id, method, params }), id);
  const call = (name, args, _meta) => rpc('tools/call', { name, arguments: args, _meta });
  try {
    await exercise({ rpc, send, call });
  } finally {
    child.stdin.end();
    const [status] = await closed;
    assert.equal(status, 0, stderr);
  }
}

function data(reply) {
  assert.equal(reply.error, undefined, reply.error?.message);
  const { structuredContent, content, isError } = reply.result;
  assert.ok(!isError, content[0].text);
  assert.deepEqual(JSON.parse(content[0].text), structuredContent);
  return structuredContent;
}

function metadata(brief) {
  assert.equal(brief.format, 'acr-agent-brief/v1');
  assert.equal(brief.includeDiff, false);
  assert.match(brief.fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(brief.files.map(file => file.path), ['cart.mjs', 'receipt.txt']);
  assert.doesNotMatch(JSON.stringify(brief), /sentinel|\.shadow-brain|"rows"/);
}

function toolError(reply, expected = /./) {
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.structuredContent, undefined);
  assert.match(reply.result.content[0].text, expected);
  assert.doesNotMatch(JSON.stringify(reply), /sentinel|acr-mcp-|project with spaces|private reports|\.shadow-brain|[a-f0-9]{64}/i);
}

test('all four initialized protocols expose metadata and refuse source on a default server', async t => {
  const project = fixture(t);
  const names = ['Claude Code', 'Cursor', 'Gemini CLI', 'Future Assistant'];
  for (const [i, protocolVersion] of legacy.entries()) {
    await connect(project, [], async ({ rpc, send, call }) => {
      const init = await rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: names[i], version: '1' } });
      assert.equal(init.result.protocolVersion, protocolVersion);
      assert.equal(init.result.serverInfo.name, 'ai-change-reviewer');
      assert.equal((await rpc('tools/list')).error.code, -32002);
      await send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
      const { tools } = (await rpc('tools/list')).result;
      assert.deepEqual(tools.map(tool => tool.name), ['acr_review', 'acr_propose']);
      assert.equal(tools[0].inputSchema.properties.includeDiff, undefined);
      metadata(data(await call('acr_review', {})));
      if (!i) {
        toolError(await call('acr_review', { includeDiff: true }));
        toolError(await call('acr_review', { includeDiff: false }));
        assert.equal((await call('acr_dashboard', {})).error.code, -32602);
      }
    });
  }
});

test('per-request review, proposal and private notes-only dashboard share one verified snapshot', async t => {
  const project = fixture(t);
  const { reports, write, git } = project;
  const checkout = () => ({
    status: git('status', '--porcelain'), index: git('ls-files', '--stage'),
    source: readFileSync(join(project.root, 'cart.mjs'), 'utf8'),
    receipt: readFileSync(join(project.root, 'receipt.txt'), 'utf8'),
  });
  const before = checkout();
  await connect(project, ['--include-diff', '--reports', reports], async ({ rpc, call }) => {
    // An inline request may arrive before discovery. Neither operation initializes a session.
    const first = await call('acr_review', {}, meta);
    assert.equal(first.result.resultType, 'complete');
    assert.equal(first.result._meta[namespace + 'serverInfo'].name, 'ai-change-reviewer');
    const brief = data(first);
    metadata(brief);
    const { fingerprint } = brief;
    const discover = await rpc('server/discover', { _meta: meta }, 'discover');
    assert.deepEqual(discover.result.supportedVersions, [modern, ...legacy]);
    assert.equal((await rpc('tools/list')).error.code, -32002);
    const list = await rpc('tools/list', { _meta: meta });
    for (const { result } of [discover, list]) {
      assert.equal(result.resultType, 'complete');
      assert.ok(Number.isSafeInteger(result.ttlMs) && result.ttlMs >= 0);
      assert.equal(result.cacheScope, 'private');
    }
    const tools = list.result.tools;
    assert.equal(tools.find(tool => tool.name === 'acr_dashboard').annotations.readOnlyHint, false);
    assert.equal(tools.find(tool => tool.name === 'acr_review').inputSchema.properties.includeDiff.type, 'boolean');
    toolError(await call('acr_review', { includeDiff: null }, meta));
    const start = data(await call('acr_review', { limit: 1 }, meta));
    assert.equal(start.nextOffset, 1);
    assert.equal(start.fingerprint, fingerprint);
    const next = { limit: 1, offset: start.nextOffset, fingerprint };
    write('.shadow-brain/private.json', '"changed-session-sentinel"');
    const end = data(await call('acr_review', next, meta));
    assert.equal(end.nextOffset, null);
    assert.equal(end.fingerprint, fingerprint);
    assert.deepEqual([...start.files, ...end.files].map(file => file.id), brief.files.map(file => file.id));
    const fileId = brief.files[0].id;
    const page = data(await call('acr_review', { fileId, fingerprint, includeDiff: true }, meta));
    assert.equal(page.files.length, 1);
    assert.equal(page.files[0].id, fileId);
    const hunk = page.files[0].hunks[0];
    assert.ok(hunk.rows.some(row => row.type === 'add' && row.text.includes('after-sentinel')));
    assert.doesNotMatch(JSON.stringify(page), /second-file-sentinel|session-sentinel|\.shadow-brain/);

    const note = 'Check the new code before merging.';
    const proposal = { ...brief.replyTemplate, items: [{ id: hunk.id, decision: 'accept', note }] };
    assert.deepEqual(data(await call('acr_propose', proposal, meta)), proposal);
    assert.deepEqual(readdirSync(reports), []);
    const dashboard = data(await call('acr_dashboard', { fingerprint, proposal }, meta));
    assert.equal(dashboard.private, true);
    assert.equal(dashboard.containsSource, true);
    const path = fileURLToPath(dashboard.url);
    assert.equal(dirname(path), reports);
    const html = readFileSync(path, 'utf8');
    const snapshot = JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
    assert.equal(snapshot.fingerprint, fingerprint);
    assert.doesNotMatch(JSON.stringify(snapshot), /session-sentinel|\.shadow-brain/);
    const saved = JSON.parse(snapshot.reviewJSON);
    const targets = saved.files.flatMap(file => [file, ...file.hunks]);
    assert.ok(targets.every(item => item.status === 'pending'));
    assert.equal(targets.find(item => item.id === hunk.id).note, '[Agent recommends accept] ' + note);
    assert.deepEqual(checkout(), before);

    write('cart.mjs', "export const code = 'changed-again';\n");
    for (const [name, args] of [['acr_review', next], ['acr_propose', proposal], ['acr_dashboard', { fingerprint, proposal }]]) {
      toolError(await call(name, args, meta), /snapshot/i);
    }
    assert.equal(readdirSync(reports).length, 1);
  });
});

test('the server requires an absolute Git root and an external report directory', t => {
  const { root, dir, reports, env } = fixture(t);
  const nested = join(root, 'nested');
  const outside = join(dir, 'outside');
  mkdirSync(nested);
  mkdirSync(outside);
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'acr_review', _meta: meta } }) + '\n';
  const run = (path, out) => spawnSync(process.execPath, [cli, 'mcp', '--stdio', '--root', path, '--reports', out],
    { cwd: dir, env, input, encoding: 'utf8', timeout: 20_000, windowsHide: true });
  for (const [path, out] of [['project with spaces', reports], [root, 'private reports'], [root, root], [root, nested]]) {
    const result = run(path, out);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /absolute|outside/i);
  }
  for (const path of [outside, nested]) {
    const result = run(path, reports);
    if (result.status === 2) assert.match(result.stderr, /checkout|Git/i);
    else {
      assert.equal(result.status, 0, result.stderr);
      toolError(JSON.parse(result.stdout), /checkout|Git/i);
    }
  }
});

test('bad frames, unsupported protocols, unknown tools and path or command overrides fail closed', async t => {
  const project = fixture(t);
  await connect(project, ['--reports', project.reports], async ({ rpc, send, call }) => {
    assert.equal((await send('{bad json', null)).error.code, -32700);
    assert.equal((await send('[]', null)).error.code, -32600);
    const badInit = { protocolVersion: legacy[0], capabilities: {}, clientInfo: { name: 'Missing version' } };
    assert.equal((await rpc('initialize', badInit)).error.code, -32602);
    assert.equal((await rpc('server/discover')).error.code, -32602);
    const version = { [namespace + 'protocolVersion']: modern };
    const capabilities = { [namespace + 'clientCapabilities']: {} };
    const badClient = { ...meta, [namespace + 'clientInfo']: { name: 'Missing version' } };
    for (const _meta of [null, version, capabilities, badClient]) {
      assert.equal((await rpc('tools/list', { _meta })).error.code, -32602);
    }
    const minimal = await rpc('tools/list', { _meta: { ...version, ...capabilities } });
    assert.equal(minimal.result.resultType, 'complete');
    const unsupported = await rpc('server/discover', { _meta: { ...meta, [namespace + 'protocolVersion']: '2099-01-01' } });
    assert.equal(unsupported.error.code, -32022);
    assert.ok(unsupported.error.data.supported.includes(modern));
    assert.equal((await rpc('no/such/method', { _meta: meta })).error.code, -32601);
    assert.equal((await call('acr_run', {}, meta)).error.code, -32602);
    assert.equal((await call('acr_review', [], meta)).error.code, -32602);
    for (const args of [{ root: project.dir }, { command: 'node' }, { offset: 1 }]) {
      toolError(await call('acr_review', args, meta));
    }
    const brief = data(await call('acr_review', {}, meta));
    metadata(brief);
    toolError(await call('acr_dashboard', { fingerprint: brief.fingerprint, out: 'override.html' }, meta));
    assert.deepEqual(readdirSync(project.reports), []);
  });
});
