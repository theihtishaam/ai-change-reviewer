import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseReport, tally } from '../lib/audit-report.mjs';
import { dockerArgs, parsePolicy } from '../lib/audit-run.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const parse = value => parseReport(Buffer.from(value));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|NODE_TEST_)/i.test(name)));

function run(cwd, status, ...args) {
  const result = spawnSync(process.execPath, [cli, 'audit', ...args], { cwd, windowsHide: true, env, encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, status, result.stderr + result.stdout);
  return result.stdout;
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'acr-audit-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, maxRetries: 3 }));
  const root = join(dir, 'checkout');
  mkdirSync(root);
  const git = (...argv) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'core.autocrlf=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...argv],
  { cwd: root, env: { ...env, GIT_CONFIG_GLOBAL: join(dir, 'empty'), GIT_CONFIG_NOSYSTEM: '1' }, windowsHide: true, encoding: 'utf8' }).trim();
  git('init', '-q', '--template=');
  const put = (name, data) => writeFileSync(join(root, name), data);
  mkdirSync(join(root, 'checks'));
  put('checks.txt', 'keep sort stable');
  put('checks/example.cjs', 'const test = require("node:test"); test("claim", () => {}); test("amount", () => {})');
  put('package.json', '{}');
  git('add', '.');
  git('commit', '-qm', 'test data');
  const call = (code, ...args) => run(root, code, ...args);
  const suite = (code, ...args) => JSON.parse(call(code, '--trust', '--format', 'json', ...args, '--',
    process.execPath, '--test', '--test-reporter=tap', 'checks/example.cjs'));
  return { root, put, git, call, suite };
}

test('audit handles TAP, pytest-style JUnit and .NET TRX, rejects inconsistent reports', () => {
  assert.deepEqual(parse('1..0'), []);
  assert.deepEqual(tally(parse('TAP version 13\nok 1 - p\nnot ok 2 - f\nok 3 - later # SKIP\n1..3')),
    { total: 3, passed: 1, failed: 1, skipped: 1 });
  const xml = '<?xml version="1.0"?><testsuites><testsuite name="p" tests="3" failures="1" skipped="1">' +
    '<testcase name="a &amp; b"/><testcase name="q"><skipped/></testcase><testcase name="z"><failure><![CDATA[<testcase/>]]></failure></testcase></testsuite></testsuites>';
  assert.deepEqual(parse(xml), [
    { id: 'p :: a & b', status: 'passed' }, { id: 'p :: q', status: 'skipped' }, { id: 'p :: z', status: 'failed' },
  ]);
  const trx = '<TestRun xmlns="example"><Results><UnitTestResult testName="p" outcome="Passed"/>' +
    '<UnitTestResult testName="s" outcome="NotExecuted"/></Results><ResultSummary outcome="Completed"><Counters total="2" passed="1"/></ResultSummary></TestRun>';
  assert.deepEqual(tally(parse(trx)), { total: 2, passed: 1, skipped: 1, failed: 0 });
  for (const invalid of ['passed', 'ok 1 - name\n1..2', '1..0\nok 1 - zero.mjs\n1..1', 'ok 1 - a\nok 2 - a\n1..2',
    'ok 1 - a\n1..1\n# fail 1', 'ok 1 - a\n1..1\nBail out!', '<testsuite><testcase name="a"/>', '<!DOCTYPE x><testsuite/>',
    xml.replace('failures="1"', 'failures="0"'), xml.replace('tests="3"', 'tests="2"'), trx.replace('total="2"','total="4"')]) {
    assert.throws(() => parse(invalid));
  }
});

test('demo catches a zero exit despite one skipped and one missing test', () => {
  const result = JSON.parse(run(tmpdir(), 0, '--demo', '--format', 'json'));
  assert.equal(result.status, 'blocked');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.missing, ['discount applies', 'receipt total matches']);
  assert.equal(result.counts.skipped, 1);
});

