import { acceptedPatch } from './dashboard-diff.mjs';
import { reviewState } from './dashboard-state.mjs';
import { inspectDashboard } from './review.mjs';
import { decide } from './decision.mjs';
import { jsonFixture } from './replay-json.mjs';
import { validateReplay } from './replay-evidence.mjs';
import { fixtureFor, measure } from './replay-store.mjs';

// Evaluate one explicit pair. The usual verify --diagnose guard stays intact.
// The caller is opting in to execute each of these specific unaccepted edits.
export async function replay(options) {
  const { root, reviewJSON, codeId, testId, kind = 'sqlite', argv, timeoutMs = 15000, base: ref = 'HEAD' } = options;
  if (typeof reviewJSON !== 'string' || Buffer.byteLength(reviewJSON) > 64 * 1024 * 1024 ||
      typeof root !== 'string' || !root || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000 ||
      !['sqlite','json'].includes(kind) || !Array.isArray(argv) || argv.some(a => typeof a !== 'string' || a.includes('\0')) ||
      !argv[0]?.trim() || (kind === 'sqlite' && (argv[0] === '{db}' ||
        argv.filter(a => a === '{db}').length !== 1 || options.checkArgv !== undefined))) {
    throw new Error('Supply a local review, a trusted command with the required placeholder and a valid timeout.');
  }
  const input = { ...options, root, argv: [...argv], timeoutMs };
  const fixture = kind === 'json' ? jsonFixture(input) : fixtureFor(input);
  const expectedValue = kind === 'json' ? fixture.expectedValue : input.expectedValue;
  const run = kind === 'json' ? fixture.measure : (...args) => measure(input, fixture, ...args);
  const report = decide(inspectDashboard(root, ref), [], options.allow);
  const { base, fingerprint, files } = report;
  const state = reviewState(report);
  state.importJSON(reviewJSON);
  if (report.findings.some(f => f.severity === 'high')) throw new Error('Resolve high-priority findings first.');
  if (!state.summary().acceptedChanges) throw new Error('Choose the changes to keep in the dashboard first.');
  const locate = (id, test) => {
    const file = files.find(f => f.hunks.some(h => h.id === id));
    if (!file || file.test !== test || !state.canSplit(id) || state.status(id) === 'accepted') {
      throw new Error('Specify one omitted source hunk and one omitted test hunk from this review.');
    }
    const hunk = file.hunks.find(h => h.id === id);
    const changed = hunk.rows.find(row => row.type !== 'context');
    return { id, path: file.path, line: changed.newNo ?? changed.oldNo, side: changed.newNo == null ? 'before' : 'after' };
  };
  const code = locate(codeId, false), test = locate(testId, true);
  const selected = state.decisions;
  function patch(...ids) {
    const decisions = { ...selected };
    for (const id of ids) decisions[id] = 'accepted';
    return acceptedPatch(files, decisions);
  }
  const patches = { base: '', selection: patch(), code: patch(codeId), test: patch(testId), both: patch(codeId, testId) };
  const trials = [];
  const finish = (verdict, detail) => validateReplay(report, selected, {
    format: 'acr-observed-replay/v2', kind, base, fingerprint, code, test,
    acceptedIds: Object.keys(selected).filter(id => selected[id] === 'accepted'),
    verdict, detail, trials,
  });
  const unclear = detail => finish('inconclusive', detail);
  let observed = null;
  const normal = {}, replayed = {};
  for (const mode of ['normal', 'replay']) {
    const variants = mode === 'normal' ? ['base', 'selection', 'code', 'test', 'both'] : ['base', 'code', 'both'];
    for (const variant of variants) {
      const pair = [];
      for (let i = 0; i < 2; i++) {
        const result = await run(base, patches[variant], mode === 'normal' ? null : observed);
        if (variant === 'selection' && i === 0 && result.saved !== expectedValue && !result.reason) observed = result.saved;
        const stored = result.saved === expectedValue ? 'expected' : result.saved === observed ? 'observed-error' : 'other';
        trials.push({ variant, mode, exitCode: result.exitCode, stored });
        if (result.reason) return unclear(result.reason);
        if (![0, 1].includes(result.exitCode)) return unclear('The check returned an unexpected exit code.');
        pair.push(result);
      }
      const [a, b] = pair;
      if (a.exitCode !== b.exitCode || a.saved !== b.saved || a.raw !== b.raw) {
        return unclear('The repeated trials disagreed for ' + variant + ' in ' + mode + ' mode.');
      }
      if (mode === 'normal') {
        normal[variant] = a.exitCode;
        if (variant === 'selection') {
          if (!observed || a.exitCode !== 1) return unclear('The selection must fail and produce the same unexpected value twice.');
        } else if (variant === 'test') {
          if (a.saved !== observed) return unclear('The test change also altered the result. A check-only comparison is unavailable.');
        } else if (a.exitCode !== 0 || a.saved !== expectedValue) {
          return unclear('Expected a passing check and the intended result for ' + variant + '.');
        }
      } else {
        if (a.raw !== expectedValue || a.saved !== observed) return unclear('Could not confirm the exact replay.');
        replayed[variant] = a.exitCode;
      }
    }
  }
  let current;
  try { current = inspectDashboard(root, ref); }
  catch { return unclear('Could not confirm the snapshot after replay. Review the checkout again.'); }
  if (current.base !== base || current.fingerprint !== fingerprint) return unclear('The source snapshot changed during the run.');
  if (replayed.base !== 1 || replayed.code !== 1) return unclear('The original check did not consistently reject the replay.');
  if (replayed.both !== normal.test) return unclear('The edited check reacted differently to the original and replayed error.');
  if (replayed.both === 0) return finish('protection-lost',
    'The source edit restored the expected value. The edited check passed with the wrong value both originally and on replay. Review the source fix with the original test.');
  return finish('no-loss-shown', 'Both checks rejected this specific error. Other errors were not evaluated.');
}
