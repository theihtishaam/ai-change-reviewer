#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inspect, inspectDashboard } from './lib/review.mjs';
import { runCheck } from './lib/evidence.mjs';
import { demo, review } from './lib/decision.mjs';
import { html, markdown } from './lib/report.mjs';

// Load the interactive view and its synthetic source only on demand.
const { dashboardHtml } = process.argv[2] === 'dashboard' ? await import('./lib/dashboard.mjs') : {};
const { dashboardDemo } = process.argv[2] === 'dashboard' && process.argv.includes('--demo')
  ? await import('./lib/dashboard-demo.mjs') : {};
const verification = process.argv[2] === 'verify' ? await import('./lib/verify-cli.mjs') : null;
const replay = process.argv[2] === 'replay' ? await import('./lib/replay-cli.mjs') : null;
const agents = ['mcp', 'handoff', 'config', 'doctor'].includes(process.argv[2]) ? await import('./lib/agent-cli.mjs') : null;

// Keep SQLite out of ordinary review, including on earlier Node 22 releases.
const wantsChallenge = process.argv[2] === 'challenge';
const canChallenge = wantsChallenge && typeof process.getBuiltinModule === 'function' &&
  Boolean(process.getBuiltinModule('node:sqlite'));
const challenge = canChallenge ? await import('./lib/challenge.mjs') : null;

const help = `AI Change Reviewer    •    local Git review, no account required

  acr clients --help                    Check client setup and distinguish local checks from model runs
  acr ask --help                        Validate suggestions from a trusted external adapter
  acr isolate --demo                    Find a passing selection by retesting file omissions
  acr studio [--base HEAD]             One private dashboard for review, tests, reports and history
  acr track --agent NAME -- COMMAND     Record net changes during a declared agent session
  acr activity --help                   Summarize Git and local changes by agent, date and path
  acr lab --demo                        Try the offline merge challenge and see measured outcomes
  acr protect --help                    Check whether two branches remove the last test for a bug
  acr arena --help                      Compare candidate commits against the same requirements
  acr benchmark --help                  Score real candidate branches on the public checkout cases
  acr reduce --help                     Try removing accepted edits without losing a passing check
  acr audit --help                      Verify tests, policy, staged content and signed evidence
  acr live --help                       Watch a local checkout and refresh the review on demand
  acr visual --help                     Compare two local application versions in a browser
  acr demo                              Inspect an illustrative report
  acr dashboard --demo                  Try an interactive offline review
  acr dashboard                         Review before and after, accept or reject edits
  acr config --client generic           Print project-specific MCP setup without changing settings
  acr doctor --client codex             Test the generated launchers on a disposable Git project
  acr mcp --stdio --root PATH           Offer a project-bound review to an MCP client
  acr handoff --help                    Exchange review files with any assistant
  acr verify --help                     Test accepted changes in a temporary folder
  acr replay --demo invoice             Replay an observed error against two passing edits
  acr replay --help                     Compare an omitted fix and an edited test
  acr review                            Compare your working tree with HEAD
  acr check unit -- node --test         Record a user-selected command's exit status
  acr review --require unit --strict    Check the current version before handoff
  acr challenge --demo                  Test a save against three silent storage faults
  acr challenge --help                  Challenge a trusted command on disposable SQLite

  --base REF       Compare against this local Git commit, branch or tag
  --allow PATH     Restrict intended edits to a file or directory (repeatable)
  --require NAME   Expect a current pass for this check (repeatable)
  --format FORMAT  text, html, markdown or json
  --out FILE       Create a new file. Use an ignored path or outside your project
  --strict         Exit 1 on a failed, missing or stale check, a high finding or
                   a changed tree without any recorded checks
  --version        Print the installed version

Run dashboard, review and check at the repository root. Keep dashboards private
because they contain source code. See acr dashboard --help for details.
Use trusted projects and checks. Only pass a trusted installed CLI to doctor --shadow.
Exit zero does not prove coverage.`;

const dashboardHelp = `AI Change Reviewer  /  offline dashboard

  acr dashboard --demo
  acr dashboard [--base REF] [--allow PATH] [--require NAME] [--strict]
  acr dashboard --out ../my-review.html

Open the printed file URL in your browser. Review each file and change, then
export the accepted patch. Decisions leave your working tree and index alone.
Regenerate the snapshot after edits. No server or account is required.
Save the decisions JSON outside the project to test the accepted changes.
See acr verify --help before running a trusted command.

  --demo          Use a synthetic checkout example without reading your project
  --out FILE      Create a new HTML file instead of a unique temporary file
  --base REF      Select a local revision for comparison (default HEAD)
  --allow PATH    Flag edits outside your intended files or directories (repeatable)
  --require NAME  Expect a current passing check (repeatable)
  --strict        Also exit 1 on high findings, failed, stale or missing checks,
                  or changes without any recorded checks

The HTML contains source code, including unchanged lines. Keep it private and
outside your repository or in an ignored directory. Delete it when finished.`;

const printable = text => String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?');
function terminal(report) {
  const { verdict, demo, files, totals, findings, checks, fingerprint } = report;
  return [
    'AI Change Reviewer' + (demo ? '  /  synthetic example' : '') + '  /  ' + verdict.toUpperCase(),
    files.length + ' files    +' + totals.added + ' -' + totals.removed + '    snapshot ' + fingerprint.slice(0, 12),
    '', 'CHECKS',
    ...checks.map(c => '  ' + c.status.toUpperCase().padEnd(9) + printable(c.name)),
    ...(!checks.length ? ['  No local checks recorded. Run acr check unit -- node --test'] : []),
    '', 'REVIEW',
    ...findings.map(f => '  ' + f.severity.toUpperCase().padEnd(9) + printable(f.title) +
      (f.path ? '  ' + printable(f.path) + (f.line ? ':' + f.line : '') : '') + '\n           ' + printable(f.detail)),
    ...(!findings.length ? ['  No findings from the enabled rules.'] : []),
    '', 'FILES',
    ...files.map(f => '  ' + f.kind.padEnd(9) + printable(f.path) + (f.binary ? '  [content skipped]' : '  +' + f.added + ' -' + f.removed)),
    ...(!files.length ? ['  No working tree changes.'] : []),
    '', 'A pass records the exit code on this snapshot. Review the behavior yourself.', '',
  ].join('\n');
}

