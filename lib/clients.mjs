import { spawn } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { agentClients } from './agent-config.mjs';
import { doctor } from './agent-doctor.mjs';
import { agentBrief, agentProposal } from './agent-review.mjs';
import { dashboardDemo } from './dashboard-demo.mjs';
import { review } from './decision.mjs';
import { inspectDashboard } from './review.mjs';

const str = { type: 'string' }, bool = { type: 'boolean' }, common = { out: str, help: { ...bool, short: 'h' } };
const windows = process.platform === 'win32';
const localPath = () => (process.env.PATH ?? '').split(delimiter)
  .filter(folder => windows ? /^[a-z]:[\\/]/i.test(folder) : isAbsolute(folder) && !folder.startsWith('//'));
const commands = {
  codex: 'codex', 'claude-code': 'claude', cursor: 'cursor', 'gemini-cli': 'gemini',
  vscode: 'code', 'vscode-legacy': 'code', windsurf: 'windsurf', cline: 'cline',
  'kilo-code': 'kilo', opencode: 'opencode', 'opencode-v1': 'opencode',
};

function output(file, root) {
  if (file === undefined) return;
  if (!file.trim()) throw Error('Choose a new output file.');
  const path = join(realpathSync.native(dirname(resolve(file))), basename(resolve(file)));
  if (root) {
    const rel = relative(realpathSync.native(root), path);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw Error('Save the proposal outside the Git root.');
  }
  if (lstatSync(path, { throwIfNoEntry: false })) throw Error('Output already exists. Choose a new file.');
  return path;
}

function save(path, data) {
  const json = JSON.stringify(data, null, 2) + '\n';
  if (path) writeFileSync(path, json, { flag: 'wx', mode: 0o600 });
  return json;
}

// An executable of the expected name is a setup hint. Never launch it or read client profiles.
function findCommand(name, direct = false) {
  if (!/^[a-z0-9_][a-z0-9_.+-]*$/i.test(name)) return;
  const extensions = windows && !/\.(exe|com)$/i.test(name) ?
    (direct ? ['.exe', '.com'] : ['.exe', '.com', '.cmd', '.bat']) : [''];
  for (const dir of localPath()) {
    for (const ext of extensions) {
      const path = join(dir, name + ext);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile()) return path;
      } catch { /* Continue searching PATH. */ }
    }
  }
}

async function check(client) {
  const { ok, checks } = await doctor({ client });
  const probe = checks.find(c => c.name === 'ai_change_reviewer');
  const command = commands[client] ?? null;
  return {
    client, command, onPath: command ? !!findCommand(command) : null, launcher: ok, review: !!probe?.review, propose: !!probe?.propose,
    modelTested: false, config: 'acr config --client ' + client,
    errors: checks.filter(c => !c.ok).map(c => c.detail),
  };
}

export async function runClients(args) {
  const { values: v } = parseArgs({ args, options: { ...common, client: str, format: { ...str, default: 'text' } } });
  if (v.help) {
    console.log('acr clients [--client NAME] [--format text|json] [--out FILE]\n' +
      'Run offline MCP launcher probes and look for optional CLI names on PATH. No vendor app or model is launched.');
    return 0;
  }
  if (!['text', 'json'].includes(v.format)) throw Error('Use --format text or json.');
  if (v.client !== undefined && !agentClients.includes(v.client)) throw Error('Choose ' + agentClients.join(', ') + '.');
  const path = output(v.out), requested = v.client ? [v.client] : agentClients;
  const clients = [];
  for (let i = 0; i < requested.length; i += 3) clients.push(...await Promise.all(requested.slice(i, i + 3).map(check)));
  const ok = clients.every(c => c.launcher);
  const scope = 'Offline ACR probes only. PATH is a hint. No vendor app, configuration or model was verified.';
  const json = save(path, { format: 'acr-clients/v1', ok, scope, clients });
  if (v.format === 'json') process.stdout.write(json);
  else {
    console.log(scope + '\nCLIENT         LAUNCHER  PATH       MODEL         SETUP');
    for (const row of clients) {
      const found = row.onPath === null ? 'n/a' : row.onPath ? 'found' : 'unseen';
      console.log(row.client.padEnd(15) + (row.launcher ? 'pass' : 'fail').padEnd(10) + found.padEnd(11) + 'untested      ' + row.config);
      for (const error of row.errors) console.log('  ' + error);
    }
  }
  return ok ? 0 : 1;
}

