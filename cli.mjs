#!/usr/bin/env node
import { writeFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { inspect } from './lib/review.mjs';
import { runCheck } from './lib/evidence.mjs';
import { demo, review } from './lib/decision.mjs';
import { html, markdown } from './lib/report.mjs';

// Keep SQLite out of ordinary review, including on earlier Node 22 releases.
const wantsChallenge = process.argv[2] === 'challenge';
const canChallenge = wantsChallenge && typeof process.getBuiltinModule === 'function' &&
  Boolean(process.getBuiltinModule('node:sqlite'));
const challenge = canChallenge ? await import('./lib/challenge.mjs') : null;

const help = `AI Change Reviewer    •    local Git review, no account required

  acr demo                              Inspect an illustrative report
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

Run review and check at the repository root. Review reads files locally.
Only check and challenge execute commands. Use trusted projects and tests only.
Exit zero does not prove coverage.`;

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
  if (command === 'challenge') {
    if (!challenge) throw new Error('Challenge requires Node.js 22.13+ with node:sqlite enabled.');
    return challenge.runChallenge(args);
  }
  if (!['review', 'demo', 'check'].includes(command)) throw new Error('Use acr review, acr demo, acr check or acr challenge. See acr --help.');
  const run = command === 'check', delimiter = args.indexOf('--');
  if (run && delimiter < 0) throw new Error('Specify a check name and an explicit command after --.');
  const { values, positionals } = parseArgs({
    args: run ? args.slice(0, delimiter) : args, allowPositionals: run,
    options: { help: { type: 'boolean', short: 'h' }, base: { type: 'string', default: 'HEAD' },
      ...(!run && { format: { type: 'string', default: 'text' }, out: { type: 'string' }, strict: { type: 'boolean' },
        allow: { type: 'string', multiple: true }, require: { type: 'string', multiple: true } }) },
  });
  if (values.help) return console.log(help);
  const cwd = process.cwd();
  if (run) {
    if (positionals.length !== 1) throw new Error('Name one check, e.g. acr check unit -- node --test');
    const result = await runCheck(cwd, positionals[0], args.slice(delimiter + 1), () => inspect(cwd, values.base));
    console.log('Check ' + result.name + ' | ' + result.status + ' | exit ' + (result.exitCode ?? 'unavailable') + ' | ' + result.durationMs + ' ms');
    if (result.status !== 'passed') process.exitCode = 1;
    return;
  }
  if (command === 'demo' && (values.require || values.allow || values.base !== 'HEAD')) throw new Error('Use review to analyse your own files.');
  const report = command === 'demo' ? demo() : review(cwd, values);
  const formats = new Map([['html', html], ['markdown', markdown], ['text', terminal], ['json', data => JSON.stringify(data, null, 2) + '\n']]);
  const render = formats.get(values.format);
  if (!render) throw new Error('Use --format text, markdown, html or json.');
  const content = render(report);
  if (values.out !== undefined) {
    writeFileSync(values.out, content, { flag: 'wx', mode: 0o600 });
    console.log('Created ' + printable(values.out) + ' | ' + report.verdict);
  } else process.stdout.write(content);
  if (values.strict && (report.verdict === 'blocked' || (report.files.length && !report.checks.length))) process.exitCode = 1;
}
main(process.argv.slice(2)).catch(error => {
  console.error('acr: ' + printable(error.message));
  process.exitCode = 2;
});
