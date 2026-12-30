import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { expandCases, mergeCases, summarize } from '../lib/arena.mjs';
import { trialRepo } from './helpers/trial-repo.mjs';

const suite = (...cases) => ({ format: 'acr-cases/v1', cases });
const increment = (id, input) => ({ id, input, requirement: 'Add one.', expected: input + 1 });
const run = code => ['--', process.execPath, '-e', code];
const readInputs = 'JSON.parse(require("node:fs").readFileSync(0,"utf8"))';
const adapter = run('console.log(JSON.stringify(' + readInputs + '.map(require("./fn.cjs"))))');

test('arena compares real commits and accepted picks, checks claims, saves failures and reruns them against a fix', t => {
  const { git, put, commit, call, review, path, save, read } = trialRepo(t);
  put('fn.cjs', 'module.exports = x => x - 1;\n');
  put('amount.cjs', 'module.exports = 1;\n');
  const old = commit('original');
  put('fn.cjs', 'module.exports = x => x + 1;\n');
  const fixed = commit('fix');
  put('fn.cjs', 'module.exports = x => x ? x + require("./amount.cjs") : 0;\n');
  put('amount.cjs', 'module.exports = -100;\n');
  put('pending.cjs', 'throw new Error("Unexpected pending file");\n');
  const { state } = review(name => name === 'fn.cjs' ? 'accepted' : name === 'amount.cjs' ? 'rejected' : 'pending');
  const pick = save('selected edits.json', state.exportJSON());
  const spec = save('spec.json', suite(increment('positive', 12)));
  const hidden = save('holdout.json', suite(increment('zero', 0)));
  const claims = save('claims.json', [
    { reviewer: 'reviewer1', candidate: 'original', case: 'positive', prediction: 'failed' },
    { reviewer: 'reviewer2', candidate: 'mix', case: 'zero', prediction: 'passed' },
  ]);
  const shadow = save('shadow.json', { task: 'checkout', status: 'known-pass', attempts: [{ text: 'PRIVATE' }], cycle: false });
  const history = path('regression.json'), out = path('run.json');
  const before = git('status', '--porcelain');
  const options = ['arena', '--trust-edits', '--format', 'json', '--spec', spec];
  const { stdout } = call(1, ...options, '--agent', 'original=HEAD~1', '--agent', 'fixed=HEAD',
    '--pick', 'mix=' + pick, '--holdout', hidden, '--claims', claims, '--shadow', shadow,
    '--remember', history, '--out', out, ...adapter);
  const result = JSON.parse(stdout);
  assert.deepEqual(result, JSON.parse(read(out)));
  assert.equal(result.format, 'acr-arena/v1');
  assert.equal(result.demo, false);
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.primaryIds, ['positive']);
  assert.deepEqual(result.candidates.map(c => [c.name, c.commit, c.passed, c.failed]), [
    ['original', old, 0, 2], ['fixed', fixed, 2, 0], ['mix', fixed, 1, 1],
  ]);
  assert.match(result.candidates[2].patchDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.candidates[2].rows.map(r => r.actual), [13, 0]);
  assert.deepEqual(result.disagreements, ['positive', 'zero']);
  assert.deepEqual(result.claims.map(c => c.verdict), ['confirmed', 'contradicted']);
  assert.equal(result.smallestObserved, 'zero');
  assert.equal(result.shadow.previousRuns, 1);
  assert.doesNotMatch(stdout, /PRIVATE|pending\.cjs|amount\.cjs/);
  assert.deepEqual(JSON.parse(read(history)), suite(increment('zero', 0), increment('positive', 12)));
  const noFailures = path('nothing.json');
  const shadowCli = save('shadow.cjs', [
    'const args = process.argv.slice(2);',
    'if (args.join(" ").includes("--task checkout --json") && args[0] === "project" && args[1] === "retry")',
    '  console.log(JSON.stringify({task:"checkout", attempts:[{},{}], cycle:true, status:"known-failure"}));',
    'else process.exit(5);',
  ].join('\n'));
  const retest = JSON.parse(call(0, ...options, '--agent', 'fixed=HEAD', '--history', history,
    '--shadow-cli', shadowCli, '--task', 'checkout', '--remember', noFailures, ...adapter).stdout);
  assert.deepEqual(retest.shadow, { task: 'checkout', status: 'known-failure', cycle: true, previousRuns: 2 });
  assert.equal(retest.status, 'passed');
  assert.deepEqual(retest.historyIds, ['zero', 'positive']);
  assert.equal(retest.candidates[0].passed, 2);
  assert.ok(!existsSync(noFailures));
  assert.equal(git('status', '--porcelain'), before);
  assert.equal(read(pick), state.exportJSON());
  put('fn.cjs', 'module.exports = x => x;\n');
  assert.match(call(2, ...options, '--pick', 'mix=' + pick, ...adapter).stderr, /snapshot/);
});

