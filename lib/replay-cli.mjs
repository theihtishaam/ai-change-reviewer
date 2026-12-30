import { accessSync, constants, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { dashboardHtml } from './dashboard.mjs';
import { decide } from './decision.mjs';
import { inspectDashboard } from './review.mjs';
import { replay } from './replay.mjs';
import { parseRecord } from './replay-json.mjs';
import { examples, withExample } from './replay-examples.mjs';

const usage = [
  'AI Change Reviewer  /  Bug Replay',
  '',
  '  acr replay --demo invoice --dashboard ../invoice.html',
  '  acr replay --demo api --format json',
  '  acr replay --review ../decisions.json --case ../case.json --code f2h2 --test f1h1 --trust-edits --out ../replay.json -- node output.mjs "{record}" --check node check.test.mjs "{record}"',
  '  acr replay --review ../decisions.json --case ../save.json --code f1h2 --test f2h1 --trust-edits -- node save.test.mjs "{db}"',
  '',
  'Run from the Git root. Choose two omitted hunk IDs from an exported review.',
  'JSON case: {"kind":"json","expected":3300}. Write UTF-8 JSON into the',
  'provided file, exit 0. The checker reads a fresh record and exits 0 for',
  'accept, 1 for rejection, any other code for setup errors. Never edit its input.',
  'SQLite case: kind "sqlite", schema, table, key, field, expectedKey, expectedValue.',
  'Use one committed insert with text key and value into an empty scratch table.',
  '',
  '  --demo NAME       Run an isolated bundled example: ' + examples.join(', '),
  '  --out FILE        Save new dashboard evidence JSON without values or logs',
  '  --dashboard FILE  Save new private review HTML including source and decisions',
  '  --base REF        Match the review base (default HEAD)',
  '  --allow PATH      Repeat the dashboard scope for each path or directory',
  '  --timeout MS      Direct command timeout, 100 to 120000 (default 15000)',
  '  --format TYPE     text or json',
  '',
  'Up to 16 observations per pair. JSON uses two commands per observation.',
  '--trust-edits runs selected edits AND the named pending or rejected edits.',
  'Use trusted code, test commands and schema SQL. Temporary copies are not a sandbox.',
  'Keep output outside the project. Exit 1 means lost protection, 0 means no loss',
  'shown for this replay, 2 means unresolved or invalid. Demo success exits 0.',
].join('\n');
const clean = text => text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?');
const summaries = {
  invoice: 'The $3 coupon should bring the total to $33. Both edits pass together. When the $36 charge returns, only the original test catches it.',
  permissions: 'A viewer got write access. The source fix restores read-only access, but the revised test checks only that the viewer can read.',
  api: 'The response still says 200, but book A12 has disappeared. The revised test checks only the status code.',
  sqlite: 'Level 1 was saved instead of level 12. The fix restores level 12, but the revised test accepts any positive level.',
};

function read(file, limit) {
  const info = statSync(file);
  if (!info.isFile() || info.size > limit) throw Error('Invalid replay input file or size.');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
}
function checkOutputs(names) {
  const used = new Set();
  for (const name of names.filter(n => n !== undefined)) {
    if (!name.trim() || lstatSync(name, { throwIfNoEntry: false })) throw Error('Choose new files for replay output.');
    const parent = realpathSync.native(dirname(name));
    if (!statSync(parent).isDirectory()) throw Error('Choose an existing output directory.');
    accessSync(parent, constants.W_OK);
    const key = join(parent, basename(name)).toLowerCase();
    if (used.has(key)) throw Error('Choose different files for JSON and dashboard output.');
    used.add(key);
  }
}
function describe(data) {
  const text = ['Bug Replay  /  ' + data.kind + '  /  ' + data.verdict.toUpperCase(), data.detail, ''];
  for (const [label, item] of [['Code', data.code], ['Test', data.test]]) {
    text.push(label + '   ' + item.id + '  ' + clean(item.path) + '  ' + item.side + ' line ' + item.line);
  }
  text.push('', 'Changes       Condition    Check exits   Observed results');
  for (let i = 0; i < data.trials.length; i += 2) {
    const pair = data.trials.slice(i, i + 2);
    text.push(pair[0].variant.padEnd(14) + pair[0].mode.padEnd(13) +
      pair.map(t => t.exitCode ?? '?').join(', ').padEnd(14) + pair.map(t => t.stored).join(', '));
  }
  text.push('', 'Review decisions are unchanged. Verify the final selection separately.');
  return text.join('\n');
}

function input(values, args, timeoutMs) {
  if (!values['trust-edits'] || !args.length || !values.review || !values.case || !values.code || !values.test) {
    throw Error('Missing command, review, case, IDs or explicit --trust-edits. See acr replay --help.');
  }
  const spec = parseRecord(read(values.case, 256 * 1024));
  const split = args.indexOf('--check');
  if (spec?.kind === 'json') {
    if (!Object.hasOwn(spec, 'expected') || Object.keys(spec).length !== 2 ||
        split < 1 || split !== args.lastIndexOf('--check') || !args[split + 1]) {
      throw Error('Use a case with kind and expected, and separate the two commands with --check.');
    }
  } else {
    const keys = ['schema','table','key','field','expectedKey','expectedValue'];
    if (!spec || keys.some(k => typeof spec[k] !== 'string') || split !== -1 ||
        Object.keys(spec).length !== keys.length + (spec.kind === 'sqlite' ? 1 : 0)) {
      throw Error('Use a JSON or SQLite case as documented in acr replay --help.');
    }
  }
  return { ...spec, root: process.cwd(), base: values.base ?? 'HEAD', allow: values.allow,
    reviewJSON: read(values.review, 64 * 1024 * 1024), codeId: values.code, testId: values.test, timeoutMs,
    argv: split < 0 ? args : args.slice(0, split), checkArgv: split < 0 ? undefined : args.slice(split + 1) };
}

export async function runReplay(args) {
  const sep = args.indexOf('--');
  const str = { type: 'string' }, flag = { type: 'boolean' };
  const { values } = parseArgs({ args: sep === -1 ? args : args.slice(0, sep), options: {
    review: str, case: str, code: str, test: str, base: str, timeout: str, 'trust-edits': flag, json: flag,
    format: str, out: str, dashboard: str, allow: { type: 'string', multiple: true }, demo: str, help: { ...flag, short: 'h' },
  } });
  if (values.help || !args.length) return console.log(usage);
  if ((values.format !== undefined && !['text','json'].includes(values.format)) || (values.json && values.format)) {
    throw Error('Choose --format text or --format json.');
  }
  const timeoutMs = Number(values.timeout ?? 15000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw Error('Use a timeout of 100 to 120000 ms.');
  checkOutputs([values.out, values.dashboard]);
  const demo = values.demo !== undefined;
  async function execute(options, source) {
    const result = await replay({ ...options, timeoutMs });
    const json = JSON.stringify(result, null, 2) + '\n';
    if (values.dashboard) {
      const report = decide(source ?? inspectDashboard(options.root, options.base), [], options.allow, demo);
      if (demo) report.exampleSummary = summaries[values.demo];
      const page = dashboardHtml(report, { replay: result, reviewJSON: options.reviewJSON });
      writeFileSync(values.dashboard, page, { flag: 'wx', mode: 0o600 });
      console.error('Private dashboard with source and decisions  ' + pathToFileURL(values.dashboard).href);
    }
    if (values.out) writeFileSync(values.out, json, { flag: 'wx', mode: 0o600 });
    if (values.json || values.format === 'json') process.stdout.write(json);
    else console.log((demo ? 'Bundled example  /  ' + values.demo + '\n' +
      (result.verdict === 'protection-lost' ? summaries[values.demo] + '\n' : '') : '') + describe(result));
    process.exitCode = demo ? (result.verdict === 'protection-lost' ? 0 : 2) :
      { 'no-loss-shown': 0, 'protection-lost': 1, inconclusive: 2 }[result.verdict];
  }
  if (demo) {
    if (sep !== -1 || ['review','case','code','test','allow','base','trust-edits'].some(k => values[k] !== undefined)) {
      throw Error('Use --demo with a bundled name and no external commands, edits or inputs.');
    }
    return withExample(values.demo, ({ options, report }) => execute(options, report));
  }
  const options = input(values, sep < 0 ? [] : args.slice(sep + 1), timeoutMs);
  console.error('Running the selected and named omitted edits. Temporary copies have access to your account and network.');
  await execute(options);
}
