import { accessSync, constants, lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { decide } from './decision.mjs';
import { inspectDashboard } from './review.mjs';
import { verifySelection } from './verify.mjs';

const warning = `Use trusted projects and commands only. Trials run in temporary folders with
your account and environment. There is no sandbox. Ignored files and installed
dependencies are not copied. No packages are installed.`;
const diagnoseWarning = '--diagnose can run REJECTED AND PENDING code after a failed selection.';
const help = `AI Change Reviewer  /  verify accepted changes

  acr verify --review ../decisions.json -- node --test
  acr verify --review ../decisions.json --diagnose --out ../verification.json -- node --test

Run at the repository root. Export decisions from a fresh dashboard first.
Keep both JSON files outside the repository or in ignored locations. Each trial
runs the explicit command after -- in a fresh copy of the base plus selected
edits. Supply an executable and separate arguments. No shell is added.

  --review FILE   Dashboard decisions JSON for this exact snapshot (required)
  --base REF      Use the same local revision as the dashboard (default HEAD)
  --allow PATH    Limit diagnosis to listed files or directories (repeatable)
  --diagnose      Look for omitted changes that help the failing selection
  --timeout MS    Per direct child, 100 to 600000 milliseconds (default 30000)
  --max-trials N  Limit command runs to 1 through 32 (default 8)
  --format TYPE   Print text (default) or JSON
  --out FILE      Also save new verification JSON for import into the dashboard

${diagnoseWarning}
Decisions do not save --allow. Repeat the same paths to block diagnosis when
the full patch includes out-of-scope edits. The accepted selection still runs.
Unavailable files also prevent diagnosis. The child process output is hidden.
${warning}
Exit 0 means the selection passed, 1 means it failed, and 2 means the result
is unresolved or the input was invalid. Suggestions never change decisions.`;

const printable = text => String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?');

function integer(value, name, min, max) {
  if (!/^[1-9]\d*$/u.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error('Use ' + name + ' with an integer from ' + min + ' to ' + max + '.');
  }
  return Number(value);
}

function readReview(path) {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) {
    throw new Error('Expected a dashboard decisions JSON file up to 64 MiB.');
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
}

function terminal(report, result) {
  const lines = [
    'AI Change Reviewer  /  Accepted selection  /  ' + result.status.toUpperCase(),
    'Snapshot ' + result.fingerprint.slice(0, 12) + '    Accepted changes ' + result.acceptedIds.length,
    '', printable(result.detail), '',
  ];
  for (const trial of result.trials) {
    lines.push('  ' + trial.kind.padEnd(14) + trial.status.toUpperCase().padEnd(13) +
      'exit ' + (trial.exitCode ?? 'unavailable') + '    ' + trial.durationMs + ' ms' +
      (trial.ids.length ? '    +' + trial.ids.length + (trial.ids.length === 1 ? ' change' : ' changes') : '') +
      (trial.reason ? '    ' + printable(trial.reason) : ''));
  }
  if (result.suggestedIds.length) {
    const suggested = new Set(result.suggestedIds);
    lines.push('', 'REVIEW THESE ADDITIONAL CHANGES');
    for (const file of report.files) {
      const path = printable(file.path);
      if (suggested.has(file.id)) lines.push('  ' + path + '  [' + file.id + ']');
      file.hunks.forEach((hunk, index) => {
        if (!suggested.has(hunk.id)) return;
        const first = hunk.rows.find(row => row.type !== 'context');
        const location = first.newNo ? 'line ' + first.newNo + ' in After' : 'line ' + first.oldNo + ' in Before';
        lines.push('  ' + path + '  /  hunk ' + (index + 1) + '  /  ' + location + '  [' + hunk.id + ']');
      });
    }
    lines.push('', 'Your decisions are unchanged. Review the suggestions and verify again.');
  }
  return lines.join('\n') + '\n';
}

export async function runVerify(args) {
  const split = args.indexOf('--');
  const string = { type: 'string' };
  const { values } = parseArgs({
    args: split < 0 ? args : args.slice(0, split),
    options: {
      help: { type: 'boolean', short: 'h' }, review: string, base: string, diagnose: { type: 'boolean' },
      allow: { type: 'string', multiple: true }, timeout: string, 'max-trials': string, format: string, out: string,
    },
  });
  if (values.help) return console.log(help);
  const argv = split < 0 ? [] : args.slice(split + 1);
  if (!values.review?.trim() || !argv[0]?.trim()) {
    throw new Error('Use acr verify --review FILE -- COMMAND. See acr verify --help.');
  }
  const { base = 'HEAD', diagnose = false, format = 'text', out } = values;
  if (!['text', 'json'].includes(format)) throw new Error('Use --format text or json.');
  const timeoutMs = integer(values.timeout ?? '30000', '--timeout', 100, 600000);
  const maxTrials = integer(values['max-trials'] ?? '8', '--max-trials', 1, 32);
  if (out !== undefined) {
    if (!out.trim() || lstatSync(out, { throwIfNoEntry: false })) throw new Error('Choose a new file for --out.');
    if (!statSync(dirname(out)).isDirectory()) throw new Error('Choose an existing folder for --out.');
    accessSync(dirname(out), constants.W_OK);
  }
  const root = process.cwd();
  const reviewJSON = readReview(values.review);
  const report = decide(inspectDashboard(root, base), [], values.allow);
  if (diagnose) console.error(diagnoseWarning);
  console.error(warning);
  let result = await verifySelection(root, report, reviewJSON, argv, { diagnose, timeoutMs, maxTrials });

  // The selected command has the user's permissions. Even from a temporary
  // folder it can change the source checkout or move the requested base ref.
  let current;
  try { current = inspectDashboard(root, base).fingerprint; }
  catch { /* An unreadable checkout cannot confirm a current result. */ }
  if (current !== report.fingerprint) {
    result = { ...result, status: 'unresolved', suggestedIds: [],
      detail: 'The original checkout changed or could not be read again. Regenerate the dashboard and verify a fresh selection.' };
  }
  const json = JSON.stringify(result, null, 2) + '\n';
  if (out !== undefined) writeFileSync(out, json, { flag: 'wx', mode: 0o600 });
  if (format === 'json') process.stdout.write(json);
  else {
    process.stdout.write(terminal(report, result));
    if (out !== undefined) {
      console.log('\nSaved ' + printable(out));
      console.log('In the dashboard, choose Verify selection, then Load verification.');
    }
  }
  process.exitCode = result.status === 'passed' ? 0 : result.status === 'failed' ? 1 : 2;
}
