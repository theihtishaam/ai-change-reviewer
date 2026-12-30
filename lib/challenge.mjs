import { spawnSync } from 'node:child_process';
import {
  lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { observe, prepare } from './challenge-db.mjs';
import { renderChallenge } from './challenge-report.mjs';

const help = `AI Change Reviewer    /    Save challenge

  acr challenge --demo
  acr challenge --schema init.sql --table notes --key ref --field body -- node save-test.mjs
  acr challenge --schema init.sql --table notes --key ref --field body --compare -- node old.mjs --vs node new.mjs

The same trusted command runs twice per scenario. Each invocation gets a fresh
SQLite database in ACR_DB. Insert exactly one row with a nonempty text key and
text field into an initially empty table. Keep it until the command exits.
After a healthy baseline the reviewer drops the write, moves it to another key
or changes its value. A new read-only connection checks what actually persisted.

  --db-env NAME    Also set this test database path variable, e.g. TEST_DB_PATH
  --compare        Run two explicit commands separated by --vs on the same schema
  --timeout MS     Per invocation, 100 to 120000 milliseconds (default 15000)
  --format FORMAT  text, html, markdown or json
  --out FILE       Create a new report without overwriting an existing file

Use trusted schema SQL and a test isolated from real services. There is no sandbox.
Child output is suppressed. Normal review never starts a challenge.
Exit 0 = faults rejected or demo reproduced, 1 = missed, 2 = inconclusive or invalid.`;

const example = fileURLToPath(new URL('./challenge-example.mjs', import.meta.url));
const faults = ['control', 'drop', 'wrong-key', 'wrong-value'];
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u;
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const identity = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const unknown = (reason, exitCode = null) => ({
  exitCode, verified: false, rows: null, keyMatches: null, exactMatches: null, reason,
});

// Never reuse a database. A child may replace a file or an entire directory.
// Do not inspect or recursively remove a substituted directory.
function trial({ schema, target, dbEnv, timeout }, argv, fault) {
  const root = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(root, 'acr-challenge-'));
  const created = identity(dir);
  const owned = () => dirname(dir) === root && same(created, identity(dir)) && realpathSync.native(dir) === dir;
  try {
    const file = join(dir, 'trial.sqlite');
    writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
    const original = identity(file);
    try {
      prepare(file, schema, target, fault);
    } catch {
      throw new Error('Cannot prepare the empty SQLite fixture. Check the schema, table, key and field.');
    }
    const env = { ...process.env };
    // Avoid two differently cased instances of a path variable on Windows.
    if (process.platform === 'win32') {
      for (const name of Object.keys(env)) {
        if (['ACR_DB', dbEnv.toUpperCase()].includes(name.toUpperCase())) delete env[name];
      }
    }
    env.ACR_DB = file;
    env[dbEnv] = file;
    const child = spawnSync(argv[0], argv.slice(1), {
      env, shell: false, windowsHide: true, stdio: 'ignore', timeout, killSignal: 'SIGKILL',
    });
    if (child.error?.code === 'ETIMEDOUT') return unknown('The test timed out.');
    if (child.error || child.status === null || child.signal) return unknown('The command did not finish normally.');
    const current = owned() && identity(file);
    if (!same(original, current) || !current.isFile() || current.nlink !== 1n) {
      return unknown('The test removed or replaced the fixture.', child.status);
    }
    try {
      return { exitCode: child.status, ...observe(file, target, fault) };
    } catch {
      return unknown('Could not verify the stored row.', child.status);
    }
  } finally {
    if (!owned()) throw new Error('The test moved the temporary folder. Cleanup stopped.');
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}

function classify(fault, trials) {
  if (trials.length !== 2 || trials.some(t => !t.verified || !Number.isInteger(t.exitCode)) ||
      trials[0].exitCode !== trials[1].exitCode) return 'inconclusive';
  const passed = trials[0].exitCode === 0;
  if (fault === 'control') return passed ? 'passed' : 'inconclusive';
  return passed ? 'missed' : 'rejected';
}

function run(options, label, argv) {
  const cases = [];
  for (const fault of faults) {
    const trials = [trial(options, argv, fault), trial(options, argv, fault)];
    const status = classify(fault, trials);
    cases.push({ fault, status, trials });
    if (fault === 'control' && status !== 'passed') break;
  }
  const statuses = cases.map(c => c.status);
  const verdict = statuses.includes('inconclusive') ? 'inconclusive' :
    statuses.includes('missed') ? 'missed' : 'rejected';
  return { label, verdict, cases };
}

// Only compare results observed under the same schema and verified fault.
// A control failure leaves the corresponding fault trials unavailable.
function compare(original, proposed) {
  const result = { newlyMissed: [], newlyRejected: [], uncertain: [] };
  for (const fault of faults.slice(1)) {
    const before = original.cases.find(c => c.fault === fault)?.status;
    const after = proposed.cases.find(c => c.fault === fault)?.status;
    if (!before || !after || before === 'inconclusive' || after === 'inconclusive') {
      result.uncertain.push(fault);
    } else if (before !== after) {
      result[after === 'missed' ? 'newlyMissed' : 'newlyRejected'].push(fault);
    }
  }
  return result;
}

function execute(values, argv) {
  const { demo = false } = values;
  const options = optionsFor(values, argv);
  const target = options.target;
  if (demo) {
    const runs = [
      run(options, 'Response only', [process.execPath, example, 'response']),
      run(options, 'Read after save', [process.execPath, example, 'readback']),
    ];
    const reproduced = runs[0].cases.filter(c => c.status === 'missed').length === 3 &&
      runs[1].cases.filter(c => c.status === 'rejected').length === 3;
    return { demo, verdict: reproduced ? 'demonstrated' : 'inconclusive', target, runs };
  }
  if (values.compare) {
    const split = argv.indexOf('--vs');
    if (split < 1 || !argv[split + 1]?.trim() || split !== argv.lastIndexOf('--vs')) {
      throw new Error('Provide two explicit commands with --compare -- COMMAND --vs COMMAND.');
    }
    const runs = [
      run(options, 'Original test', argv.slice(0, split)),
      run(options, 'Proposed test', argv.slice(split + 1)),
    ];
    const comparison = compare(...runs);
    const verdict = comparison.uncertain.length ? 'inconclusive' : runs[1].verdict;
    return { demo, verdict, target, runs, comparison };
  }
  const selected = run(options, 'Selected test', argv);
  return { demo, verdict: selected.verdict, target, runs: [selected] };
}

function optionsFor(values, argv) {
  const { demo, schema, table, key, field, timeout = '15000', 'db-env': dbEnv = 'ACR_DB' } = values;
  if (!/^[1-9][0-9]{2,5}$/u.test(timeout) || Number(timeout) > 120000) {
    throw new Error('Use --timeout with an integer from 100 to 120000 milliseconds.');
  }
  if (demo) {
    if (argv || values.compare || [schema, table, key, field, values['db-env']].some(v => v !== undefined)) {
      throw new Error('The demo uses only its own fixture and command.');
    }
    return {
      schema: 'CREATE TABLE notes (ref TEXT PRIMARY KEY, body TEXT NOT NULL);',
      target: { table: 'notes', key: 'ref', field: 'body' }, dbEnv, timeout: Number(timeout),
    };
  }
  if (!argv?.[0]?.trim() || !schema || ![table, key, field].every(s => s && identifier.test(s)) ||
      key.toLowerCase() === field.toLowerCase()) {
    throw new Error('Use --schema FILE --table NAME --key COLUMN --field COLUMN -- COMMAND. See acr challenge --help.');
  }
  if (!identifier.test(dbEnv) || !/(?:^|_)(?:DB|DATABASE|SQLITE)(?:_PATH|_FILE)?$/iu.test(dbEnv)) {
    throw new Error('Use a database path variable such as TEST_DB_PATH for --db-env.');
  }
  const stat = statSync(schema);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Expected a trusted SQL file up to 1 MiB.');
  return { schema: readFileSync(schema, 'utf8'), target: { table, key, field }, dbEnv, timeout: Number(timeout) };
}

export function runChallenge(args) {
  const split = args.indexOf('--');
  const string = { type: 'string' };
  const { values } = parseArgs({
    args: split < 0 ? args : args.slice(0, split),
    options: {
      help: { type: 'boolean', short: 'h' }, demo: { type: 'boolean' }, compare: { type: 'boolean' },
      schema: string, table: string, key: string, field: string, timeout: string,
      'db-env': string, format: string, out: string,
    },
  });
  if (values.help) return console.log(help);
  const { format = 'text', out } = values;
  if (!['text', 'html', 'markdown', 'json'].includes(format)) throw new Error('Unsupported challenge report format.');
  if (out !== undefined && (!out || identity(out))) throw new Error('Choose a new report path for --out.');
  const argv = split < 0 ? null : args.slice(split + 1);
  const report = execute(values, argv);
  const { verdict } = report;
  const content = renderChallenge(report, format);
  if (out !== undefined) {
    writeFileSync(out, content, { flag: 'wx', mode: 0o600 });
    console.log('Created challenge report | ' + verdict);
  } else process.stdout.write(content);
  process.exitCode = verdict === 'inconclusive' ? 2 : verdict === 'missed' ? 1 : 0;
}
