import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentClients, agentConfig } from '../lib/agent-config.mjs';

const root = '/work/Research & "Dev"/inventory 海';
const cliPath = '/opt/Apps "review"/cli.mjs';
const shadowPath = "/opt/Agent's Brain/dist/cli.js";
const defaults = { root, cliPath };
const node = process.execPath;
const clients = ['codex', 'claude-code', 'cursor', 'gemini-cli', 'vscode', 'vscode-legacy', 'windsurf',
  'cline', 'kilo-code', 'roo', 'opencode', 'opencode-v1', 'generic'];

// Validate just the basic string / string array subset used by the TOML renderer.
function parseCodex(snippet) {
  const servers = {};
  for (const block of snippet.trim().split('\n\n')) {
    const [, name, command, args] = block.match(/^\[mcp_servers\.(\w+)\]\ncommand = (".*")\nargs = (\[.*\])$/);
    assert.ok(!Object.hasOwn(servers, name));
    servers[name] = { command: JSON.parse(command), args: JSON.parse(args) };
  }
  return servers;
}

test('supported IDs and default stdio launch disclose no diff, store or extra settings', () => {
  assert.deepEqual(agentClients, clients);
  const entry = { command: node, args: [cliPath, 'mcp', '--stdio', '--root', root, '--base', 'HEAD'] };
  for (const client of ['claude-code', 'cursor', 'gemini-cli', 'windsurf', 'cline', 'roo', 'generic']) {
    const snippet = agentConfig({ ...defaults, client });
    assert.equal(typeof snippet, 'string');
    assert.deepEqual(JSON.parse(snippet), { mcpServers: { ai_change_reviewer: entry } }, client);
  }
  assert.deepEqual(parseCodex(agentConfig({ ...defaults, client: 'codex' })), { ai_change_reviewer: entry });
});

test('all client shapes keep arguments separate and pin the optional Shadow Brain store to the project', () => {
  const base = 'release/v1.3+preview~2^1';
  const review = [cliPath, 'mcp', '--stdio', '--root', root, '--base', base, '--include-diff'];
  const shadow = [shadowPath, 'mcp', '--stdio', root, '--db', root + '/.shadow-brain/project-memory.json'];
  const entries = make => ({ ai_change_reviewer: make(review), shadow_brain: make(shadow) });
  const common = entries(args => ({ command: node, args }));
  const local = entries(args => ({ type: 'local', command: [node, ...args] }));
  for (const client of clients) {
    const snippet = agentConfig({ ...defaults, client, shadowPath, base, includeDiff: true });
    assert.doesNotMatch(snippet, /autoApprove|alwaysAllow|"\*"|--api-key|--auth-token|npx|powershell|cmd\.exe/i);
    if (client === 'codex') {
      assert.deepEqual(parseCodex(snippet), common);
    } else if (client === 'kilo-code' || client === 'opencode-v1') {
      assert.deepEqual(JSON.parse(snippet), { mcp: local });
    } else if (client === 'opencode') {
      assert.deepEqual(JSON.parse(snippet), { mcp: { servers: local } });
    } else if (client === 'vscode' || client === 'vscode-legacy') {
      const servers = entries(args => ({ command: node, args, type: 'stdio' }));
      assert.deepEqual(JSON.parse(snippet), client === 'vscode' ? { mcpServers: servers } : { servers });
    } else {
      assert.deepEqual(JSON.parse(snippet), { mcpServers: common }, client);
    }
  }
});

test('generic JSON exposes standalone argv lists for manual stdio launchers', () => {
  const { mcpServers } = JSON.parse(agentConfig({ ...defaults, client: 'generic', shadowPath }));
  const launches = Object.values(mcpServers).map(({ command, args }) => [command, ...args]);
  assert.deepEqual(launches, [
    [node, cliPath, 'mcp', '--stdio', '--root', root, '--base', 'HEAD'],
    [node, shadowPath, 'mcp', '--stdio', root, '--db', root + '/.shadow-brain/project-memory.json'],
  ]);
});

test('Windows drive paths round-trip with spaces, trailing slashes and Unicode on any host', () => {
  const input = {
    root: 'C:\\work tree\\café\\',
    cliPath: 'D:\\local tools\\cli.mjs',
    shadowPath: 'D:\\local tools\\shadow\\dist\\cli.js',
  };
  const db = 'C:\\work tree\\café\\.shadow-brain\\project-memory.json';
  const servers = parseCodex(agentConfig({ ...input, client: 'codex' }));
  assert.deepEqual(servers.ai_change_reviewer.args, [input.cliPath, 'mcp', '--stdio', '--root', input.root, '--base', 'HEAD']);
  assert.deepEqual(servers.shadow_brain.args, [input.shadowPath, 'mcp', '--stdio', input.root, '--db', db]);
  assert.deepEqual(JSON.parse(agentConfig({ ...input, client: 'generic' })).mcpServers, servers);
});

test('unknown clients require explicit fallback and invalid arguments cannot silently change the config', () => {
  const valid = { ...defaults, client: 'generic' };
  for (const client of [undefined, null, 'Codex', 'bad\nvalue', 'constructor', '__proto__']) {
    assert.throws(() => agentConfig({ ...valid, client }), /Unsupported MCP client.*generic/);
  }
  for (const key of ['root', 'cliPath', 'shadowPath']) {
    for (const value of ['', 123, null, '.', '../cli.js', 'D:relative', '\\relative', '/root\x00', '/root\nname',
      '/dir\u2028name', '/bad\ud800', '/x/${NAME}', '/x/{file:path}', '/x/{env:HOME}', '/x/$NAME']) {
      assert.throws(() => agentConfig({ ...valid, [key]: value }), TypeError);
    }
  }
  for (const cliPath of ['/dir/', 'X:\\', '/path/.', '/path/..']) {
    assert.throws(() => agentConfig({ ...valid, cliPath }), /file path/);
  }
  for (const base of [null, 'HEAD..main', 'a triple', '-q', '', 0, 'a'.repeat(513), 'HEAD\n']) {
    assert.throws(() => agentConfig({ ...valid, base }), /base/);
  }
  for (const includeDiff of [null, 1, 'true', 'false']) {
    assert.throws(() => agentConfig({ ...valid, includeDiff }), /boolean/);
  }
});
