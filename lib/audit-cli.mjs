import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { tally } from './audit-report.mjs';
import { auditCheckout, auditDemo, parsePolicy, sha } from './audit-run.mjs';

const help = `acr audit    Check which tests actually ran on a Git tree

  acr audit --demo [--format json]
  acr audit --trust [--staged] [--out ../run.json] -- node --test --test-reporter=tap
  acr audit --trust --baseline ../run.json --report result.xml -- pytest --junitxml=result.xml
  acr audit --sign ../run.json --key PRIVATE.pem --out ../run.sig
  acr audit --verify ../run.json --key PUBLIC.pem --signature ../run.sig

  --trust           Execute trusted code in a fresh copy. Local mode is not a sandbox.
  --staged          Test the exact index instead of HEAD. Unstaged edits stay out.
  --expect ID       Require this full HEAD commit ID. Valid on run, sign and verify.
  --expect-tree ID  Require this full tree ID, including for staged approvals.
  --policy PATH     Enforce a trusted JSON policy. See docs/audit.md.
  --baseline PATH   Compare with a trusted passing audit outside the reviewer's control.
  --report PATH     Read a new relative UTF-8 JUnit XML or TRX file instead of stdout.
  --docker IMAGE    Run a local Linux image with restricted permissions, stdout only.
  --timeout MS      Limit the direct child (default 120000, range 100 to 600000).
  --format json     Return machine-readable evidence. --out creates a new JSON file.
  --key PATH        Ed25519 PEM for separate approval steps. Never pass keys to tests.

Only regular Git files are copied. No dependency install. Child output is private.
The demo succeeds when it reproduces a blocked run. Otherwise 0 passed, 1 blocked,
2 inconclusive, invalid input or failed approval. Use --help for this summary.`;

function requireValue(ok, message) {
  if (!ok) throw Error(message);
}

function read(path, limit = 16 * 1024 * 1024) {
  const stat = lstatSync(path);
  requireValue(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Expected a bounded, regular, nonempty file.');
  return readFileSync(path);
}

function json(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('Expected UTF-8 JSON input.'); }
}

const id = object => typeof object === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(object);
const write = (path, data) => writeFileSync(path, data, { flag: 'wx', mode: 0o600 });

function passing(bytes, options = {}) {
  const r = json(bytes);
  requireValue(r?.schema === 'acr.audit.v1' && r.status === 'passed' && r.demo === false &&
    ['head','staged'].includes(r.scope) && ['local','docker'].includes(r.executor) &&
    [r.commit, r.tree, r.indexTree].every(id) && r.tree === r.indexTree && r.exitCode === 0 &&
    Array.isArray(r.issues) && !r.issues.length && /^[a-f0-9]{64}$/.test(r.commandHash) &&
    r.configs && Object.getPrototypeOf(r.configs) === Object.prototype && Object.values(r.configs).every(id) &&
    Array.isArray(r.tests) && r.tests.length <= 50000 && isDeepStrictEqual(tally(r.tests), r.counts),
    'A consistent, passing, non-demo audit is required.');
  const policy = parsePolicy(r.policy);
  const passed = new Set(r.tests.filter(t => t.status === 'passed').map(t => t.id));
  requireValue(isDeepStrictEqual(r.policy, policy) && r.counts.failed === 0 && r.counts.passed >= policy.minPassed &&
    r.counts.skipped <= policy.maxSkipped && policy.requiredTests.every(name => passed.has(name)) &&
    (!policy.requireDocker || (r.executor === 'docker' && /@sha256:[\da-f]{64}$/.test(r.image))) && (!policy.requireBaseline || /^[a-f0-9]{64}$/.test(r.baselineHash)) &&
    (policy.allowConfigChanges || r.configChanges?.length === 0) && (policy.allowMissing || r.missing?.length === 0) &&
    (policy.allowCommandChanges || r.commandChanged === false), 'Recorded status conflicts with policy or results.');
  if (options.expect) requireValue(r.scope === 'head' && options.expect === r.commit, 'Approval commit mismatch.');
  if (options['expect-tree']) requireValue(options['expect-tree'] === r.tree, 'Approval tree mismatch.');
  if (options.policy) requireValue(isDeepStrictEqual(policy, parsePolicy(json(read(options.policy, 65536)))), 'Approval policy mismatch.');
  return r;
}

