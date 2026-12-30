import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { agentConfig, agentClients } from './agent-config.mjs';
import { doctor } from './agent-doctor.mjs';
import { startLoopback } from './agent-http.mjs';
import { agentBrief, agentProposal } from './agent-review.mjs';
import { reviewerServer, serveReview } from './agent-mcp.mjs';
import { dashboardDemo } from './dashboard-demo.mjs';
import { dashboardHtml } from './dashboard.mjs';
import { review } from './decision.mjs';
import { inspectDashboard } from './review.mjs';

const help = {
  doctor: [
    'acr doctor [--client NAME] [--shadow ABSOLUTE_PATH]',
    'Check the generated launchers against a disposable local Git checkout. No client settings are changed.',
    'The optional --shadow argument runs that JavaScript CLI. Use a trusted copy only.',
    'This does not launch a vendor app or contact a model.',
  ],
  config: [
    'acr config --client NAME [--root PATH] [--shadow PATH] [--base REF] [--include-diff]',
    'Print an MCP configuration for the current machine. Existing settings are untouched.',
    'Use the Git root and, optionally, the absolute path to Shadow Brain dist/cli.js.',
    'Clients include ' + agentClients.join(', ') + '.',
  ],
  mcp: [
    'acr mcp --stdio --root ABSOLUTE_PATH [--base REF] [--include-diff] [--reports ABSOLUTE_PATH]',
    'acr mcp --http --root ABSOLUTE_PATH [--base REF] [--include-diff]',
    'HTTP binds only to 127.0.0.1 on a random port and requires ACR_MCP_TOKEN (32 random bytes in base64url).',
    'It prints a temporary URL. Stop with Ctrl+C. HTTP always disables HTML writing.',
    'Expose acr_review and acr_propose over stdin and stdout. Names and findings are visible.',
    'Changed lines require --include-diff and an explicit request from the client.',
    'Use --reports with a private directory outside the checkout to enable acr_dashboard.',
    'Use --allow PATH to flag out-of-scope changes and --require NAME for a check. Repeat as needed.',
  ],
  handoff: [
    'acr handoff [--root PATH] [--base REF] [--file f1] [--include-diff] [--out ../brief.json]',
    'acr handoff --proposal ../proposal.json [--file f1] --out ../feedback.html',
    'Try either command with --demo for the synthetic checkout. No external service is called.',
    'Default JSON shows paths, counts, labels and target IDs. Source requires --include-diff.',
    'Page with --limit 1..100 and --offset N --fingerprint HASH. Keep the same base, scope and file.',
    'Repeat --allow PATH to flag other paths and --require NAME to include check status.',
    'Use --proposal for a private HTML dashboard with recommendations as pending notes.',
    'Repeat the same --allow and --file restrictions on import. Paging does not restrict note targets.',
    'Keep both files outside the Git root. The HTML contains full source. Existing files are never replaced.',
  ],
};

const str = { type: 'string' }, bool = { type: 'boolean' }, many = { ...str, multiple: true };
const options = {
  doctor: { client: str, shadow: str },
  config: { client: str, shadow: str },
  mcp: { allow: many, require: many, stdio: bool, http: bool, reports: str },
  handoff: { allow: many, require: many, demo: bool, file: str, out: str, proposal: str, offset: str, limit: str, fingerprint: str },
};

function loadProposal(path) {
  if (!lstatSync(path).isFile()) throw Error('Choose a regular JSON file for the proposal.');
  const fd = openSync(path, 'r');
  try {
    const { size } = fstatSync(fd);
    if (size > 1024 * 1024) throw Error('Proposal exceeds 1 MiB.');
    const buffer = Buffer.alloc(size + 1);
    let used = 0, n;
    while ((n = readSync(fd, buffer, used, buffer.length - used, null))) used += n;
    if (used !== size) throw Error('The proposal changed during reading.');
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, used))); }
    catch { throw Error('Expected UTF-8 JSON from the agent. Remove any Markdown fences.'); }
  } finally { closeSync(fd); }
}

function number(raw) {
  if (raw === undefined) return undefined;
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) throw Error('Expected a nonnegative integer.');
  return Number(raw);
}

function handoff(root, v) {
  if (v.demo && (v.root || v.allow || v.require || v.base !== 'HEAD')) throw Error('Use --demo without project options.');
  if (v.proposal !== undefined && (!v.out || v.limit !== undefined || v.offset !== undefined || v['include-diff'])) {
    throw Error('Use --proposal with --out and no paging or diff options.');
  }
  const report = v.demo ? dashboardDemo() : review(root, v, inspectDashboard);
  if (v.fingerprint !== undefined && v.fingerprint !== report.fingerprint) throw Error('The snapshot changed. Start a fresh review.');
  if (number(v.offset) > 0 && !v.fingerprint) throw Error('Use --fingerprint from the first page.');
  let page;
  if (v.proposal !== undefined) {
    const proposal = loadProposal(v.proposal);
    const reviewJSON = agentProposal(report, proposal);
    if (v.file !== undefined && proposal.items.some(item => item.id.split('h')[0] !== v.file)) {
      throw Error('The proposal contains notes outside the selected file. Check --file and the target IDs.');
    }
    page = dashboardHtml(report, { reviewJSON });
  } else {
    page = JSON.stringify(agentBrief(report, { includeDiff: v['include-diff'], fileId: v.file,
      offset: number(v.offset), limit: number(v.limit) }), null, 2) + '\n';
  }
  if (v.out === undefined) return process.stdout.write(page);
  const path = join(realpathSync.native(dirname(resolve(v.out))), basename(resolve(v.out)));
  if (!v.demo) {
    const rel = relative(realpathSync.native(root), path);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) throw Error('Save the handoff outside the Git root.');
  }
  writeFileSync(path, page, { flag: 'wx', mode: 0o600 });
  if (v.proposal !== undefined) console.log('Private review with source. Recommendations are notes only.');
  console.log(pathToFileURL(path).href);
}

export async function runAgent(command, args) {
  const { values: v } = parseArgs({ args, options: { ...options[command], help: { ...bool, short: 'h' },
    ...(command !== 'doctor' && { root: str, base: { ...str, default: 'HEAD' }, 'include-diff': bool }) } });
  if (v.help) return console.log(help[command].join('\n'));
  if (command === 'doctor') {
    const result = await doctor({ client: v.client, shadowPath: v.shadow });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (v.root === '') throw Error('Choose a Git root.');
  const root = resolve(v.root ?? '.');
  const common = { root, base: v.base, includeDiff: v['include-diff'] };
  if (command === 'config') return process.stdout.write(agentConfig({ ...common, client: v.client ?? 'generic',
    cliPath: fileURLToPath(new URL('../cli.mjs', import.meta.url)), shadowPath: v.shadow }));
  if (command === 'handoff') return handoff(root, v);
  if (!!v.stdio === !!v.http || !v.root || !isAbsolute(v.root)) throw Error('Supply --stdio or --http and --root with an absolute Git root.');
  if (v.reports !== undefined && !isAbsolute(v.reports)) throw Error('Use an absolute path for --reports.');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const settings = { ...common, allow: v.allow, require: v.require, reports: v.reports, version };
  if (v.http) {
    const token = process.env.ACR_MCP_TOKEN;
    delete process.env.ACR_MCP_TOKEN;
    const server = await startLoopback({ ...settings, token });
    console.log(server.url);
    process.once('SIGINT', server.close);
    process.once('SIGTERM', server.close);
    return;
  }
  return serveReview(reviewerServer(settings));
}
