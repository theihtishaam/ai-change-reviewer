import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { jsonFixture, parseRecord } from '../lib/replay-json.mjs';

const node = (code, ...args) => [process.execPath, '-e',
  "const fs = require('node:fs'), file = process.argv[1];\n" + code, '{record}', ...args];
const defaults = { kind: 'json', argv: node("fs.writeFileSync(file, 'true')"), checkArgv: node(''), timeoutMs: 10_000, expected: true };

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-test-json-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'source');
  mkdirSync(root);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  execFileSync('git', ['init', '-q', '--template='], { cwd: root, env, windowsHide: true });
  return { dir, root };
}

function inconclusive(row) {
  assert.deepEqual(Object.keys(row).sort(), ['exitCode', 'reason']);
  assert.equal(row.exitCode, null);
  assert.ok(row.reason);
  assert.doesNotMatch(row.reason, /private-sentinel/);
}

test('JSON values round-trip with sorted object keys and ordered arrays', () => {
  const parsed = parseRecord('{"z":[true,null,{"ü":"🌱","a":false}],"10":1.20,"2":12e-1,"__proto__":-0}');
  assert.equal(jsonFixture({ ...defaults, expected: parsed }).expectedValue,
    '{"10":1.2,"2":1.2,"__proto__":-0,"z":[true,null,{"a":false,"ü":"🌱"}]}');
  for (const expected of [null, false, 0, '', '["quoted"]', 0.1, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER]) {
    const value = jsonFixture({ ...defaults, expected }).expectedValue;
    assert.equal(parseRecord(value), expected);
  }
  assert.equal(parseRecord('"' + 'a'.repeat(262142) + '"').length, 262142);
  assert.doesNotThrow(() => parseRecord('['.repeat(64) + ']'.repeat(64)));
});

test('ambiguous, oversized, imprecise or malformed JSON is rejected without echoing its contents', () => {
  for (const text of [
    '{"private-sentinel":}', '{"a":{"b":true,"\\u0062":null}}', '{"a":1,"a" : 2}',
    '{"b":[{"\\u0061":1,"a":2}]}', '"\\udfff"', '{"\\ud800":1}', '1e999', '1e-999',
    '1.00000000000000001', '9007199254740993', '9007199254740992', '0.10000000000000001',
    '"' + '🌱'.repeat(65536) + '"', '['.repeat(65) + ']'.repeat(65), null,
  ]) {
    assert.throws(() => parseRecord(text), error => error.message.includes('JSON') && !error.message.includes('private-sentinel'));
  }
  for (const expected of [undefined, 1n, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, new Date(), Array(2), '\ud800',
    { x: undefined }, { [Symbol('x')]: true }, Object.defineProperty({}, 'hidden', { value: false })]) {
    assert.throws(() => jsonFixture({ ...defaults, expected }), /JSON/);
  }
});

test('both commands need one standalone record argument', () => {
  for (const name of ['argv', 'checkArgv']) {
    for (const args of [undefined, [], ['{record}'], ['node', '--out={record}'], ['node', '{record}', '{record}'], ['node', '\0', '{record}']]) {
      assert.throws(() => jsonFixture({ ...defaults, [name]: args }), /record/);
    }
  }
});

test('both commands get the same patch in separate copies and only the checker sees the replay', async t => {
  const { root, dir } = fixture(t);
  const patch = 'diff --git a/item b/item\nnew file mode 100644\n--- /dev/null\n+++ b/item\n@@ -0,0 +1 @@\n+fresh\n';
  const log = join(dir, 'commands');
  const track = `
    if (fs.readFileSync('item', 'utf8') !== 'fresh\\n') process.exit(7);
    fs.appendFileSync(process.argv[2], JSON.stringify([process.cwd(), file]) + '\\n');
  `;
  const argv = node(track + `
    fs.writeFileSync('item', 'dirty');
    fs.writeFileSync(file, ' { "z": [true, "🌱"], "n": 12.00 } ');
  `, log);
  const checkArgv = node(track + `
    const actual = fs.readFileSync(file, 'utf8');
    process.exitCode = actual === '{"n":12,"z":[true,"🌱"]}' ? 0 : actual === 'null' ? 1 : 7;
  `, log);
  const { expectedValue, measure } = jsonFixture({ ...defaults, root, argv, checkArgv, expected: { z: [true, '🌱'], n: 12 } });
  assert.deepEqual(await measure('empty', patch, null), { raw: expectedValue, saved: expectedValue, exitCode: 0 });
  assert.deepEqual(await measure('empty', patch, 'null'), { raw: expectedValue, saved: 'null', exitCode: 1 });
  const runs = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(runs.length, 4);
  assert.equal(new Set(runs.map(([cwd]) => cwd)).size, 4);
  assert.equal(new Set(runs.map(([, file]) => file)).size, 4);
  for (const [cwd, file] of runs) {
    assert.equal(basename(file), 'record.json');
    assert.equal(existsSync(cwd), false);
    assert.equal(existsSync(dirname(file)), false);
  }
  assert.deepEqual(readdirSync(root), ['.git']);
});

test('missing, malformed or replaced producer records and failed producers cannot support a verdict', async t => {
  const { root, dir } = fixture(t);
  const marker = join(dir, 'checked');
  const checkArgv = node("fs.writeFileSync(process.argv[2], 'invoked')", marker);
  for (const code of [
    '', "fs.writeFileSync(file, 'private-sentinel')", "fs.writeFileSync(file, Buffer.from([34, 255, 34]))",
    "fs.writeFileSync(file, 'true'.padEnd(262145))", "fs.writeFileSync(file, 'true'); process.exitCode = 1",
    "fs.renameSync(file, file + '.old'); fs.writeFileSync(file, 'true')",
    "fs.writeFileSync(file, 'true'); fs.linkSync(file, file + '.link')",
  ]) {
    const { measure } = jsonFixture({ ...defaults, root, argv: node(code), checkArgv });
    inconclusive(await measure('empty', ''));
    assert.equal(existsSync(marker), false);
  }
});

test('a checker cannot replace, rewrite or add whitespace to its record, or return an unrelated exit code', async t => {
  const { root } = fixture(t);
  for (const code of [
    "fs.writeFileSync(file, 'null')", "fs.appendFileSync(file, ' ')",
    "fs.renameSync(file, file + '.old'); fs.writeFileSync(file, 'true')", 'process.exitCode = 2',
  ]) {
    const { measure } = jsonFixture({ ...defaults, root, checkArgv: node(code) });
    inconclusive(await measure('empty', ''));
  }
});

test('producer timeouts are inconclusive', async t => {
  const { root } = fixture(t);
  const { measure } = jsonFixture({ ...defaults, root, argv: node('setTimeout(() => {}, 10000)'), timeoutMs: 100 });
  const row = await measure('empty', '');
  inconclusive(row);
  assert.match(row.reason, /timed out/);
});