const maxReply = 1024 * 1024;
async function askAdapter([command, ...args], brief, timeoutMs) {
  // No inherited credentials, model settings or Node preload flags. This is not a sandbox.
  const env = { PATH: localPath().join(delimiter), ...(windows && { SystemRoot: process.env.SystemRoot }) };
  // Resolve before changing cwd. Never search the temporary folder or invoke a shell shim on Windows.
  const executable = command === 'node' ? process.execPath : isAbsolute(command) ? command : findCommand(command, true);
  if (!executable || (windows && !/^[a-z]:[\\/].+\.(exe|com)$/i.test(executable))) {
    throw Error('Choose node, a native executable on PATH or an absolute executable path.');
  }
  const data = await new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: tmpdir(), env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const chunks = [];
    let size = 0, failed = false;
    const timer = setTimeout(() => fail('Adapter timed out.'), timeoutMs);
    function fail(reason) {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill('SIGKILL');
      reject(Error(reason));
    }
    child.on('error', () => fail('Cannot start adapter. Check the executable path.'));
    child.stdin.on('error', () => fail('Adapter did not read the review brief.'));
    child.stdout.on('error', () => fail('Cannot read the adapter reply.'));
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxReply) return fail('Adapter reply exceeds 1 MiB.');
      chunks.push(chunk);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(Error('Adapter exited unsuccessfully. No proposal saved.'));
      resolve(Buffer.concat(chunks));
    });
    child.stdin.end(JSON.stringify(brief) + '\n');
  });
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)); }
  catch { throw Error('Expected exactly one UTF-8 JSON proposal from the adapter. Remove logs and Markdown fences.'); }
}

export async function runAsk(args) {
  const index = args.indexOf('--'), argv = index < 0 ? [] : args.slice(index + 1);
  const { values: v } = parseArgs({ args: index < 0 ? args : args.slice(0, index), options: {
    ...common, demo: bool, base: str, root: str, file: str, 'timeout-ms': str, 'trust-client': bool,
  } });
  if (v.help) {
    console.log('acr ask --demo [--out FILE]\n' +
      'acr ask --base REF [--root PATH] [--file f1] [--out FILE] [--timeout-ms N] --trust-client -- node /absolute/adapter.mjs\n' +
      'The adapter runs with your permissions. It receives a source-free brief including paths on stdin. Only pending notes can be imported.');
    return 0;
  }
  const external = !v.demo || index >= 0 || v['trust-client'];
  if (external && (!argv[0] || !v['trust-client'])) throw Error('To run an adapter, use --trust-client -- EXECUTABLE [ARGS...].');
  if (v.demo && (v.root !== undefined || v.base !== undefined)) throw Error('Use --demo without --root or --base.');
  if (!v.demo && (!v.base || v.root === '')) throw Error('Specify --base REF and run from a Git root or supply --root PATH.');
  const timeout = v['timeout-ms'] ?? '60000';
  if (!/^[1-9]\d{0,5}$/.test(timeout) || Number(timeout) > 300000) throw Error('Use --timeout-ms 1..300000.');
  const root = v.demo ? null : resolve(v.root ?? '.');
  const path = output(v.out, root);
  const snapshot = () => v.demo ? dashboardDemo() : review(root, { base: v.base }, inspectDashboard);
  const report = snapshot();
  const brief = agentBrief(report, { fileId: v.file, limit: 100 });
  if (brief.remaining) throw Error('The brief spans multiple pages. Choose --file f1 or use acr handoff with paging.');
  const ids = new Set(brief.files.flatMap(f => f.targetIds));
  if (!ids.size) throw Error('No eligible edits for recommendations.');
  const proposal = external ? await askAdapter(argv, brief, Number(timeout)) : {
    ...brief.replyTemplate, items: [{
      id: brief.files.find(f => f.test && f.targetIds.length)?.targetIds[0] ?? ids.values().next().value,
      decision: 'discuss', note: 'Offline demo. Which test still catches the original failure after this edit?',
    }],
  };
  agentProposal(report, proposal);
  if (proposal.items.some(item => !ids.has(item.id))) throw Error('The proposal targets an edit outside the supplied brief.');
  if (!v.demo) agentProposal(snapshot(), proposal);
  // Re-check after normalizing whitespace so handoff can read every file we produce.
  if (Buffer.byteLength(JSON.stringify(proposal, null, 2) + '\n') > maxReply) throw Error('Formatted proposal exceeds 1 MiB.');
  const json = save(path, proposal);
  if (path) console.log(pathToFileURL(path).href);
  else process.stdout.write(json);
  return 0;
}