test('arena reports unstable results, wrong output lengths and runner errors as inconclusive without recording regressions', t => {
  const { put, commit, save, call, path } = trialRepo(t);
  put('readme.txt', 'Trial\n');
  commit('base');
  const spec = save('cases.json', suite(increment('positive', 2), increment('zero', 0)));
  const history = path('history.json');
  const claims = save('claims.json', [{ reviewer: 'reviewer', case: 'zero', candidate: 'a', prediction: 'passed' }]);
  const options = ['arena', '--spec', spec, '--agent', 'a=HEAD', '--format', 'json', '--claims', claims,
    '--trust-edits', '--remember', history];
  // Distinct working directories force nondeterminism on the second row only.
  for (const [script, unstable] of [
    ['console.log(JSON.stringify([3, process.cwd()]))', 1],
    ['console.log(JSON.stringify([3]))', 2],
    ['console.log("PRIVATE_LOG"); process.exitCode = 3', 2],
  ]) {
    const p = call(2, ...options, ...run(script));
    const result = JSON.parse(p.stdout);
    assert.equal(result.status, 'inconclusive');
    assert.equal(result.candidates[0].inconclusive, unstable);
    assert.equal(result.candidates[0].passed, 2 - unstable);
    assert.equal(result.claims[0].verdict, 'inconclusive');
    assert.deepEqual(result.regressionCases, []);
    assert.deepEqual(result.disagreements, []);
    assert.doesNotMatch(p.stdout + p.stderr, /PRIVATE_LOG/);
    assert.ok(!existsSync(history));
  }
});

test('arena validates arguments, history, holdouts, picks and claim references before launching an adapter', t => {
  const { put, commit, save, call, path, review } = trialRepo(t);
  put('a.txt', 'old\n');
  commit('base');
  put('a.txt', 'new\n');
  const marker = path('adapter ran');
  const command = [...run('require("node:fs").writeFileSync(process.argv[1], "ran")'), marker];
  const spec = save('spec.json', suite(increment('one', 1)));
  const history = save('history.json', suite(increment('one', 2)));
  const pick = save('no edits.json', review(() => 'rejected').state.exportJSON());
  const claims = save('claims.json', [{ reviewer: 'reader', case: 'one', candidate: 'a', prediction: 'passed', runId: 'stale' }]);
  const opts = ['arena', '--spec', spec, '--agent', 'a=HEAD'];
  assert.match(call(2, ...opts, ...command).stderr, /trust/i);
  for (const [args, message] of [
    [['--timeout', '99'], /timeout/i],
    [['--agent', 'A=HEAD'], /distinct/i],
    [['--agent', 'bad'], /LABEL/],
    [['--agent', 'b=HEAD..HEAD'], /revision/],
    [['--pick', 'b=' + pick], /accepted/],
    [['--holdout', spec], /holdout/i],
    [['--history', history], /historical/i],
    [['--claims', claims], /stale/i],
    [['--task', 'task'], /shadow-cli/],
    [['--spec', history], /repeated/i],
    [['--out', spec], /new report/],
  ]) assert.match(call(2, ...opts, '--trust-edits', ...args, ...command).stderr, message);
  assert.match(call(2, 'arena', '--demo', ...command).stderr, /demo/);
  assert.match(call(2, 'benchmark', '--spec', spec, '--trust-edits', ...command).stderr, /checkout/);
  assert.ok(!existsSync(marker));
});

test('arena and benchmark demos label synthetic data, while the checkout benchmark measures a real commit', t => {
  const { call, put, commit, path, read } = trialRepo(t);
  const spec = path('checkout.json');
  call(0, 'benchmark', '--init', spec);
  const cases = expandCases(JSON.parse(read(spec)));
  assert.equal(cases.length, 13);
  const demo = JSON.parse(call(0, 'arena', '--demo', '--format', 'json').stdout);
  assert.equal(demo.demo, true);
  assert.equal(demo.benchmark, 'checkout-v1');
  assert.deepEqual(demo.cases, cases);
  assert.deepEqual(demo.candidates.map(c => c.failed), [4, 4, 0]);
  assert.match(call(0, 'benchmark', '--demo').stdout, /synthetic implementations/i);
  put('fn.cjs', 'module.exports = x => Math.max(0, x.price - (x.eligible ? x.coupon : 0));\n');
  const revision = commit('coupon');
  const report = JSON.parse(call(0, 'benchmark', '--agent', 'checkout=HEAD', '--format', 'json', '--trust-edits', ...adapter).stdout);
  assert.equal(report.demo, false);
  assert.equal(report.status, 'passed');
  assert.equal(report.candidates[0].commit, revision);
  assert.equal(report.candidates[0].passed, cases.length);
});

test('arena expands one field at a time, rejects conflicting contracts and compares structured outputs semantically', () => {
  const line = { id: 'sum', requirement: 'Return the expected fields.', input: { x: 0, lang: 'en' }, expected: { a: 1, b: 2 } };
  const cases = expandCases(suite({ ...line, vary: { x: [0, 1, 2], lang: ['fr'] } }));
  assert.deepEqual(cases.map(c => [c.id, c.input.x, c.input.lang]), [
    ['sum', 0, 'en'], ['sum.1', 1, 'en'], ['sum.2', 2, 'en'], ['sum.3', 0, 'fr'],
  ]);
  assert.throws(() => expandCases(suite(line, line)), /Duplicate/);
  assert.throws(() => expandCases(suite({ ...line, command: 'ignored' })), /case/);
  assert.throws(() => expandCases(suite({ ...line, vary: { missing: [1] } })), /existing/);
  assert.throws(() => expandCases(suite({ ...line, vary: { x: Array.from({ length: 128 }, (_, i) => i + 1) } })), /128/);
  assert.throws(() => mergeCases(cases, [{ ...line, expected: 99 }]), /changed/);
  const result = summarize([line], [{ name: 'a', commit: 'a'.repeat(40) }], [[[line.expected], [{ b: 2, a: 1 }]]]);
  assert.equal(result.status, 'passed');
  assert.equal(result.smallestObserved, null);
  const claim = { case: line.id, candidate: 'a', prediction: 'passed', reviewer: 'r', runId: result.runId };
  assert.throws(() => summarize([line], [{ name: 'a', commit: 'a'.repeat(40) }],
    [[[line.expected], [line.expected]]], [claim], 'different-runner'), /stale/i);
});