async function main([command = 'review', ...args]) {
  if (command === '--help' || command === '-h' || command === 'help') return console.log(help);
  if (command === '--version' || command === '-v') return console.log(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version);
  if (command==='dashboard' && args.includes('--studio') && (args.indexOf('--')<0 || args.indexOf('--studio')<args.indexOf('--'))) {
    command='studio';
    args.splice(args.indexOf('--studio'),1);
  }
  const extras = new Map([
    ['isolate', ['./lib/isolate-cli.mjs','runIsolate']],
    ['studio', ['./lib/studio.mjs','runStudio']],
    ['activity', ['./lib/activity.mjs','runActivity']],
    ['track', ['./lib/activity.mjs','runTrack']],
    ['clients', ['./lib/clients.mjs', 'runClients']], ['ask', ['./lib/clients.mjs', 'runAsk']],
    ['protect', ['./lib/protect-cli.mjs', 'runProtect']], ['arena', ['./lib/arena-cli.mjs', 'runArena']],
    ['benchmark', ['./lib/arena-cli.mjs', 'runBenchmark']], ['lab', ['./lib/lab.mjs', 'runLab']],
    ['reduce', ['./lib/reduce.mjs', 'runReduce']], ['audit', ['./lib/audit-cli.mjs', 'runAudit']],
    ['live', ['./lib/live-cli.mjs', 'runLive']], ['visual', ['./lib/visual-cli.mjs', 'runVisual']],
  ]);
  if (extras.has(command)) {
    const [file, method] = extras.get(command);
    const code = await (await import(file))[method](args);
    if (Number.isInteger(code)) process.exitCode = code;
    return;
  }
  if (command === 'challenge') {
    if (!challenge) throw new Error('Challenge requires Node.js 22.13+ with node:sqlite enabled.');
    return challenge.runChallenge(args);
  }
  if (command === 'verify') return verification.runVerify(args);
  if (command === 'replay') return replay.runReplay(args);
  if (agents) return agents.runAgent(command, args);
  if (!['review', 'demo', 'check', 'dashboard'].includes(command)) throw new Error('Unknown command. See acr --help.');
  const run = command === 'check', dashboard = command === 'dashboard', delimiter = args.indexOf('--');
  if (run && delimiter < 0) throw new Error('Specify a check name and an explicit command after --.');
  const { values, positionals } = parseArgs({
    args: run ? args.slice(0, delimiter) : args, allowPositionals: run,
    options: { help: { type: 'boolean', short: 'h' }, base: { type: 'string', default: 'HEAD' },
      ...(dashboard ? { demo: { type: 'boolean' } } : !run && { format: { type: 'string', default: 'text' } }),
      ...(!run && { out: { type: 'string' }, strict: { type: 'boolean' },
        allow: { type: 'string', multiple: true }, require: { type: 'string', multiple: true } }) },
  });
  if (values.help) return console.log(dashboard ? dashboardHelp : help);
  const cwd = process.cwd();
  if (run) {
    if (positionals.length !== 1) throw new Error('Name one check, e.g. acr check unit -- node --test');
    const result = await runCheck(cwd, positionals[0], args.slice(delimiter + 1), () => inspect(cwd, values.base));
    console.log('Check ' + result.name + ' | ' + result.status + ' | exit ' + (result.exitCode ?? 'unavailable') + ' | ' + result.durationMs + ' ms');
    if (result.status !== 'passed') process.exitCode = 1;
    return;
  }
  const example = command === 'demo' || values.demo;
  if (example && (values.require || values.allow || values.base !== 'HEAD')) {
    throw new Error('Use ' + (dashboard ? 'acr dashboard without --demo' : 'acr review') + ' to analyse your own files.');
  }
  const report = example ? (dashboard ? dashboardDemo() : demo()) : review(cwd, values, dashboard ? inspectDashboard : inspect);
  const formats = new Map([['html', html], ['markdown', markdown], ['text', terminal], ['json', data => JSON.stringify(data, null, 2) + '\n']]);
  const render = dashboard ? dashboardHtml : formats.get(values.format);
  if (!render) throw new Error('Use --format text, markdown, html or json.');
  const content = render(report);
  if (dashboard || values.out !== undefined) {
    const target = values.out ?? join(tmpdir(), 'acr-dashboard-' + randomUUID() + '.html');
    writeFileSync(target, content, { flag: 'wx', mode: 0o600 });
    if (dashboard) {
      console.log((example ? 'Demo dashboard' : 'Dashboard') + ' | ' + report.verdict + ' | Open in a browser');
      console.log(pathToFileURL(target).href);
      if (!example) console.log('Contains source code. Keep this file private and delete it when finished.');
    } else console.log('Created ' + printable(target) + ' | ' + report.verdict);
  } else process.stdout.write(content);
  if (values.strict && (report.verdict === 'blocked' || (report.files.length && !report.checks.length))) process.exitCode = 1;
}
main(process.argv.slice(2)).catch(error => {
  console.error('acr: ' + printable(error.message));
  process.exitCode = 2;
});
