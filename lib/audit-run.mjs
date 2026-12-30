import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { parseReport, tally } from './audit-report.mjs';

const max = 8 * 1024 * 1024;
const win = process.platform === 'win32';
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(?:GIT_|NODE_TEST_|NODE_OPTIONS$|NODE_PATH$|PWD$|OLDPWD$|INIT_CWD$|npm_config_local_prefix$|npm_package_json$)/i.test(name)));
export const sha = value => createHash('sha256').update(value).digest('hex');
const config = /(?:^|\/)(?:(?:package|package-lock|global)\.json|(?:vitest|jest|playwright|karma|cypress)\.config\.[^/]+|(?:pytest|tox)\.ini|pyproject\.toml|conftest\.py|setup\.cfg|.*\.(?:csproj|runsettings|props|targets)|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|Cargo\.toml|\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml)$/i;
const check = (ok, message) => { if (!ok) throw Error(message); };
const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const safePart = part => part && !/^(?:\.{1,2}|\.git|\.ai-change-reviewer|\.shadow-brain)$/i.test(part) &&
  !/[\p{Cc}\p{Cf}\\:]/u.test(part) && !(win && (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)));

function git(root, args, input) {
  const r = spawnSync(win ? 'git.exe' : 'git', ['--no-pager', '--no-replace-objects',
    '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never', ...args], {
    cwd: root, input, shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60000,
    env: { ...cleanEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  check(!r.error && r.status === 0, 'Cannot read the local Git snapshot. Run audit in a checkout with a commit.');
  return r.stdout;
}

// Reconstruct the staged tree in memory. git write-tree can update the user's
// object database and index. Git sorts directories as though suffixed with /.
function treeId(entries, algorithm) {
  const root = new Map();
  for (const { name, mode, id } of entries) {
    let map = root;
    const parts = name.split('/'), filename = parts.pop();
    for (const part of parts) {
      if (!map.has(part)) map.set(part, new Map());
      map = map.get(part);
    }
    map.set(filename, { mode, id });
  }
  function build(map) {
    const children = Array.from(map, ([name, value]) => {
      const dir = value instanceof Map;
      const id = dir ? build(value) : value.id;
      const data = Buffer.concat([Buffer.from((dir ? '40000' : value.mode) + ' ' + name + '\0'), Buffer.from(id, 'hex')]);
      return { key: Buffer.from(dir ? name + '/' : name), data };
    });
    const content = Buffer.concat(children.sort((a, b) => a.key.compare(b.key)).map(e => e.data));
    return createHash(algorithm).update('tree ' + content.length + '\0').update(content).digest('hex');
  }
  return build(root);
}

function readSnapshot(root, staged) {
  const [commit, head] = decode(git(root, ['rev-parse', 'HEAD^{commit}', 'HEAD^{tree}'])).trim().split(/\r?\n/);
  const inventory = index => {
    const args = index ? ['ls-files', '-t', '--stage', '-z'] : ['ls-tree', '-r', '-z', '--full-tree', commit];
    return decode(git(root, args)).split('\0').filter(Boolean).map(record => {
      const pos = record.indexOf('\t'), name = record.slice(pos + 1);
      const m = (index ? /^H (100644|100755) ([a-f0-9]+) 0$/ : /^(100644|100755) blob ([a-f0-9]+)$/)
        .exec(record.slice(0, pos));
      check(m && pos > 0 && m[2].length === commit.length && name.split('/').every(safePart),
        'Audit needs regular files and a complete Git index. Resolve conflicts, links, hidden project data or submodules first.');
      return { name, mode: m[1], id: m[2] };
    });
  };
  const index = inventory(true), indexTree = treeId(index, commit.length === 40 ? 'sha1' : 'sha256');
  // git add -N appears as an empty blob in ls-files but is left out of a commit.
  // Refuse it rather than produce a tree ID that can't match the next commit.
  if (indexTree !== head) {
    const names = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z'];
    check(git(root, [...names, '--ita-invisible-in-index', commit]).equals(git(root, [...names, '--ita-visible-in-index', commit])),
      'Git has intent-to-add entries. Stage them or take them out of the index before running an audit.');
  }
  const entries = staged || head === indexTree ? index : inventory(false);
  const configs = Object.fromEntries(entries.filter(e => config.test(e.name)).map(e => [e.name, e.id]));
  return { commit, tree: staged ? indexTree : head, indexTree, configs, entries };
}

function materialize(root, work, entries) {
  // Fetch sizes first so neither Git output nor the temporary checkout is unbounded.
  const ids = entries.map(e => e.id + '\n').join('');
  const metadata = decode(git(root, ['cat-file', '--batch-check'], ids)).trim().split('\n');
  let sum = 0;
  for (const [i, e] of entries.entries()) {
    const [id, type, size] = metadata[i].trim().split(' ');
    check(id === e.id && type === 'blob' && /^\d+$/.test(size) && +size <= 48 * 1024 * 1024 &&
      (sum += +size) <= 512 * 1024 * 1024, 'Unsupported Git blob or audit size limit exceeded.');
    e.size = +size;
  }
  for (let i = 0; i < entries.length;) {
    const start = i;
    let bytes = 0;
    while (i < entries.length && i - start < 512 && bytes + entries[i].size <= 48 * 1024 * 1024) bytes += entries[i++].size;
    const batch = entries.slice(start, i);
    const data = git(root, ['cat-file', '--batch'], batch.map(e => e.id + '\n').join(''));
    let offset = 0;
    for (const { id, name, mode, size } of batch) {
      const end = data.indexOf(10, offset);
      check(end >= 0 && data.toString('ascii', offset, end) === id + ' blob ' + size &&
        data[end + 1 + size] === 10, 'Incomplete Git blob.');
      const path = join(work, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data.subarray(end + 1, end + 1 + size), { flag: 'wx', mode: mode === '100755' ? 0o755 : 0o644 });
      offset = end + 2 + size;
    }
  }
}

function localFile(work, name) {
  const path = join(work, name);
  check(lstatSync(path).isFile() && realpathSync.native(path) === path && lstatSync(path).nlink === 1,
    'Expected a regular file in the audit checkout.');
  return path;
}

function unchanged(work, entries) {
  return entries.every(({ name, id, size, mode }) => {
    const path = localFile(work, name);
    const stat = lstatSync(path);
    if (stat.size !== size || (!win && Boolean(stat.mode & 0o100) !== (mode === '100755'))) return false;
    return createHash(id.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + size + '\0').update(readFileSync(path)).digest('hex') === id;
  });
}

export function dockerArgs(work, image, argv, name) {
  check(/^[a-z0-9][a-z0-9._:/@-]*$/i.test(image) && !/[,"\r\n]/.test(work), 'Invalid Docker image or mount path.');
  return ['run', '--name', name, '--rm', '--pull=never', '--network=none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=256', '--memory=1g', '--cpus=2',
    '--user=65534:65534', '--tmpfs=/tmp:rw,noexec,nosuid,size=128m', '--env=HOME=/tmp',
    '--mount', 'type=bind,src=' + work + ',dst=/app,readonly', '--workdir=/app',
    '--entrypoint', argv[0], image, ...argv.slice(1)];
}

function execute(work, { argv, docker, timeout, report }) {
  if (report) {
    check(report.split('/').every(safePart) && !docker, 'Use a fresh relative report path and forward slashes. Docker uses stdout.');
    check(!lstatSync(join(work, report), { throwIfNoEntry: false }), 'Report path already exists in this snapshot.');
  }
  const name = 'acr-audit-' + randomUUID();
  const command = docker ? ['docker', ...dockerArgs(work, docker, argv, name)] : argv;
  const env = { ...cleanEnv(), PWD: work, INIT_CWD: work, GIT_CEILING_DIRECTORIES: dirname(work) };
  const start = Date.now();
  // The Docker CLI runs outside the checkout, even on systems that search
  // the current directory for executables before PATH.
  const cwd = docker ? dirname(work) : work;
  const result = spawnSync(command[0], command.slice(1), {
    cwd, env, shell: false, windowsHide: true, killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'ignore'], timeout, maxBuffer: max,
  });
  if (result.error && docker && result.pid) {
    const cleanup = spawnSync('docker', ['rm', '--force', name],
      { cwd, env, shell: false, windowsHide: true, timeout: 10000, stdio: 'ignore' });
    check(cleanup.status === 0, 'Could not verify Docker cleanup. Check container ' + name + '.');
  }
  const durationMs = Date.now() - start;
  if (result.error || result.signal || result.status === null) {
    const message = result.error?.code === 'ETIMEDOUT' ? 'Test command timed out.' : 'Command failed to start, was interrupted or exceeded 8 MiB.';
    return { exitCode: null, tests: [], durationMs, problem: message };
  }
  try {
    let bytes = result.stdout;
    if (report) {
      const path = localFile(work, report);
      check(lstatSync(path).size <= max, 'Report too large.');
      bytes = readFileSync(path);
    }
    return { exitCode: result.status, durationMs, tests: parseReport(bytes) };
  } catch {
    return { exitCode: result.status, durationMs, tests: [], problem: 'No trustworthy test list. Check runner, reporter, counts, uniqueness and file size.' };
  }
}

const defaultPolicy = {
  minPassed: 1, maxSkipped: 0, allowMissing: false, allowConfigChanges: false,
  allowCommandChanges: false, requireDocker: false, requireBaseline: false, requiredTests: [],
};

export function parsePolicy(input = {}) {
  const policy = { ...defaultPolicy, ...input };
  check(input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(k => Object.hasOwn(defaultPolicy, k)) &&
    Number.isSafeInteger(policy.minPassed) && policy.minPassed >= 1 &&
    Number.isSafeInteger(policy.maxSkipped) && policy.maxSkipped >= 0 &&
    ['allowMissing', 'allowConfigChanges', 'allowCommandChanges', 'requireDocker', 'requireBaseline']
      .every(name => typeof policy[name] === 'boolean') &&
    Array.isArray(policy.requiredTests) && policy.requiredTests.every(id => typeof id === 'string' && id.trim()),
    'Invalid audit policy. Check allowed fields and types in docs/audit.md.');
  return policy;
}

function changed(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(id => before[id] !== after[id]).sort();
}

function assess(snapshot, execution, options) {
  const { entries, ...identity } = snapshot;
  const { demo, policy, staged, baseline, commandHash, docker } = options;
  const { problem, ...observed } = execution;
  const issues = [];
  const flag = (code, message) => issues.push({ code, message });
  const counts = tally(observed.tests);
  const passed = new Set(observed.tests.filter(t => t.status === 'passed').map(t => t.id));
  const required = policy.requiredTests.filter(id => !passed.has(id));
  const missing = baseline ? baseline.tests.filter(t => t.status === 'passed' && !passed.has(t.id)).map(t => t.id) : [];
  const configChanges = baseline ? changed(baseline.configs, snapshot.configs) : [];
  const commandChanged = Boolean(baseline && baseline.commandHash !== commandHash);
  if (problem) flag('inconclusive', problem);
  if (!staged && snapshot.indexTree !== snapshot.tree) flag('index-drift', 'Staged files differ from the tested commit. Audit the staged tree separately.');
  if (observed.exitCode !== null && observed.exitCode !== 0) flag('exit', 'Command exited with ' + observed.exitCode + '.');
  if (counts.failed) flag('failed', counts.failed + ' failed test(s).');
  if (!problem) {
    if (counts.passed < policy.minPassed) flag('minimum', 'Expected at least ' + policy.minPassed + ' passing test(s).');
    if (counts.skipped > policy.maxSkipped) flag('skipped', 'Skipped or pending tests exceed the policy limit.');
    if (missing.length && !policy.allowMissing) flag('missing', missing.length + ' formerly passing test(s) did not pass this time.');
    if (required.length) flag('required', required.length + ' required test(s) did not pass.');
  }
  if (configChanges.length && !policy.allowConfigChanges) flag('config', 'Test or CI configuration changed relative to baseline.');
  if (commandChanged && !policy.allowCommandChanges) flag('command', 'Runner arguments, execution mode or report source changed.');
  return {
    schema: 'acr.audit.v1', demo: Boolean(demo), createdAt: new Date().toISOString(),
    status: problem ? 'inconclusive' : issues.length ? 'blocked' : 'passed',
    scope: staged ? 'staged' : 'head', ...identity, executor: docker ? 'docker' : 'local',
    commandHash, commandChanged, image: docker || null, policy, baselineHash: options.baselineHash || null,
    ...observed, counts, missing: problem ? [] : missing, required: problem ? [] : required,
    configChanges, issues,
  };
}

function temporary(run) {
  const home = realpathSync.native(tmpdir()), work = mkdtempSync(join(home, 'acr-audit-'));
  const id = lstatSync(work, { bigint: true });
  try { return run(work); } finally {
    const now = lstatSync(work, { bigint: true, throwIfNoEntry: false });
    check(now?.isDirectory() && !now.isSymbolicLink() && id.dev === now.dev && id.ino === now.ino &&
      dirname(work) === home && realpathSync.native(work) === work, 'Audit directory changed. Check temporary storage.');
    rmSync(work, { recursive: true, force: false, maxRetries: 3 });
  }
}

export function auditCheckout(root, options) {
  root = realpathSync.native(root);
  const top = realpathSync.native(decode(git(root, ['rev-parse', '--show-toplevel'])).trimEnd());
  const rel = relative(root, realpathSync.native(tmpdir()));
  check(!relative(top, root) && (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)),
    'Run from the Git root and keep system temporary storage outside the checkout.');
  const { argv, report, docker, staged, policy, baseline, expect, expectTree } = options;
  check(!policy.requireDocker || (docker && /@sha256:[\da-f]{64}$/.test(docker)), 'Policy requires a Docker image pinned by digest.');
  check(!policy.requireBaseline || baseline, 'Policy requires a trusted baseline.');
  const snapshot = readSnapshot(root, staged);
  check(!expect || (!staged && snapshot.commit === expect), 'Expected commit does not match HEAD. Use --expect-tree for staged audits.');
  check(!expectTree || snapshot.tree === expectTree, 'Expected tree differs from the selected Git tree.');
  const commandHash = sha(JSON.stringify([argv, report ?? null, docker ?? null]));
  const execution = temporary(work => {
    materialize(root, work, snapshot.entries);
    const run = execute(work, options);
    try {
      if (!unchanged(work, snapshot.entries)) throw Error();
    } catch { run.problem = 'The runner changed a tracked file in the trial checkout.'; }
    return run;
  });
  const fresh = readSnapshot(root, staged);
  if (fresh.commit !== snapshot.commit || fresh.indexTree !== snapshot.indexTree) {
    execution.problem = 'HEAD or the index changed during execution. Run again.';
  }
  return assess(snapshot, execution, { ...options, commandHash });
}

export function auditDemo() {
  const commandHash = sha('node --test --test-reporter=tap demo.test.cjs');
  return temporary(work => {
    const file = join(work, 'demo.test.cjs');
    const run = source => {
      writeFileSync(file, 'const { test } = require("node:test");\n' + source);
      return execute(work, { argv: [process.execPath, '--test', '--test-reporter=tap', 'demo.test.cjs'], timeout: 30000 });
    };
    const original = run('test("checkout opens",()=>{}); test("discount applies",()=>{}); test("receipt total matches",()=>{});');
    const edited = run('test("checkout opens",()=>{}); test.skip("discount applies",()=>{});');
    check(!original.problem && original.tests.length === 3 && original.exitCode === 0, 'Audit demo baseline failed.');
    return assess({ commit: null, tree: null, indexTree: null, configs: {} }, edited,
      { demo: true, commandHash, policy: parsePolicy(), baseline: { ...original, configs: {}, commandHash } });
  });
}
