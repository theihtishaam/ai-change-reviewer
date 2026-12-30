import { accessSync, constants, lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { parseRecord } from './replay-json.mjs';
import { protect, protectDemo } from './protect.mjs';

const usage = `AI Change Reviewer  /  Test protection

  acr protect --demo [--format json] [--out ../demo.json]
  acr protect --base main --a change --case ../case.json --trust-edits -- node probe.mjs
  acr protect --base main --a left --b right --case ../case.json --trust-edits -- node probe.mjs

Use committed references from a Git root. The two-branch form requires a
single merge base and Git 2.38+. Uncommitted edits are not included.

  --case FILE       UTF-8 JSON with requirement, fault, expected and wrong
  --allow PATH      Limit changed paths to these files or directories (repeatable)
  --timeout MS      Per direct process, 100 to 120000 ms (default 15000)
  --out FILE        Write new JSON evidence outside the project
  --format TYPE     text or json

The probe receives two extra arguments: input and output JSON paths.
See docs/protect.md for the runner, unit conversion and changed requirement.
--trust-edits runs committed test code with your privileges and environment.
Temporary copies are not a sandbox. No code runs on behalf of a model.
Exit 0 for protection observed, 1 for loss, 2 for unresolved or invalid.
The demo exits 0 when it demonstrates combined loss.`;

function summary(result) {
  const lines = ['Test protection  /  ' + result.verdict.toUpperCase() + (result.demo ? '  /  synthetic example' : ''),
    result.requirement, 'Replay: ' + result.fault, '', 'Version       Normal           Fault            Catching checks'];
  for (const row of result.variants) {
    lines.push(row.label.padEnd(14) + row.normal.padEnd(17) + row.fault.padEnd(17) +
      (row.caughtBy.join(', ') || (row.fault === 'missed' ? 'none' : 'unknown')));
    if (row.files.length) lines.push('  Changed: ' + row.files.join(', '));
  }
  lines.push('', result.detail, ...result.remedies, '', result.runs + ' observations. This evidence applies to the declared case only.');
  return lines.map(s => s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?')).join('\n');
}

function loadCase(path) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 262144) throw Error('Use a regular case file no larger than 256 KiB.');
  return parseRecord(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path)));
}

function checkOutput(path, demo) {
  if (!path.trim() || lstatSync(path, { throwIfNoEntry: false })) throw Error('Choose a new output file.');
  const parent = realpathSync.native(dirname(path));
  if (!statSync(parent).isDirectory()) throw Error('Choose an existing output directory.');
  accessSync(parent, constants.W_OK);
  const rel = relative(realpathSync.native(process.cwd()), parent);
  if (!demo && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) {
    throw Error('Write the protection report outside the project.');
  }
}

export async function runProtect(args) {
  const sepAt = args.indexOf('--');
  const str = { type: 'string' }, flag = { type: 'boolean' };
  const { values: options, tokens } = parseArgs({
    args: sepAt < 0 ? args : args.slice(0, sepAt),
    tokens: true,
    options: {
      help: { ...flag, short: 'h' }, demo: flag, json: flag, format: str, out: str, timeout: str,
      'trust-edits': flag, case: str, base: str, a: str, b: str, allow: { ...str, multiple: true },
    },
  });
  if (!args.length || options.help) {
    console.log(usage);
    return 0;
  }
  const names = tokens.filter(t => t.kind === 'option' && t.name !== 'allow').map(t => t.name);
  if (new Set(names).size !== names.length) throw Error('Only --allow may be repeated.');
  if ((options.json && options.format !== undefined) || !['text', 'json'].includes(options.format ?? 'text')) {
    throw Error('Choose --format text or --format json.');
  }
  const timeoutMs = Number(options.timeout ?? 15000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw Error('Use a timeout of 100 to 120000 ms.');
  if (options.out !== undefined) checkOutput(options.out, options.demo);
  let result;
  if (options.demo) {
    if (sepAt !== -1 || ['base', 'a', 'b', 'trust-edits', 'case', 'allow'].some(k => options[k] !== undefined)) {
      throw Error('Run --demo without external inputs, commands or revisions.');
    }
    result = await protectDemo({ timeoutMs });
  } else {
    if (!options.base || !options.a || !options.case || !options['trust-edits'] || sepAt < 0 || !args[sepAt + 1]) {
      throw Error('Supply --base, --a, --case, --trust-edits and a probe after --. See acr protect --help.');
    }
    const spec = loadCase(options.case);
    console.error('Executing trusted committed revisions, excluding local edits. Copies retain account and network access.');
    result = await protect({
      root: process.cwd(), base: options.base, a: options.a, b: options.b, allow: options.allow,
      spec, argv: args.slice(sepAt + 1), timeoutMs, trustEdits: true,
    });
  }
  const json = JSON.stringify(result, null, 2) + '\n';
  if (options.out !== undefined) writeFileSync(options.out, json, { flag: 'wx', mode: 0o600 });
  if (options.format === 'json' || options.json) process.stdout.write(json);
  else console.log(summary(result));
  if (options.demo) return result.verdict === 'combined-loss' ? 0 : 2;
  if (result.verdict === 'inconclusive') return 2;
  return ['combined-loss', 'protection-lost'].includes(result.verdict) ? 1 : 0;
}
