import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { doctor } from '../lib/agent-doctor.mjs';

function scripts(t) {
  const parent = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(parent, 'doctor test & spaces '));
  t.after(() => {
    assert.equal(dirname(dir), parent);
    assert.equal(realpathSync.native(dir), dir);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const script = (name, source) => {
    const path = join(dir, name + '.mjs');
    writeFileSync(path, source);
    return path;
  };
  return { dir, script };
}

const check = (report, name) => report.checks.find(row => row.name === name);
function privateResult(report) {
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
  assert.doesNotMatch(JSON.stringify(report), /doctor-sentinel|sample\.txt|private-canary|doctor test & spaces|acr-doctor-[A-Za-z0-9]{6}|[a-f0-9]{40}/);
  assert.equal(check(report, 'cleanup').ok, true);
}

test('default diagnostic launches the reviewer, discovers the edit and validates a proposal', async () => {
  const report = await doctor();
  assert.equal(report.format, 'acr-agent-doctor/v1');
  assert.equal(report.ok, true);
  assert.equal(report.client, 'generic');
  assert.match(report.scope, /fixture.*launcher.*No vendor app or model/);
  assert.deepEqual(report.checks.map(row => row.name), ['fixture', 'ai_change_reviewer', 'cleanup']);
  const acr = check(report, 'ai_change_reviewer');
  assert.equal(acr.review, true);
  assert.equal(acr.propose, true);
  privateResult(report);
});

test('Codex TOML and local array launchers preserve spaces, isolate homes and never call memory tools', async t => {
  const { dir, script } = scripts(t);
  const marker = join(dir, 'fixture.json');
  const overrides = {
    ACR_TEST_CANARY: 'private-canary', NODE_OPTIONS: '--require private-canary',
    SHADOW_BRAIN_DIRECTORY_HOME: join(dir, 'private-canary'), GIT_DIR: join(dir, 'private-canary'),
  };
  for (const [key, value] of Object.entries(overrides)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  const cliPath = script('review launcher', 'import ' + JSON.stringify(new URL('../cli.mjs', import.meta.url).href) + ';');
  const shadowPath = script('shadow launcher', `
    import assert from 'node:assert/strict';
    import { writeFileSync } from 'node:fs';
    import { homedir, tmpdir } from 'node:os';
    import { dirname, join } from 'node:path';
    import { createInterface } from 'node:readline';
    const cwd = process.cwd(), home = homedir(), root = process.argv[4];
    assert.equal(dirname(home), cwd);
    assert.equal(dirname(root), cwd);
    assert.equal(tmpdir(), cwd);
    assert.equal(process.env.USERPROFILE, home);
    assert.equal(process.env.SHADOW_BRAIN_DIRECTORY_HOME, join(home, 'registry'));
    assert.equal(process.env.SHADOW_BRAIN_AIR_GAP, '1');
    assert.equal(process.env.ACR_TEST_CANARY, undefined);
    assert.equal(process.env.NODE_OPTIONS, undefined);
    assert.equal(process.env.GIT_DIR, undefined);
    assert.deepEqual(process.argv.slice(2), ['mcp', '--stdio', root, '--db', join(root, '.shadow-brain', 'project-memory.json')]);
    const methods = [];
    let client;
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method, params } = JSON.parse(line);
      methods.push(method);
      if (method === 'notifications/initialized') continue;
      let result;
      if (method === 'initialize') {
        client = params.clientInfo.name;
        result = { serverInfo: { name: 'agent-shadow-brain' }, capabilities: { tools: {} }, protocolVersion: params.protocolVersion };
      } else {
        assert.equal(method, 'tools/list');
        result = { tools: [{ name: 'project_brief' }] };
        if (client === 'OpenCode') result.tools.push({ name: 'project_retry_check' });
      }
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n');
    }
    writeFileSync(` + JSON.stringify(marker) + `, JSON.stringify({ cwd, methods, client }));
  `);
  for (const [client, name, retry] of [['codex', 'Codex CLI', false], ['opencode', 'OpenCode', true]]) {
    const report = await doctor({ client, cliPath, shadowPath });
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.equal(check(report, 'shadow_brain').retryAvailable, retry);
    if (!retry) assert.match(check(report, 'shadow_brain').detail, /opt-in/);
    const trace = JSON.parse(readFileSync(marker, 'utf8'));
    assert.equal(trace.client, name);
    assert.deepEqual(trace.methods, ['initialize', 'notifications/initialized', 'tools/list']);
    assert.equal(existsSync(trace.cwd), false);
    assert.equal(existsSync(overrides.SHADOW_BRAIN_DIRECTORY_HOME), false);
    privateResult(report);
  }
});

test('invalid inputs never launch a server and missing CLIs produce actionable independent failures', async t => {
  const { dir } = scripts(t);
  for (const options of [
    { client: 'other' }, { cliPath: './cli.mjs' }, { shadowPath: 'shadow.js' },
    { shadowPath: join(dir, '$NAME') }, { timeoutMs: 0 },
  ]) await assert.rejects(doctor(options), TypeError);
  const report = await doctor({ client: 'vscode-legacy', shadowPath: join(dir, 'private-canary.mjs') });
  assert.equal(report.ok, false);
  assert.equal(check(report, 'ai_change_reviewer').ok, true);
  assert.match(check(report, 'shadow_brain').detail, /--shadow/);
  privateResult(report);
});

test('malformed MCP output, excessive logs and stalled startup fail without relaying raw output', async t => {
  const { script } = scripts(t);
  const cases = [
    ['broken', 'process.stdout.write("private-canary\\n");', /MCP response/],
    ['noisy', 'process.stderr.write("private-canary".repeat(10000));', /limit/],
    ['noisy stdout', 'process.stdout.write("private-canary".repeat(100000));', /limit/],
    ['stalled', 'setInterval(() => {}, 1000);', /timed out/],
  ];
  for (const [name, code, expected] of cases) {
    const report = await doctor({ client: 'kilo-code', cliPath: script(name, code),
      ...(name === 'stalled' && { timeoutMs: 300 }) });
    assert.equal(report.ok, false);
    assert.match(check(report, 'ai_change_reviewer').detail, expected);
    privateResult(report);
  }
});
