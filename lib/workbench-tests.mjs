import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { parseReport, tally } from './audit-report.mjs';
import { acceptedPatch } from './dashboard-diff.mjs';
import { reviewState } from './dashboard-state.mjs';
import { inspectDashboard } from './review.mjs';
import { runTrial } from './verify-runner.mjs';

const byteLimit = 4 * 1024 * 1024;
const rowLimit = 200;
const digest = data => createHash('sha256').update(data).digest('hex');
const unknown = reason => ({ kind: 'none', status: 'inconclusive', counts: null, tests: [], reason, exitCode: null });
const fingerprintPattern = /^[a-f0-9]{64}$/;
const heading = /(?:password|api[ _-]?key|secret|authorization|bearer|access[ _-]?token|private[ _-]?key)\s*[:= ]|:\/\/[^/\s]+@|\b(?:gh[pousr]_|github_pat_|npm_|sk-|xox[baprs]-|AKIA)[\w-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/iu;

// Never forward raw diagnostics, arbitrary stdout/stderr or command arguments.
// Test labels can still describe private code. Keep these reports local.
function label(id) {
  if (heading.test(id)) return 'Private test ' + digest(id).slice(0, 10);
  return id.length > 160 ? id.slice(0, 142) + '… ' + digest(id).slice(0, 10) : id;
}

function observed(bytes, exitCode, expectsTap) {
  const raw = bytes.toString('utf8');
  const xml = /^\s*(?:<\?xml|<(?:[\w.-]+:)?(?:testsuites?|TestRun)\b)/.test(raw);
  const tap = expectsTap || /^(?:TAP version \d+|1\.\.\d+|(?:not )?ok \d+\b)/m.test(raw);
  const failed = exitCode !== 0;
  if (!tap && !xml) return {
    ...unknown(failed ? 'The command failed. No named test report was available.' :
      'The command exited successfully. No individual test results were verified.'),
    kind: 'exit', status: failed ? 'failed' : 'inconclusive', exitCode,
  };

  const kind = xml ? 'xml' : 'tap';
  let records;
  try { records = parseReport(bytes); } catch {
    return { ...unknown('Invalid or incomplete report. Use flat TAP 13 with unique test names, JUnit or TRX.'),
      kind, status: failed ? 'failed' : 'inconclusive', exitCode };
  }
  const counts = tally(records);
  const tests = records.map(({ id, status }) => ({ name: label(id), status, id }));
  if (failed || counts.failed) return {
    status: 'failed', kind, counts, tests, exitCode,
    reason: counts.failed ? 'One or more tests failed.' : 'The command returned a nonzero exit code.',
  };
  if (!counts.passed) return {
    status: 'inconclusive', kind, counts, tests, exitCode,
    reason: counts.total ? 'Every reported test was skipped.' : 'The test runner found no tests.',
  };
  return { status: 'passed', kind, counts, tests, exitCode,
    reason: counts.skipped ? 'Review the skipped tests.' : 'All reported tests passed.' };
}

function execute(cwd, environment, argv, timeoutMs) {
  const env = Object.fromEntries(Object.entries(environment).filter(([key]) =>
    !/^(?:NODE_TEST_|NODE_OPTIONS$|NODE_PATH$)/i.test(key)));
  const expectsTap = argv.some((s, i) => s === '--test-reporter=tap' || s === '--test-reporter' && argv[i + 1] === 'tap');
  return new Promise(resolve => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let bytes = 0, stopped;
    const chunks = [];
    function stop(reason) {
      if (stopped) return;
      stopped = reason;
      // A descendant can inherit stdout and keep the pipe open after its
      // parent exits. Close our copy even if the direct child has exited.
      child.stdout.destroy();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    const timer = setTimeout(() => stop('The test command timed out.'), timeoutMs);
    child.once('error', () => stop('Unable to start the trusted test command.'));
    child.stdout.once('error', () => stop('Unable to read the test report.'));
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > byteLimit) stop('Test output exceeded the 4 MiB limit. Use a concise reporter.');
      else chunks.push(chunk);
    });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (stopped || signal || exitCode === null) return resolve(unknown(stopped || 'The test command was interrupted.'));
      resolve(observed(Buffer.concat(chunks), exitCode, expectsTap));
    });
  });
}

