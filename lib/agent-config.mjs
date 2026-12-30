import { posix, win32 } from 'node:path';

export const agentClients = Object.freeze([
  'codex', 'claude-code', 'cursor', 'gemini-cli', 'vscode', 'vscode-legacy', 'windsurf',
  'cline', 'kilo-code', 'roo', 'opencode', 'opencode-v1', 'generic',
]);

// Keep arguments literal. Some clients expand variable and file references
// inside JSON strings even when no shell is involved.
function absolute(value, label, file = false) {
  if (typeof value !== 'string' || !value.isWellFormed() || /[\p{Cc}\u2028\u2029]/u.test(value) ||
      !/^(?:\/(?!\/)|[a-z]:[\\/])/i.test(value) ||
      (file && /(?:[\\/]|[\\/]\.{1,2})$/.test(value))) {
    throw new TypeError('Supply an absolute local ' + (file ? 'file' : 'directory') + ' path for ' + label + '.');
  }
  if (/\$(?:\{|[a-z_])|\{(?:env|file):/i.test(value)) {
    throw new TypeError('Use a literal path without client substitutions for ' + label + '.');
  }
}

// Return a snippet only. Never inspect a client profile, launch a process,
// add credentials or grant tool approvals.
export function agentConfig({ client, root, cliPath, includeDiff = false, base = 'HEAD', shadowPath } = {}) {
  if (!agentClients.includes(client)) {
    throw new TypeError('Unsupported MCP client. Choose ' + agentClients.join(', ') +
      '. Use generic for a JSON mcpServers template.');
  }
  absolute(root, 'root');
  absolute(cliPath, 'cliPath', true);
  absolute(process.execPath, 'Node.js', true);
  if (typeof includeDiff !== 'boolean') throw new TypeError('includeDiff must be a boolean.');
  // Match the local revision syntax in review.mjs without consulting Git.
  if (typeof base !== 'string' || base.length > 512 || !/^[A-Za-z0-9_][A-Za-z0-9_./+-]*(?:[~^]\d*)*$/u.test(base) ||
      base.includes('..')) throw new TypeError('Use one local commit, branch, tag or HEAD revision as the base.');

  const args = [cliPath, 'mcp', '--stdio', '--root', root, '--base', base];
  if (includeDiff) args.push('--include-diff');
  const servers = { ai_change_reviewer: args };
  if (shadowPath !== undefined) {
    absolute(shadowPath, 'shadowPath', true);
    // The positional root alone does not select Shadow Brain's local store.
    const paths = posix.isAbsolute(root) ? posix : win32;
    const db = paths.join(root, '.shadow-brain', 'project-memory.json');
    servers.shadow_brain = [shadowPath, 'mcp', '--stdio', root, '--db', db];
  }

  const node = process.execPath;
  const entries = Object.entries(servers);
  if (client === 'codex') {
    // These validated strings need only the common JSON/TOML basic escapes.
    return entries.map(([key, argv]) => '[mcp_servers.' + key + ']\ncommand = ' + JSON.stringify(node) +
      '\nargs = ' + JSON.stringify(argv) + '\n').join('\n');
  }
  const json = value => JSON.stringify(value, null, 2) + '\n';
  const map = factory => Object.fromEntries(entries.map(([key, argv]) => [key, factory(argv)]));
  if (client === 'opencode' || client === 'opencode-v1' || client === 'kilo-code') {
    const local = map(argv => ({ type: 'local', command: [node, ...argv] }));
    // OpenCode V2 nests server names one level deeper than V1 and Kilo.
    return json({ mcp: client === 'opencode' ? { servers: local } : local });
  }
  if (client === 'vscode' || client === 'vscode-legacy') {
    // Native Copilot reads .mcp.json. The editor reads .vscode/mcp.json.
    const stdio = map(args => ({ type: 'stdio', command: node, args }));
    return json(client === 'vscode' ? { mcpServers: stdio } : { servers: stdio });
  }
  return json({ mcpServers: map(args => ({ command: node, args })) });
}
