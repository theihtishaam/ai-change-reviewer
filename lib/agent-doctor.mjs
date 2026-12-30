import { spawn, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { agentConfig } from './agent-config.mjs';

const names = {
  codex: 'Codex CLI', 'claude-code': 'Claude Code', cursor: 'Cursor', 'gemini-cli': 'Gemini CLI',
  vscode: 'Visual Studio Code', 'vscode-legacy': 'Visual Studio Code', windsurf: 'Windsurf',
  cline: 'Cline', 'kilo-code': 'Kilo Code', roo: 'Roo Code', opencode: 'OpenCode',
  'opencode-v1': 'OpenCode', generic: 'ACR Doctor',
};
const version = '2025-11-25';
const reviewer = 'ai_change_reviewer', shadow = 'shadow_brain';
const absolute = path => typeof path === 'string' && isAbsolute(path) &&
  (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(path));

// Parse the actual snippet, including the small JSON-compatible TOML subset
// emitted for Codex. Never parse, merge or execute a user configuration.
function launchers(options) {
  const { client, root, cliPath, shadowPath } = options;
  const config = agentConfig(options);
  const local = ['kilo-code', 'opencode', 'opencode-v1'].includes(client);
  let records;
  if (client === 'codex') {
    records = Object.fromEntries(config.trim().split('\n\n').map(block => {
      const [, name, command, args] = block.match(/^\[mcp_servers\.(\w+)\]\ncommand = (".*")\nargs = (\[.*\])$/u);
      return [name, { command: JSON.parse(command), args: JSON.parse(args) }];
    }));
  } else {
    const value = JSON.parse(config);
    if (local) records = client === 'opencode' ? value.mcp.servers : value.mcp;
    else records = client === 'vscode-legacy' ? value.servers : value.mcpServers;
  }
  const expected = { [reviewer]: [cliPath, 'mcp', '--stdio', '--root', root, '--base', 'HEAD'] };
  if (shadowPath !== undefined) {
    expected[shadow] = [shadowPath, 'mcp', '--stdio', root, '--db', join(root, '.shadow-brain', 'project-memory.json')];
  }
  return Object.entries(expected).map(([name, args]) => {
    const entry = records[name];
    if ((local && entry.type !== 'local') || (client.startsWith('vscode') && entry.type !== 'stdio')) throw new Error();
    const argv = local ? entry.command : [entry.command, ...entry.args];
    if (!isDeepStrictEqual(argv, [process.execPath, ...args])) throw new Error();
    return { name, argv };
  });
}

function fixture(dir) {
  const root = join(dir, 'sample project'), home = join(dir, 'private home');
  mkdirSync(root, { mode: 0o700 });
  mkdirSync(home, { mode: 0o700 });
  // Allowlist the minimum process environment. In particular, never inherit
  // provider keys, Git overrides, NODE_OPTIONS, custom loaders or agent stores.
  const env = {
    PATH: (process.env.PATH ?? '').split(delimiter).filter(absolute).join(delimiter),
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot }),
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home, XDG_STATE_HOME: home,
    TMP: dir, TEMP: dir, TMPDIR: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
    GIT_TERMINAL_PROMPT: '0', SHADOW_BRAIN_AIR_GAP: '1', SHADOW_BRAIN_HOME: home,
    SHADOW_BRAIN_DIRECTORY_HOME: join(home, 'registry'), SHADOW_BRAIN_CONFIG_DIR: join(home, 'config'),
  };
  function git(...args) {
    const result = spawnSync(process.platform === 'win32' ? 'git.exe' : 'git', [
      '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
      '-c', 'user.name=Diagnostic', '-c', 'user.email=fixture@example.invalid', ...args,
    ], { cwd: root, env, shell: false, windowsHide: true, timeout: 10000, killSignal: 'SIGKILL', stdio: 'ignore' });
    if (result.error || result.status !== 0) throw new Error();
  }
  git('init', '-q', '--template=');
  const file = join(root, 'sample.txt');
  writeFileSync(file, 'before-doctor-sentinel\n');
  git('add', '--', 'sample.txt');
  git('commit', '-qm', 'baseline');
  writeFileSync(file, 'after-doctor-sentinel\n');
  return { root, env };
}

function toolData(result) {
  if (result.isError || result.content?.length !== 1 || result.content[0]?.type !== 'text' ||
      !isDeepStrictEqual(JSON.parse(result.content[0].text), result.structuredContent)) throw new Error();
  return result.structuredContent;
}

async function probe(name, client, request, notify) {
  const init = await request('initialize', {
    protocolVersion: version, capabilities: {}, clientInfo: { name: names[client], version: '1.0.0' },
  });
  const server = name === reviewer ? 'ai-change-reviewer' : 'agent-shadow-brain';
  if (init.protocolVersion !== version || init.serverInfo?.name !== server || !init.capabilities?.tools) throw new Error();
  notify('notifications/initialized');
  const { tools } = await request('tools/list');
  if (!Array.isArray(tools) || !tools.length || tools.some(tool => typeof tool?.name !== 'string')) throw new Error();
  const available = tools.map(tool => tool.name);
  if (name === shadow) {
    const retryAvailable = available.includes('project_retry_check');
    return {
      tools: tools.length, retryAvailable,
      detail: 'Shadow Brain initialized and listed ' + tools.length + ' tools. ' +
        (retryAvailable ? 'Retry is listed.' : 'Retry is opt-in and was absent in the fixture.') + ' No memory tools were called.',
    };
  }
  if (!available.includes('acr_review') || !available.includes('acr_propose')) throw new Error();
  const call = async (tool, args) => toolData(await request('tools/call', { name: tool, arguments: args }));
  const brief = await call('acr_review', {});
  const file = brief.files?.[0];
  if (brief.format !== 'acr-agent-brief/v1' || brief.includeDiff !== false ||
      !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(brief.base) || !/^[a-f0-9]{64}$/u.test(brief.fingerprint) ||
      brief.files.length !== 1 || file.path !== 'sample.txt' || file.id !== 'f1' || file.kind !== 'modified' ||
      file.added !== 1 || file.removed !== 1 || file.hunks.length !== 1 || file.hunks[0].id !== 'f1h1' ||
      !Array.isArray(file.targetIds) || !file.targetIds.includes('f1h1') ||
      /doctor-sentinel|"rows"/u.test(JSON.stringify(brief))) throw new Error();
  const proposal = { format: 'acr-agent-proposal/v1', base: brief.base, fingerprint: brief.fingerprint,
    items: [{ id: 'f1h1', decision: 'discuss', note: 'Review this change.' }] };
  if (!isDeepStrictEqual(await call('acr_propose', proposal), proposal)) throw new Error();
  return { review: true, propose: true, detail: 'acr_review found the single edit without source. acr_propose returned the matching recommendation.' };
}