function decisionsText(fingerprint, value) {
  if (typeof value !== 'string' || Buffer.byteLength(value) > 64 * 1024 * 1024)
    throw Error('Send dashboard decisions as JSON text up to 64 MiB.');
  let data;
  try { data = JSON.parse(value); } catch { throw Error('Invalid decision JSON.'); }
  if (!fingerprintPattern.test(fingerprint) || data?.format !== 'acr-decisions/v1' ||
      data.fingerprint !== fingerprint || !Array.isArray(data.files)) throw Error('These decisions belong to a different snapshot.');
  return data;
}

// Pin the selected edits. Changes to notes or to the status of an omitted
// edit do not change the bytes that were tested.
function selectionDigest(fingerprint, value) {
  const data = decisionsText(fingerprint, value);
  const accepted = data.files.flatMap(file => file.hunks?.length ? file.hunks : [file])
    .filter(item => item.status === 'accepted').map(item => item.id);
  return digest(JSON.stringify([fingerprint, accepted]));
}

function prepare(mode, report, state) {
  const { files } = report;
  if (mode === 'base') return { patch: '', selectedFiles: 0 };
  if (mode === 'current') {
    if (files.some(f => !state.canAccept(f.id))) return {
      reason: 'The complete change includes a binary, private, oversized or unsupported file. No partial run was made.',
    };
    for (const f of files) state.decide(f.id, 'accepted');
  }
  const chosen = state.decisions;
  const selectedFiles = files.filter(f => (f.hunks.length ? f.hunks : [f]).some(h => chosen[h.id] === 'accepted')).length;
  if (mode === 'accepted' && !selectedFiles) return { reason: 'Accept at least one change before testing your selection.' };
  let patch;
  try { patch = acceptedPatch(files, chosen); } catch {
    return { reason: 'The requested changes could not be represented as one exact patch.' };
  }
  if (selectedFiles && !patch) return { reason: 'The reviewed patch is empty. Refresh the review.' };
  return { patch, selectedFiles };
}

// Compute test loss from all rows before trimming private labels for display.
function compare(runs) {
  const byName = new Map();
  for (const run of runs) {
    if (!run.counts) continue;
    for (const { id, name, status } of run.tests) {
      if (!byName.has(id)) byName.set(id, { name, base: 'missing', current: 'missing', accepted: 'missing' });
      byName.get(id)[run.mode] = status;
    }
  }
  const present = new Set(runs.filter(r => r.counts).map(r => r.mode));
  const changes = [];
  let lost = 0;
  for (const row of byName.values()) {
    for (const field of ['base', 'current', 'accepted']) if (!present.has(field)) row[field] = 'unknown';
    if (row.base === 'passed' && ['missing', 'skipped'].includes(row.accepted)) lost++;
    if (new Set([...present].map(field => row[field])).size > 1) changes.push(row);
  }
  return { changes, lost };
}

function summarize(mode, runs, stale) {
  const { changes, lost } = mode === 'compare' ? compare(runs) : { changes: [], lost: 0 };
  const verdict = runs.at(-1);
  let status = verdict.status;
  let summary = verdict.reason;
  if (stale) {
    status = 'inconclusive';
    summary = 'The checkout changed during the run. Refresh and run again.';
  } else if (mode === 'compare') {
    const [base, current, accepted] = runs;
    const inconsistent = [base, current].some(other =>
      other.patchDigest && other.patchDigest === accepted.patchDigest &&
      (other.status !== accepted.status || other.kind !== accepted.kind ||
        changes.some(c => c[other.mode] !== c.accepted)));
    const disappeared = new Set(['missing', 'skipped']);
    const unverified = changes.filter(c => c.base === 'failed' && disappeared.has(c.accepted)).length;
    if (accepted.status === 'passed' && inconsistent) {
      status = 'inconclusive';
      summary = 'The same patch produced different results. Check for an unstable test or environment.';
    } else if (accepted.status === 'passed' && (lost || unverified)) {
      status = 'inconclusive';
      summary = (lost + unverified) + ' previously executed base tests are now missing or skipped in the selection.';
    } else if (accepted.status === 'passed' && [base, current].some(r => !r.counts || r.status === 'inconclusive')) {
      status = 'inconclusive';
      summary = 'The selection passed, but a comparison could not be verified.';
    } else if (accepted.status === 'passed' && base.status === 'failed') {
      summary = 'The base failed. The selected changes passed.';
    } else if (accepted.status === 'passed' && current.status === 'failed') {
      summary = 'The full change failed. The selected changes passed.';
    } else if (accepted.status === 'failed' && base.status === 'passed') {
      summary = 'The selected changes failed on a passing base.';
    } else summary = 'Selection · ' + accepted.reason;
  }
  return { status, summary, changes: changes.slice(0, rowLimit), changeCount: changes.length };
}