test('audits HEAD or exact index, checks baseline and policy, never runs unstaged local files', t => {
  const { root, put, git, call, suite } = fixture(t);
  const commit = git('rev-parse', 'HEAD');
  put('local.txt', 'not committed');
  const base = suite(0, '--expect', commit, '--out', '../base.json');
  assert.equal(base.tree, git('rev-parse', 'HEAD^{tree}'));
  assert.equal(base.counts.passed, 2);
  put('checks/example.cjs', 'const test = require("node:test"); test.skip("claim",()=>{}); test("added",()=>{})');
  put('package.json', '{"name":"changed"}');
  git('add', 'checks/example.cjs', 'package.json');
  put('checks/example.cjs', 'throw Error("must never run")');
  assert.equal(suite(1).issues[0].code, 'index-drift');
  const tree = git('write-tree');
  const staged = suite(1, '--baseline', '../base.json', '--staged', '--expect-tree', tree);
  assert.equal(staged.tree, tree);
  assert.deepEqual(staged.missing, ['claim','amount']);
  assert.deepEqual(staged.configChanges, ['package.json']);
  assert.deepEqual(staged.issues.map(i => i.code), ['skipped', 'missing', 'config']);
  assert.equal(readFileSync(join(root, 'checks/example.cjs'), 'utf8'), 'throw Error("must never run")');
  put('../policy.json', '{"requiredTests":["never"]}');
  assert.ok(suite(1,'--policy','../policy.json').issues.some(x => x.code === 'required'));
  call(2, '--trust', '--expect', 'bad', '--', process.execPath, '-e', 'process.exit(0)');
  call(2, '--', process.execPath, '-e', 'process.exit(0)');
  call(2, '--trust', '--report', 'package.json', '--', process.execPath, '--version');
  call(2, '--demo', '--format', 'json', '--format', 'text');
  git('add', '-N', 'local.txt');
  call(2, '--trust', '--staged', '--', process.execPath, '--version');
  assert.equal(existsSync(join(root, 'node_modules')), false);
});

test('unparseable, unsuccessful and zero-test commands cannot pass; a fresh report file is usable', t => {
  const { call } = fixture(t);
  const check = (status, code, ...args) => JSON.parse(call(status, '--trust', '--format', 'json', ...args, '--', process.execPath, '-e', code));
  assert.equal(check(1, 'console.log("1..0")').status, 'blocked');
  assert.equal(check(2, 'console.log("passed")').status, 'inconclusive');
  assert.equal(check(1, 'console.log("ok 1 - yes\\n1..1");process.exitCode=3').exitCode, 3);
  assert.equal(check(2, 'require("node:fs").writeFileSync("package.json","{} "); console.log("ok 1 - yes\\n1..1")').status, 'inconclusive');
  const write = 'require("node:fs").writeFileSync("run.xml", \'<testsuite><testcase name="test A"/></testsuite>\')';
  assert.equal(check(0, write, '--report', 'run.xml').counts.passed, 1);
});

test('detached approvals pin an exact record, expected commit and policy with independent keys', t => {
  const { call, put, suite, root } = fixture(t);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  put('../private.pem', privateKey.export({ type: 'pkcs8', format: 'pem' }));
  put('../public.pem', publicKey.export({ type: 'spki', format: 'pem' }));
  const r = suite(0, '--out', '../audit.json');
  const sign = ['--sign','../audit.json','--key','../private.pem','--out','../ok.sig'];
  call(0, ...sign);
  call(2, ...sign);
  const verify = ['--verify','../audit.json','--key','../public.pem','--signature','../ok.sig'];
  call(0, ...verify, '--expect', r.commit);
  call(2, ...verify, '--expect', r.tree);
  put('../different.json', '{"maxSkipped":1}');
  call(2, ...verify, '--policy', '../different.json');
  put('../audit.json', readFileSync(join(root,'../audit.json'),'utf8') + ' ');
  call(2, ...verify);
});

test('Docker uses a restricted read-only checkout. Policy rejects typos and weak minima', () => {
  for (const invalid of [{ minPassed: 0 }, { maxSkip: 1 }, { allowMissing: 'true' }]) assert.throws(() => parsePolicy(invalid));
  const args = dockerArgs('/scratch', 'node:22', ['node', '--test'], 'fixture');
  for (const opt of ['--pull=never','--network=none','--cap-drop=ALL','--read-only','--user=65534:65534']) assert.ok(args.includes(opt));
  assert.ok(args.includes('type=bind,src=/scratch,dst=/app,readonly'));
  assert.throws(() => dockerArgs('/scratch', '--privileged', ['node'], 'fixture'));
});
