import { reviewState } from './dashboard-state.mjs';

// A changed test or its inputs can make a removal look successful. Refuse the entire
// comparison, including renames into or out of common harness locations.
const harness = /(?:^|[./_-])(?:tests?|testing|testhelpers?|specs?|fixtures?|testdata|snapshots?|mocks?|configs?|conftest|jest|vitest|pytest|playwright|cypress|mocha|phpunit|tox|setup|scripts?|ci|\.?github|gitlab|makefile|dockerfile|cmakelists|requirements|package|cargo|pom|pyproject|go\.mod|go\.sum|gradle|tsconfig|babelrc|eslintrc|editorconfig|runsettings|testsettings|npmrc|env|lock)(?:[./_-]|$)|\.(?:snap|ya?ml|toml|[cf]sproj|jsonc?|ini|cfg|conf|xml|props|targets|sln|sh|cmd|bat|ps1)$/i;

function protectedPath(path, argv) {
  if (harness.test(path) || /(?:Tests?|Specs?)\.[^/]+$/.test(path)) return true;
  const file = path.replaceAll('\\', '/').toLowerCase();
  return argv.some(arg => {
    const value = arg.replace(/^--?[^=]+=/, '').replaceAll('\\', '/').toLowerCase();
    return value === file || value.endsWith('/' + file);
  });
}

const digest = /^[0-9a-f]{64}$/;

class Stop extends Error {}

function evidence(run) {
  const { tests, counts, status, exitCode } = run;
  if (['none', 'exit'].includes(run.kind)) {
    const diagnostic = ['The test command timed out.', 'Unable to start the trusted test command.',
      'Unable to read the test report.', 'The test command was interrupted.',
      'Test output exceeded the 4 MiB limit. Use a concise reporter.'].includes(run.reason)
      ? run.reason : 'Use flat TAP 13, JUnit or TRX.';
    throw new Stop('A complete named test report is required. ' + diagnostic);
  }
  if (run.truncated !== false) throw new Stop('The test list was truncated. Run a smaller named suite.');
  if (!['tap', 'xml'].includes(run.kind) || !counts || !Array.isArray(tests) || !tests.length ||
      tests.length !== counts.total || !Number.isInteger(exitCode) || !digest.test(run.patchDigest))
    throw new Stop('A complete named test report is required for every run.');
  const results = new Map(), failed = [];
  for (const { name, status } of tests) {
    if (status === 'skipped') throw new Stop('A test was skipped. Run the complete suite before isolating changes.');
    if (typeof name !== 'string' || !name.trim() || results.has(name) || !['passed', 'failed'].includes(status))
      throw new Stop('Test names must be unique and every result must be conclusive.');
    results.set(name, status);
    if (status === 'failed') failed.push(name);
  }
  if (counts.skipped !== 0 || counts.passed !== tests.length - failed.length || counts.failed !== failed.length ||
      status !== (failed.length ? 'failed' : 'passed') || (!failed.length && exitCode !== 0))
    throw new Stop('The command outcome and named tests disagree.');
  return { results, failed: failed.sort() };
}

function* candidates(paths) {
  for (const path of paths) yield [path];
  for (let i = 0; i < paths.length; i++)
    for (let j = i + 1; j < paths.length; j++) yield [paths[i], paths[j]];
}