function displayRun(run) {
  const rank = { failed: 0, skipped: 1, passed: 2 };
  const tests = run.tests.sort((a, b) => rank[a.status] - rank[b.status])
    .slice(0, rowLimit).map(({ name, status }) => ({ name, status }));
  return { ...run, tests, truncated: run.tests.length > rowLimit };
}

// Only the terminal can choose the executable, arguments, root or timeout.
// Each call re-reads the reviewed files, validates the decision layout, runs
// one command at a time and checks that the checkout did not change.
export function workbenchTests({ root = process.cwd(), base = 'HEAD', argv, timeoutMs = 30000 } = {}) {
  if (!Array.isArray(argv) || !argv[0]?.trim?.() || argv.some(x => typeof x !== 'string' || x.includes('\0')))
    throw Error('Provide a trusted test executable and arguments in the terminal.');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600000)
    throw Error('Use a test timeout between 100 and 600000 milliseconds.');
  const command = Object.freeze([...argv]);
  const commandDigest = digest(JSON.stringify(command));
  const checkout = realpathSync.native(root);
  let busy = false;
  function inspect() {
    if (realpathSync.native(checkout) !== checkout) throw Error('The working tree moved.');
    return inspectDashboard(checkout, base);
  }
  async function run(request) {
    if (busy) throw Error('A test run is already in progress.');
    if (!request || typeof request !== 'object' || Array.isArray(request) ||
        Object.keys(request).some(key => !['mode', 'fingerprint', 'decisions'].includes(key)))
      throw Error('Only the mode, fingerprint and decisions can come from the dashboard.');
    const { mode, fingerprint, decisions } = request;
    if (!['base', 'current', 'accepted', 'compare'].includes(mode)) throw Error('Unknown test mode.');
    if (typeof fingerprint !== 'string' || !fingerprintPattern.test(fingerprint)) throw Error('A current review fingerprint is required.');
    busy = true;
    try {
      const report = inspect();
      if (report.fingerprint !== fingerprint) throw Error('This review is stale. Refresh before testing.');
      const selected = mode === 'accepted' || mode === 'compare';
      const state = reviewState(report);
      const binding = selected ? selectionDigest(fingerprint, decisions) : null;
      if (selected) state.importJSON(decisions);
      const runs = [];
      let stale = false;
      for (const target of (mode === 'compare' ? ['base', 'current', 'accepted'] : [mode])) {
        const spec = prepare(target, report, target === 'accepted' ? state : reviewState(report));
        const result = spec.reason ? unknown(spec.reason) :
          await runTrial(checkout, report.base, spec.patch, command, timeoutMs, execute);
        const trial = result.status === 'unresolved' ? unknown(result.reason) : result;
        runs.push({ mode: target, selectedFiles: spec.selectedFiles ?? 0,
          patchDigest: spec.reason ? null : digest(spec.patch), durationMs: result.durationMs ?? 0, ...trial });
        try { stale = inspect().fingerprint !== fingerprint; } catch { stale = true; }
        if (stale) break;
      }
      return { format: 'acr-workbench-tests/v1', mode, base: report.base, fingerprint, commandDigest,
        selectionDigest: binding, stale, totalFiles: report.files.length, ...summarize(mode, runs, stale), runs: runs.map(displayRun) };
    } finally { busy = false; }
  }
  return Object.freeze({ commandDigest, selectionDigest, run });
}
