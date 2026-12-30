import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { trialRepo } from './helpers/trial-repo.mjs';
import { workbenchTests } from '../lib/workbench-tests.mjs';

const tap = [process.execPath, '--test', '--test-reporter=tap'];
const plain = code => [process.execPath, '-e', code];

function fixture(t) {
  const repo = trialRepo(t);
  repo.put('app.cjs', 'module.exports = 3;\n');
  repo.put('feature.test.cjs', [
    "const test = require('node:test');",
    "const assert = require('node:assert/strict');",
    "test('billing total', () => assert.equal(require('./app.cjs'), 3));",
    "test('invoice stays payable', () => assert.ok(require('./app.cjs') > 0));",
    ''].join('\n'));
  repo.commit('working base');
  repo.put('app.cjs', 'module.exports = 7;\n');
  const snapshot = () => {
    const { report, state } = repo.review(path => path === 'app.cjs' ? 'accepted' : 'pending');
    return { fingerprint: report.fingerprint, decisions: state.exportJSON() };
  };
  const runner = (argv = tap, timeoutMs) => workbenchTests({ root: repo.root, argv, timeoutMs });
  return { ...repo, snapshot, runner };
}

test('studio compares a passing base, an artificially green checkout and a failing selection using real TAP', async t => {
  const { snapshot, runner, put, read, path, git } = fixture(t);
  put('feature.test.cjs', "require('node:test')('billing total', () => {});\n");
  const inputs = snapshot(), tests = runner();
  const result = await tests.run({ ...inputs, mode: 'compare' });
  assert.equal(result.status, 'failed', JSON.stringify(result));
  assert.deepEqual(result.runs.map(x => x.status), ['passed', 'passed', 'failed']);
  assert.deepEqual(result.runs.map(x => x.selectedFiles), [0, 2, 1]);
  assert.deepEqual(result.runs[2].counts, { total: 2, passed: 1, failed: 1, skipped: 0 });
  assert.equal(result.runs[2].tests[0].name, 'billing total');
  assert.equal(result.runs[1].kind, 'tap');
  assert.equal(result.changes[1].current, 'missing');
  assert.equal(result.selectionDigest, tests.selectionDigest(inputs.fingerprint, inputs.decisions));
  const revised = JSON.parse(inputs.decisions);
  revised.files[0].note = 'Reviewer note';
  assert.equal(result.selectionDigest, tests.selectionDigest(inputs.fingerprint, JSON.stringify(revised)));
  revised.files[0].hunks[0].status = 'pending';
  assert.notEqual(result.selectionDigest, tests.selectionDigest(inputs.fingerprint, JSON.stringify(revised)));
  await assert.rejects(tests.run({ ...inputs, mode: 'accepted', decisions: JSON.stringify(revised) }), /Invalid review/);
  assert.equal(read(path('repository/app.cjs')), 'module.exports = 7;\n');
  assert.equal(git('diff', '--cached', '--name-only'), '');
});

test('a test missing from the selection prevents a false green even when commands pass', async t => {
  const { runner, put, review } = fixture(t);
  put('feature.test.cjs', "require('node:test')('invoice stays payable', () => {});\n");
  const { report, state } = review(() => 'accepted');
  const result = await runner().run({ mode: 'compare', fingerprint: report.fingerprint, decisions: state.exportJSON() });
  assert.ok(result.runs.every(r => r.status === 'passed'), JSON.stringify(result));
  assert.equal(result.status, 'inconclusive');
  assert.match(result.summary, /missing or skipped/);
  assert.deepEqual(result.changes, [{ name: 'billing total', base: 'passed', current: 'missing', accepted: 'missing' }]);
});

test('studio reports a repaired baseline and a stable test-by-test contrast', async t => {
  const { runner, put, commit, snapshot } = fixture(t);
  commit('broken baseline');
  put('app.cjs', 'module.exports = 3;\n');
  const result = await runner().run({ ...snapshot(), mode: 'compare' });
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.match(result.summary, /base failed/i);
  assert.equal(result.changes[0].accepted, 'passed');
  assert.equal(result.changes[0].base, 'failed');
});