// Every trial goes through the same checkout, patch and command validation as
// the workbench. No decision, checkout edit or test command is written here.
export async function isolateRegression({ report, runner, argv = [], target, maxRuns = 16, onProgress, cancelled }) {
  if (!Number.isInteger(maxRuns) || maxRuns < 4 || maxRuns > 40)
    throw Error('Use a run limit between 4 and 40.');
  if (target != null && (typeof target !== 'string' || !target.trim() || target.length > 160))
    throw Error('Choose an exact test name from the test report.');
  const { files, base, fingerprint } = report;
  const { commandDigest } = runner;
  const trials = [], regressions = [], observed = new Map(), passing = [];
  let inventory, reporter, proposalPatch, chosen = target ?? null;
  const finish = (status, summary, decisions = null) => ({
    format: 'acr-isolate/v1', status, summary, fingerprint, base, commandDigest, maxRuns,
    target: chosen, regressions, trials, decisions,
    omitted: decisions ? passing[0] : [], alternatives: decisions ? passing.slice(1) : [],
  });
  function selection(omitted) {
    const state = reviewState(report);
    for (const f of files) state.decide(f.id, omitted.includes(f.path) ? 'rejected' : 'accepted');
    return state.exportJSON();
  }

  function checkCancelled() {
    if (cancelled?.()) throw new Stop('Cancelled. No proposal was made.');
  }

  async function trial(mode, omitted = []) {
    checkCancelled();
    // The workbench rejects an empty accepted patch. A full omission is
    // precisely the base, so rerun it instead of manufacturing evidence.
    if (mode === 'accepted' && omitted.length === files.length) mode = 'base';
    const request = { mode, fingerprint };
    if (mode === 'accepted') request.decisions = selection(omitted);
    const run = trials.length + 1;
    await onProgress?.({ run, maxRuns, mode, omitted: [...omitted] });
    checkCancelled();
    const item = { run, mode, omitted, status: 'inconclusive', targetStatus: 'unknown', failed: [], durationMs: 0 };
    trials.push(item);
    const result = await runner.run(request);
    checkCancelled();
    const row = result?.runs?.[0];
    if (!row || result.runs.length !== 1 || result.stale !== false ||
        result.fingerprint !== fingerprint || result.base !== base || result.commandDigest !== commandDigest ||
        result.mode !== mode || row.mode !== mode || row.status !== result.status ||
        row.selectedFiles !== (mode === 'base' ? 0 : files.length - omitted.length) ||
        (mode === 'accepted' && result.selectionDigest !== runner.selectionDigest(fingerprint, request.decisions)))
      throw new Stop('The review, test command or selection changed during isolation. Refresh and retry.');
    item.durationMs = row.durationMs;
    const { results, failed } = evidence(row);
    inventory ??= results;
    reporter ??= row.kind;
    if (reporter !== row.kind || results.size !== inventory.size || [...inventory.keys()].some(name => !results.has(name)))
      throw new Stop('Tests were added, removed or renamed, or the reporter changed. No safe comparison is available.');

    // Require identical results for the same patch, independent of test order.
    const outcome = JSON.stringify([row.exitCode, failed]);
    if (observed.has(row.patchDigest) && observed.get(row.patchDigest) !== outcome)
      throw new Stop('The same patch produced inconsistent results. Check for flaky tests.');
    observed.set(row.patchDigest, outcome);
    Object.assign(item, { status: row.status, failed, targetStatus: results.get(chosen) ?? 'unknown' });
    return { results, passed: failed.length === 0, patch: row.patchDigest };
  }

  try {
    checkCancelled();
    if (!files.length) return finish('not-found', 'There are no file changes to isolate.');
    if (report.truncated || files.some(f => f.binary || f.unavailable || f.truncated || f.kind === 'conflicted') ||
        report.findings?.some(f => f.title === 'Unresolved merge marker'))
      throw new Stop('Resolve conflicts and review unavailable, binary or truncated files separately.');
    if (files.some(f => f.test || [f.path, f.previousPath].some(p => p && protectedPath(p, argv))) ||
        report.findings?.some(f => ['Test moved out of discovery', 'Dependencies changed'].includes(f.title)))
      throw new Stop('Test, fixture, configuration or dependency changes must be reviewed separately.');
    const original = await trial('base');
    const full = await trial('current');
    if ((await trial('base')).patch !== original.patch || (await trial('current')).patch !== full.patch)
      throw new Stop('The base or full patch changed between trials.');
    for (const [name, status] of original.results)
      if (status === 'passed' && full.results.get(name) === 'failed') regressions.push(name);
    regressions.sort();
    chosen ??= regressions[0] ?? null;
    if (!regressions.includes(chosen))
      return finish('not-found', 'No matching test repeatedly passed on the base and failed with all edits.');
    for (const item of trials) item.targetStatus = item.failed.includes(chosen) ? 'failed' : 'passed';

    // Reserve two fresh passing copies and the full reintroduction. Explore
    // single omissions first, allowing a second observed alternative when
    // either side of a file interaction can be removed to restore the suite.
    // Spend small budgets on executable edits before documentation.
    const doc = path => /\.(?:md|rst|txt|adoc)$/i.test(path);
    const paths = files.map(f => f.path).sort((a, b) => Number(doc(a)) - Number(doc(b)));
    for (const omitted of candidates(paths)) {
      if (passing.length && (omitted.length > 1 || passing.length >= 2)) break;
      if (trials.length + 3 >= maxRuns) {
        if (passing.length) break;
        throw new Stop('The run limit leaves too few trials to confirm a proposal. Increase it or narrow the review.');
      }
      const attempt = await trial('accepted', omitted);
      if (attempt.passed) {
        proposalPatch ??= attempt.patch;
        passing.push(omitted);
      }
      if (passing.length && omitted.length === 2) break;
    }
    if (!passing.length)
      return finish('not-found', 'No single-file or two-file omission restored all named tests.');
    const omitted = passing[0];
    for (let i = 0; i < 2; i++) {
      const repeat = await trial('accepted', omitted);
      if (repeat.patch !== proposalPatch || !repeat.passed)
        throw new Stop('The proposed selection did not pass consistently.');
    }
    const restored = await trial('current');
    if (restored.patch !== full.patch || restored.results.get(chosen) !== 'failed')
      throw new Stop('Restoring all edits did not reproduce the same failure.');
    return finish('isolated', 'All reported tests passed after omitting these edits. Restoring the edits reproduced the same failing test.', selection(omitted));
  } catch (error) {
    if (cancelled?.()) return finish('cancelled', 'Cancelled. No proposal was made.');
    return finish('inconclusive', error instanceof Stop ? error.message :
      'A test run could not be verified. Refresh the review and check the trusted test command.');
  }
}
