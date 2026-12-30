import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { acceptedPatch } from '../lib/dashboard-diff.mjs';
import { reviewState } from '../lib/dashboard-state.mjs';
import { inspectDashboard } from '../lib/review.mjs';

const before = `export function subtotal(items) {
  let sum = 0;
  for (const item of items) {
    const cents = unitPrice(item.cents);
    sum += cents * item.quantity;
  }
  return sum;
}

function unitPrice(input) {
  // Normalize the price before multiplying.
  return Number(input);
}

export function total(items, tax) {
  return subtotal(items) + tax;
}

export function title() {
  return 'Invoice';
}
`;
const after = before.replace('unitPrice(item.cents)', 'unitPrice(item)')
  .replace('Number(input)', 'Number(input.cents)').replace('Invoice', 'Receipt');
const check = `import assert from 'node:assert/strict';
import { subtotal } from './cart.mjs';
assert.equal(subtotal([{ cents: 250, quantity: 3 }]), 750, 'subtotal in cents');
`;

test('an accepted caller needs its rejected price conversion even though the full edit passes', t => {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-selected-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'editing');
  mkdirSync(root);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'empty'), GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (args, cwd = root, input) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd, env, input, encoding: 'utf8', windowsHide: true });
  git(['init', '-q']);
  git(['config', 'core.autocrlf', 'false']);
  writeFileSync(join(root, 'cart.mjs'), before);
  writeFileSync(join(root, 'check.mjs'), check);
  git(['add', 'cart.mjs', 'check.mjs']);
  git(['commit', '-qm', 'base']);
  writeFileSync(join(root, 'cart.mjs'), after);

  const report = inspectDashboard(root);
  assert.deepEqual(report.files.map(f => f.path), ['cart.mjs']);
  const [file] = report.files;
  assert.equal(file.hunks.length, 3);
  const [caller, conversion, label] = file.hunks;
  const review = reviewState(report);
  review.decide(caller.id, 'accepted');
  review.decide(conversion.id, 'rejected');
  review.decide(label.id, 'rejected');
  const saved = review.exportJSON();

  // Each trial starts at the same commit. Exercise only this fixed test,
  // including the same assertion on the two deliberately broken subsets.
  function trial(name, additions, expectedExit) {
    const cwd = join(dir, name);
    git(['worktree', 'add', '--quiet', '--detach', cwd, report.base]);
    if (additions !== null) {
      const candidate = reviewState(report);
      candidate.importJSON(saved);
      for (const change of additions) candidate.decide(change.id, 'accepted');
      git(['apply', '--index', '-'], cwd, acceptedPatch(report.files, candidate.decisions));
      const actual = readFileSync(join(cwd, 'cart.mjs'), 'utf8');
      assert.ok(actual.includes('unitPrice(item)'));
      assert.equal(actual.includes('Number(input.cents)'), additions.includes(conversion));
      assert.equal(actual.includes('Receipt'), additions.includes(label));
    }
    assert.equal(readFileSync(join(cwd, 'check.mjs'), 'utf8'), check);
    const result = spawnSync(process.execPath, ['check.mjs'], { cwd, env, windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, expectedExit, name + '\n' + result.stderr);
    if (expectedExit) assert.match(result.stderr, /AssertionError.*subtotal in cents/);
    t.diagnostic(name + ' exited ' + result.status);
  }
  trial('base', null, 0);
  trial('full-edit', [conversion, label], 0);
  trial('accepted-only', [], 1);
  trial('accepted-plus-label', [label], 1);
  trial('accepted-plus-conversion', [conversion], 0);
  assert.equal(review.exportJSON(), saved);
  assert.equal(readFileSync(join(root, 'cart.mjs'), 'utf8'), after);
  assert.equal(git(['diff', '--cached', '--name-only']), '');
});
