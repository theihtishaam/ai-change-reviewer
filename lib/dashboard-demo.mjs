import { createHash } from 'node:crypto';
import { decide } from './decision.mjs';
import { attachDashboardDiff, dashboardBudget } from './dashboard-diff.mjs';
import { analyze } from './review.mjs';

// Run the same rules and hunk builder as a real review, entirely in memory.
export function dashboardDemo() {
  const files = [], findings = [], totals = { added: 0, removed: 0 };
  const budget = dashboardBudget();
  const version = text => text == null ? null : { mode: '100644', size: Buffer.byteLength(text) };
  const lines = text => text?.match(/[^\n]*\n|[^\n]+$/gu) ?? [];

  function add(path, before, after, previousPath) {
    const kind = previousPath ? 'renamed' : before == null ? 'added' : after == null ? 'deleted' : 'modified';
    const file = { path, kind, ...(previousPath && { previousPath }), test: path.startsWith('test/'), binary: false };
    const a = lines(before), b = lines(after);
    const change = analyze(file, a, b, findings);
    attachDashboardDiff(file, files.length + 1, version(before), version(after), a, b, change, budget, null, false, /(?!)/);
    files.push(file);
    totals.added += file.added;
    totals.removed += file.removed;
  }

  const retry = `const MAX_ATTEMPTS = 2;
const RETRYABLE = new Set([503]);

export async function checkout(order, send) {
  for (let attempt = 1; ; attempt++) {
    const res = await send(order);
    if (res.ok) return res;
    if (attempt >= MAX_ATTEMPTS) return res;
    if (!RETRYABLE.has(res.status)) return res;

    await pause(250);
  }
}

function pause(ms) {
  return new Promise(done => setTimeout(done, ms));
}
`;
  add('src/checkout/retry.mjs', retry, retry
    .replace('MAX_ATTEMPTS = 2', 'MAX_ATTEMPTS = 3')
    .replace('[503]', '[429, 503]')
    .replace('await pause(250);', "console.debug('Retry', order.id);\n    await pause(250 * 2 ** (attempt - 1));"));

  add('src/checkout/receipt.mjs', null, `export function receipt(order, response) {
  return {
    orderId: order.id,
    paid: response.ok,
    status: response.status,
  };
}
`);

  const test = `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from '../src/checkout/retry.mjs';

test('stops after two attempts', async () => {
  let calls = 0;
  const result = await checkout({ id: 42 }, () => {
    calls++;
    return { ok: false, status: 503 };
  });
  assert.equal(result.ok, false);
  assert.equal(calls, 2);
});
`;
  add('test/checkout.test.mjs', test, test
    .replace("test('stops after two", "test.skip('stops after three")
    .replace('calls, 2', 'calls, 3'));

  add('config/production.json', '{\n  "capturePayments": false\n}\n', '{\n  "capturePayments": true\n}\n');
  add('src/checkout/legacy-receipt.mjs', `export const receipt = order => ({ id: order.id });\n`, null);
  const docs = '# Checkout\n\nReuse the same order ID across retries.\n';
  add('docs/checkout.md', docs, docs, 'docs/billing.md');

  const fingerprint = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return decide({ base: 'c4392a8'.padEnd(40, '0'), fingerprint, files, findings, totals }, [
    { name: 'lint', status: 'passed', durationMs: 413, exitCode: 0 },
    { name: 'checkout', status: 'stale', durationMs: 1248, exitCode: 0 },
    { name: 'integration', status: 'missing' },
  ], ['src/checkout', 'test', 'docs'], true);
}
