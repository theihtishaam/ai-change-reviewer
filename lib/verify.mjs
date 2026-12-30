import { resolve } from 'node:path';
import { acceptedPatch } from './dashboard-diff.mjs';
import { reviewState } from './dashboard-state.mjs';
import { runTrial } from './verify-runner.mjs';

// Generate one combination at a time, smallest first. Never build a power
// set or a bit mask. The full combination is already measured as a control.
function* candidates(groups) {
  for (let n = 1; n < groups.length; n++) {
    const indices = Array.from({ length: n }, (_, i) => i);
    while (true) {
      yield indices.flatMap(i => groups[i]);
      let k = n - 1;
      while (k >= 0 && indices[k] === groups.length - n + k) k--;
      if (k < 0) break;
      indices[k]++;
      for (let i = k + 1; i < n; i++) indices[i] = indices[i - 1] + 1;
    }
  }
}

function blockedControl(root, report, state, argv) {
  if (report.files.some(file => !state.canAccept(file.id))) {
    return 'The full control includes unavailable content. Review those files separately.';
  }
  const pathKey = path => process.platform === 'win32' ? resolve(root, path).toLowerCase() : resolve(root, path);
  const commandFiles = new Set(argv.map(pathKey));
  if (report.files.some(f => state.status(f.id) !== 'accepted' &&
    (f.test || commandFiles.has(pathKey(f.path)) || (f.previousPath && commandFiles.has(pathKey(f.previousPath)))))) {
    return 'The full control would change a test or a file named in the command. Keep the check fixed before diagnosing.';
  }
  if (report.findings?.some(f => f.severity === 'high' && f.title === 'Outside the agreed scope')) {
    return 'The full control includes changes outside the agreed scope.';
  }
  if (report.findings?.some(f => f.severity === 'high')) {
    return 'Resolve high-priority findings before running the full control.';
  }
}

export async function verifySelection(root, report, reviewJSON, argv, {
  diagnose = false, timeoutMs = 30000, maxTrials = 8, runner = runTrial,
} = {}) {
  if (typeof diagnose !== 'boolean') throw new Error('Use a boolean for diagnose.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600000) {
    throw new Error('Use --timeout with an integer from 100 to 600000 milliseconds.');
  }
  if (!Number.isInteger(maxTrials) || maxTrials < 1 || maxTrials > 32) {
    throw new Error('Use --max-trials with an integer from 1 to 32.');
  }
  if (!Array.isArray(argv) || !argv.length || argv.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
      !argv[0].trim()) throw new Error('Provide an explicit trusted command after --.');
  if (typeof reviewJSON !== 'string' || Buffer.byteLength(reviewJSON) > 64 * 1024 * 1024) {
    throw new Error('Provide a decision JSON file of at most 64 MiB.');
  }
  if (report.demo) throw new Error('Verify decisions from a real Git dashboard. The sample uses fictional files.');
  const { files, base, fingerprint } = report;
  const state = reviewState(report);
  state.importJSON(reviewJSON);
  const decisions = state.decisions;
  const acceptedIds = [], groups = [];
  for (const file of files) {
    const structural = [];
    for (const { id } of file.hunks.length ? file.hunks : [file]) {
      if (decisions[id] === 'accepted') acceptedIds.push(id);
      else if (state.canSplit(file.id)) groups.push([id]);
      else structural.push(id);
    }
    // A rename, creation, deletion or mode change is indivisible.
    if (structural.length) groups.push(structural);
  }
  if (!acceptedIds.length) throw new Error('Accept at least one change in the dashboard before verifying.');
  const selection = acceptedPatch(files, decisions);
  function extraPatch(ids) {
    const trial = { ...decisions };
    for (const id of ids) trial[id] = 'accepted';
    return acceptedPatch(files, trial);
  }

  const trials = [];
  async function run(kind, ids, patch) {
    const { status, exitCode, durationMs, reason } = await runner(root, base, patch, argv, timeoutMs);
    const trial = { kind, ids, status, exitCode, durationMs, ...(reason && { reason }) };
    trials.push(trial);
    return trial;
  }
  const first = await run('selection', [], selection);
  function finish(detail, suggestedIds = [], status = first.status) {
    return { format: 'acr-verification/v1', base, fingerprint, acceptedIds, status, trials, suggestedIds, detail };
  }
  if (first.status === 'passed') return finish('The command passed on the accepted changes alone.');
  if (first.status === 'unresolved') return finish('The command could not verify the accepted changes.');
  if (!diagnose) return finish('The command failed on the accepted changes alone.');

  const exhausted = () => finish('The trial limit was reached before a suggestion could be confirmed.');
  if (trials.length === maxTrials) return exhausted();
  const repeat = await run('confirmation', [], selection);
  if (repeat.status !== 'failed' || repeat.exitCode !== first.exitCode) {
    return finish('The selection failure did not repeat consistently. Check for flaky tests or setup errors.', [], 'unresolved');
  }
  if (!groups.length) return finish('All changes are already accepted. The failure repeated.');
  if (trials.length === maxTrials) return exhausted();
  const blocked = blockedControl(root, report, state, argv);
  if (blocked) return finish(blocked);
  const all = groups.flat();
  let full;
  try { full = extraPatch(all); }
  catch { return finish('Some omitted changes cannot be exported. The full control was skipped.'); }
  const control = await run('full', all, full);
  if (control.status === 'unresolved') return finish('The full control was unresolved. No suggestion was made.');
  if (control.status === 'failed') return finish('The complete patch also failed. No passing control was available.');

  // An extra change never turns the original failed selection into a pass.
  // Only suggest additions with two matching passes on separate copies.
  async function confirm(ids, patch) {
    if (trials.length === maxTrials) return exhausted();
    const check = await run('confirmation', ids, patch);
    if (check.status === 'unresolved') return finish('The confirmation was unresolved. No suggestion was made.');
    if (check.status !== 'passed') return finish('A passing result did not repeat. Check for flaky tests.');
    return finish('The command passed twice with these additions. Review them before accepting. Other combinations may also pass.', ids);
  }
  for (const ids of candidates(groups)) {
    if (maxTrials - trials.length < 2) return exhausted();
    const patch = extraPatch(ids);
    const attempt = await run('candidate', ids, patch);
    if (attempt.status === 'passed') return confirm(ids, patch);
    if (attempt.status === 'unresolved') return finish('A candidate was unresolved. No suggestion was made.');
  }
  // All proper subsets failed, or there was only one omitted change.
  return confirm(all, full);
}