test('studio stops stale, incomplete and empty selections before launching a command', async t => {
  const { root, runner, path, snapshot, put, review } = fixture(t);
  const marker = path('did-run.txt');
  const command = plain("require('node:fs').writeFileSync(process.argv[1],'ran')");
  command.push(marker);
  const server = runner(command);
  assert.throws(() => workbenchTests({ root, argv: [] }), /trusted/);
  assert.throws(() => runner(tap, 0), /timeout/);
  const request = { ...snapshot(), mode: 'current' };
  await assert.rejects(server.run({ ...request, argv: command }), /Only the mode/);
  await assert.rejects(server.run({ ...request, mode: 'unknown' }), /mode/);
  put('opaque.bin', Buffer.from([0, 1, 2]));
  await assert.rejects(server.run(request), /stale/);
  const unavailable = await server.run({ ...snapshot(), mode: 'current' });
  assert.equal(unavailable.status, 'inconclusive');
  assert.match(unavailable.summary, /binary/);
  const { report, state } = review(() => 'rejected');
  const empty = await server.run({ mode: 'accepted', fingerprint: report.fingerprint, decisions: state.exportJSON() });
  assert.equal(empty.status, 'inconclusive');
  assert.match(empty.summary, /Accept at least/);
  assert.equal(existsSync(marker), false);
});

test('stdout is bounded, skipped and empty reports stay inconclusive, and no arbitrary logs are replayed', async t => {
  const { snapshot, runner } = fixture(t);
  const request = { ...snapshot(), mode: 'base' };
  const cases = [
    [plain("console.error('private');console.log('internal-only')"), 'exit', 'inconclusive', /individual/],
    [plain('process.exit(9)'), 'exit', 'failed', /failed/],
    [plain("console.log('TAP version 13\\n1..0')"), 'tap', 'inconclusive', /no tests/],
    [plain("console.log('ok 1 - skipped # SKIP\\n1..1')"), 'tap', 'inconclusive', /skipped/],
    [plain("console.log('ok 1 - broken\\n1..2')"), 'tap', 'inconclusive', /incomplete/],
    [plain("console.log('not ok 1 - failure\\n1..1')"), 'tap', 'failed', /failed/],
    [plain("console.log('<testsuite tests=\"1\"><testcase name=\"run\"/></testsuite>')"), 'xml', 'passed', /passed/],
    [plain("process.stdout.write('x'.repeat(5*1024*1024))"), 'none', 'inconclusive', /limit/],
    [plain('setInterval(()=>{},1000)'), 'none', 'inconclusive', /timed out/, 200],
    [['missing-workbench-test-program-0000'], 'none', 'inconclusive', /start/],
  ];
  for (const [argv, kind, status, reason, timeout] of cases) {
    const result = await runner(argv, timeout).run(request);
    assert.equal(result.runs[0].kind, kind, JSON.stringify(result));
    assert.equal(result.status, status, JSON.stringify(result));
    assert.match(result.summary, reason);
    assert.doesNotMatch(JSON.stringify(result), /internal-only|private|console\.log/);
  }
});

test('result labels and tests are bounded and never contain raw credential assignments', async t => {
  const { snapshot, runner } = fixture(t);
  const argv = plain("for(let i=1;i<251;i++) console.log('ok '+i+' - test'+i);console.log('not ok 251 - password=do-not-print\\n1..251')");
  const r = await runner(argv).run({ ...snapshot(), mode: 'accepted' });
  assert.equal(r.runs[0].counts.total, 251);
  assert.equal(r.runs[0].tests.length, 200);
  assert.equal(r.runs[0].truncated, true);
  assert.equal(r.runs[0].tests[0].status, 'failed');
  assert.doesNotMatch(JSON.stringify(r), /do-not-print/);
});

test('a concurrent request cannot start, source edits during execution stop the comparison and invalidate success', async t => {
  const { snapshot, runner, put } = fixture(t);
  const request = { ...snapshot(), mode: 'compare' };
  const argv = plain("setTimeout(()=>console.log('ok 1 - ran\\n1..1'),150)");
  const service = runner(argv);
  argv[2] = 'process.exit(1)';
  const promise = service.run(request);
  await assert.rejects(service.run(request), /already/);
  put('app.cjs', 'module.exports = 88;\n');
  const report = await promise;
  assert.equal(report.runs[0].status, 'passed');
  assert.equal(report.stale, true);
  assert.equal(report.status, 'inconclusive');
  assert.equal(report.runs.length, 1);
});

test('an identical full and accepted patch with conflicting observations stays inconclusive', async t => {
  const { runner, path, snapshot } = fixture(t);
  const argv = plain([
    "const fs = require('node:fs'), state = process.argv[1]",
    "const attempt = fs.existsSync(state) ? Number(fs.readFileSync(state,'utf8')) + 1 : 1",
    "fs.writeFileSync(state, String(attempt))",
    "console.log((attempt === 2 ? 'not ' : '') + 'ok 1 - fluctuating\\n1..1')",
  ].join(';'));
  argv.push(path('counter.txt'));
  const report = await runner(argv).run({ ...snapshot(), mode: 'compare' });
  assert.equal(report.status, 'inconclusive');
  assert.match(report.summary, /same patch/);
});