function approval(opts) {
  const signing = Boolean(opts.sign);
  requireValue(opts.key && (signing ? opts.out : opts.signature), 'Specify --key and either --out (sign) or --signature (verify).');
  const bytes = read(opts.sign || opts.verify);
  const payload = Buffer.concat([Buffer.from('acr.audit.approval.v1\0'), bytes]);
  const pem = read(opts.key, 16384).toString('utf8');
  if (!signing) {
    requireValue(pem.startsWith('-----BEGIN PUBLIC KEY-----'), 'Use an Ed25519 public PEM to verify.');
    const key = createPublicKey(pem);
    requireValue(key.asymmetricKeyType === 'ed25519' && verify(null, payload, key, read(opts.signature, 128)),
      'Invalid audit signature.');
  }
  const r = passing(bytes, opts);
  if (signing) {
    requireValue(pem.startsWith('-----BEGIN PRIVATE KEY-----'), 'Use an Ed25519 PKCS#8 private PEM to sign.');
    const key = createPrivateKey(pem);
    requireValue(key.asymmetricKeyType === 'ed25519', 'Use an Ed25519 signing key.');
    write(opts.out, sign(null, payload, key));
  }
  console.log((signing ? 'Signed' : 'Verified') + ' | ' + r.scope + ' | ' + r.commit + ' | tree ' + r.tree);
  return 0;
}

function display(r, opts) {
  const data = JSON.stringify(r) + '\n';
  requireValue(Buffer.byteLength(data) <= 16 * 1024 * 1024, 'Audit exceeds 16 MiB. Run smaller suites.');
  if (opts.out) write(opts.out, data);
  if (opts.format === 'json') return process.stdout.write(data);
  const { total, passed, failed, skipped } = r.counts;
  console.log([
    'Audit' + (r.demo ? ' demo' : '') + ' | ' + r.status.toUpperCase() + ' | ' + r.executor,
    ...(r.demo ? ['The command returned zero after a test was skipped and another disappeared.'] :
      [r.scope + ' | ' + r.commit + ' | tree ' + r.tree]),
    total + ' tests | ' + passed + ' passed | ' + failed + ' failed | ' + skipped + ' skipped',
    ...r.issues.map(item => item.code + ' | ' + item.message),
    ...r.missing.slice(0, 10).map(name => 'No longer passing | ' + name),
    ...r.required.slice(0, 10).map(name => 'Required | ' + name),
    ...r.configChanges.slice(0, 10).map(name => 'Config | ' + name),
    ...(opts.out ? ['Wrote private audit JSON.'] : []),
  ].join('\n'));
}

export async function runAudit(args) {
  const split = args.indexOf('--');
  const str = { type: 'string' }, flag = { type: 'boolean' };
  const { values: opts, tokens } = parseArgs({ tokens: true, args: split < 0 ? args : args.slice(0, split), options: {
    help: { type: 'boolean', short: 'h' }, demo: flag, trust: flag, staged: flag, baseline: str, policy: str,
    docker: str, expect: str, 'expect-tree': str, sign: str, verify: str, key: str, signature: str,
    report: str, timeout: str, out: str, format: str,
  } });
  if (opts.help) { console.log(help); return 0; }
  requireValue(tokens.length === Object.keys(opts).length, 'Use each audit option once.');
  const allowed = opts.sign ? ['sign','key','out','expect','expect-tree','policy'] :
    opts.verify ? ['verify','key','signature','expect','expect-tree','policy'] :
    opts.demo ? ['demo','format','out'] :
    ['trust','staged','baseline','policy','expect','expect-tree','report','docker','timeout','out','format'];
  requireValue(Object.entries(opts).every(([key, value]) => allowed.includes(key) && value !== '') &&
    [undefined,'json','text'].includes(opts.format) && (!(opts.sign || opts.verify || opts.demo) || split < 0),
    'Unsupported options for this audit mode. See acr audit --help.');
  if (opts.sign || opts.verify) return approval(opts);
  if (opts.demo) {
    const result = auditDemo();
    display(result, opts);
    return result.status === 'blocked' && result.exitCode === 0 && result.missing.length === 2 ? 0 : 2;
  }
  requireValue(opts.trust && split >= 0 && args[split + 1]?.trim(), 'Use --trust and provide trusted executable arguments after --.');
  const timeout = Number(opts.timeout ?? 120000);
  requireValue(Number.isSafeInteger(timeout) && timeout >= 100 && timeout <= 600000, 'Use a timeout from 100 to 600000 ms.');
  const policy = parsePolicy(opts.policy ? json(read(opts.policy, 65536)) : undefined);
  const bytes = opts.baseline && read(opts.baseline);
  const result = auditCheckout(process.cwd(), {
    ...opts, expectTree: opts['expect-tree'], policy, timeout, argv: args.slice(split + 1),
    baseline: bytes && passing(bytes), baselineHash: bytes && sha(bytes),
  });
  display(result, opts);
  return result.status === 'passed' ? 0 : result.status === 'blocked' ? 1 : 2;
}