async function check({ name, argv }, client, cwd, env, timeoutMs) {
  const fail = detail => ({ name, ok: false, detail });
  const missing = name === shadow ? 'Supply --shadow with an absolute path to a trusted, built Shadow Brain CLI file.' :
    'Check that the reviewer CLI is installed and readable.';
  const [command, ...args] = argv;
  try { if (!lstatSync(args[0]).isFile()) return fail(missing); }
  catch { return fail(missing); }
  const child = spawn(command, args, { cwd, env, windowsHide: true, shell: false, stdio: 'pipe' });
  const closed = new Promise(resolve => child.once('close', resolve));
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  let failure, stdout = 0, stderr = 0, counter = 0, phase = 'initialize';
  // Never expose child output, which could contain local paths or secrets.
  function stop(detail) {
    if (failure) return;
    failure = detail;
    reader.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    child.kill('SIGKILL');
  }
  const ioError = () => stop('Launcher communication failed. Verify the CLI path, Node runtime and dependencies.');
  for (const stream of [child, child.stdin, child.stdout, child.stderr]) stream.on('error', ioError);
  const overflow = () => stop('Launcher output exceeded the limit. Check for excessive startup logging.');
  child.stdout.on('data', chunk => { if ((stdout += chunk.length) > 1024 * 1024) overflow(); });
  child.stderr.on('data', chunk => { if ((stderr += chunk.length) > 64 * 1024) overflow(); });
  const timer = setTimeout(() => stop('Launcher timed out. Check the CLI build and stdio support.'), timeoutMs);
  const send = frame => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n');
  async function request(method, params = {}) {
    phase = params.name ?? method;
    const id = ++counter;
    send({ id, method, params });
    const reply = JSON.parse((await lines.next()).value);
    if (reply?.jsonrpc !== '2.0' || reply.id !== id || reply.error || !reply.result) throw new Error();
    return reply.result;
  }
  let result;
  try {
    result = await probe(name, client, request, method => send({ method }));
    phase = 'shutdown';
    child.stdin.end();
    if (!(await lines.next()).done) throw new Error();
  } catch {
    stop('No valid MCP response during ' + phase + '. Check the CLI build, dependencies and stdio protocol.');
  }
  const code = await closed;
  clearTimeout(timer);
  if (failure || code !== 0) return fail(failure || 'Launcher exited unsuccessfully. Check the CLI build and dependencies.');
  return { name, ok: true, ...result };
}

export async function doctor({
  client = 'generic', shadowPath, cliPath = fileURLToPath(new URL('../cli.mjs', import.meta.url)), timeoutMs = 15000,
} = {}) {
  if (!absolute(cliPath) || (shadowPath !== undefined && !absolute(shadowPath))) {
    throw new TypeError('Use absolute paths to trusted local CLI files.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) throw new TypeError('Invalid launcher timeout.');
  // Validate client and literal arguments before creating files or starting Git.
  agentConfig({ client, root: tmpdir(), cliPath, shadowPath });
  const checks = [];
  let parent, dir, identity;
  try {
    parent = realpathSync.native(tmpdir());
    dir = mkdtempSync(join(parent, 'acr-doctor-'));
    identity = lstatSync(dir, { bigint: true });
    const { root, env } = fixture(dir);
    const entries = launchers({ client, root, cliPath, shadowPath });
    checks.push({ name: 'fixture', ok: true, detail: 'Generated launcher settings for a disposable Git checkout with one edit.' });
    for (const entry of entries) {
      try { checks.push(await check(entry, client, dir, env, timeoutMs)); }
      catch { checks.push({ name: entry.name, ok: false, detail: 'Cannot start launcher. Verify Node and the CLI installation.' }); }
    }
  } catch {
    checks.push({ name: 'fixture', ok: false, detail: 'Cannot prepare the disposable checkout. Check Git on PATH and temporary directory access.' });
  } finally {
    if (dir) {
      try {
        const now = lstatSync(dir, { bigint: true });
        if (dirname(dir) !== parent || realpathSync.native(dir) !== dir || !now.isDirectory() ||
            now.dev !== identity.dev || now.ino !== identity.ino) throw new Error();
        rmSync(dir, { recursive: true, maxRetries: 3 });
        checks.push({ name: 'cleanup', ok: true, detail: 'Removed the disposable checkout and temporary home.' });
      } catch {
        checks.push({ name: 'cleanup', ok: false, detail: 'Cleanup failed. Inspect temporary acr-doctor- folders before removing any files.' });
      }
    }
  }
  return {
    format: 'acr-agent-doctor/v1', ok: checks.every(check => check.ok), client,
    scope: 'Offline fixture and generated stdio launcher check only. No vendor app or model was tested.',
    checks,
  };
}
