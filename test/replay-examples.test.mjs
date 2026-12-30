import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { displayRows } from '../lib/dashboard-lines.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';
import { examples, withExample } from '../lib/replay-examples.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
const sqlite = (major > 22 || (major === 22 && minor >= 13)) && process.getBuiltinModule('node:sqlite');
const cases = {
  invoice: [3300, 3600],
  api: [{ status: 200, body: { items: ['A12'] } }, { status: 200, body: { items: [] } }],
  permissions: [{ read: true, write: false }, { read: true, write: true }],
  sqlite: ['12', '1'],
};

function run(root, argv, path) {
  const [node, script, placeholder] = argv;
  assert.equal(node, process.execPath);
  assert.ok(['{record}', '{db}'].includes(placeholder));
  const result = spawnSync(node, [script, path], {
    cwd: root, windowsHide: true, encoding: 'utf8', timeout: 15000,
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result.status;
}

// Exercise the complete programs for each dashboard selection without paying
// the cost of recreating a Git repository for every individual command.
for (const [name, [expected, bad]] of Object.entries(cases)) {
  test(name + ' reproduces the error and separates the repair from the weaker test',
    { skip: name === 'sqlite' && !sqlite }, async () => {
      const directory = await withExample(name, ({ report, options }) => {
        const { root, reviewJSON, codeId, testId, argv, checkArgv, kind } = options;
        assert.equal(kind, name === 'sqlite' ? 'sqlite' : 'json');
        assert.deepEqual(kind === 'sqlite' ? options.expectedValue : options.expected, expected);
        assert.ok(!report.findings.some(f => f.severity === 'high'));
        const review = reviewState(report);
        review.importJSON(reviewJSON);
        assert.equal(review.status(codeId), 'rejected');
        assert.equal(review.status(testId), 'rejected');
        assert.equal(review.summary().acceptedChanges, 1);
        const selected = review.decisions;
        assert.equal(run(root, checkArgv ?? argv, join(root, 'missing')), 2, 'setup error');

        let observed;
        for (const [variant, choices, value, exit] of [
          ['base', {}, expected, 0],
          ['selection', selected, bad, 1],
          ['code', { ...selected, [codeId]: 'accepted' }, expected, 0],
          ['test', { ...selected, [testId]: 'accepted' }, bad, 0],
          ['both', { ...selected, [codeId]: 'accepted', [testId]: 'accepted' }, expected, 0],
        ]) {
          for (const file of report.files) {
            const lines = displayRows(file, 'result', choices).filter(row => row.right).map(row => row.right.text);
            writeFileSync(join(root, file.path), lines.join('\n') + '\n');
          }
          const path = join(root, variant + '.' + kind);
          if (kind === 'json') {
            assert.equal(run(root, argv, path), 0, variant);
            assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), value, variant);
            assert.equal(run(root, checkArgv, path), exit, variant);
            if (variant === 'selection') observed = path;
            if (variant === 'code' || variant === 'both') {
              assert.equal(run(root, checkArgv, observed), variant === 'code' ? 1 : 0, 'replay ' + variant);
            }
          } else {
            const db = new sqlite.DatabaseSync(path);
            try {
              db.exec(options.schema);
              assert.equal(run(root, argv, path), exit, variant);
              const rows = db.prepare('SELECT player, level FROM progress').all();
              assert.deepEqual(rows.map(row => [row.player, row.level]), [['player-1', value]], variant);
            } finally { db.close(); }
          }
        }
        return root;
      });
      assert.equal(existsSync(directory), false);
    });
}

test('only bundled examples run and an async callback failure still cleans its repository', async () => {
  assert.deepEqual(examples, Object.keys(cases));
  for (const name of ['../invoice', '__proto__', '', 'constructor']) {
    await assert.rejects(withExample(name, assert.fail), /Choose one example/);
  }
  let root;
  await assert.rejects(withExample('invoice', async ({ options }) => {
    root = options.root;
    await Promise.resolve();
    assert.ok(existsSync(join(root, '.git')));
    throw new Error('Stop early');
  }), /Stop early/);
  assert.equal(existsSync(root), false);
});
