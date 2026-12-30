import { readChecks } from './evidence.mjs';
import { inspect } from './review.mjs';

function normalizeScope(scope) {
  const path = scope.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/$/u, '');
  if (!path || path.split('/').some(segment => !segment || segment === '..' || segment === '.') ||
      /[?*:\x00-\x1f]/u.test(path)) throw new Error('Use repository-relative file or directory names with --allow. No patterns.');
  return path;
}

export function decide(diff, checks, allowed = [], demo = false) {
  const paths = allowed.map(normalizeScope);
  const findings = [...diff.findings];
  if (paths.length) {
    for (const file of diff.files) {
      for (const path of new Set([file.previousPath, file.path].filter(Boolean))) {
        if (!paths.some(prefix => path === prefix || path.startsWith(prefix + '/'))) {
          findings.unshift({ severity: 'high', title: 'Outside the agreed scope', path,
            detail: 'This path falls outside your allow list. Confirm why it changed before accepting the patch.' });
        }
      }
    }
  }
  const blocked = findings.some(f => f.severity === 'high') || checks.some(c => c.status !== 'passed');
  const verdict = blocked ? 'blocked' : !diff.files.length ? 'clean' : !checks.length || findings.length ? 'review' : 'checked';
  return { ...diff, findings, checks, verdict, demo };
}

export function review(root, options, collect = inspect) {
  const diff = collect(root, options.base);
  return decide(diff, readChecks(root, diff.fingerprint, options.require), options.allow);
}

export function demo() {
  const files = [
    { path: 'src/checkout/retry.mjs', kind: 'modified', added: 18, removed: 6, test: false },
    { path: 'src/checkout/receipt.mjs', kind: 'added', added: 21, removed: 0, test: false },
    { path: 'test/checkout.test.mjs', kind: 'modified', added: 3, removed: 9, test: true },
    { path: 'config/production.json', kind: 'modified', added: 1, removed: 1, test: false },
  ].map(file => ({ ...file, binary: false }));
  return decide({ base: 'c4392a8'.padEnd(40, '0'), fingerprint: 'b32d714ca5f8'.padEnd(64, '0'), files,
    totals: { added: 43, removed: 16 },
    findings: [
      { severity: 'high', title: 'Skipped or isolated test', detail: 'Confirm the full test suite still runs.', path: 'test/checkout.test.mjs', line: 42 },
      { severity: 'medium', title: 'Debug output added', detail: 'Check that the log excludes customer details.', path: 'src/checkout/retry.mjs', line: 19 },
    ] },
    [{ name: 'lint', status: 'passed', durationMs: 413, exitCode: 0 },
      { name: 'checkout', status: 'stale', durationMs: 1248, exitCode: 0 },
      { name: 'integration', status: 'missing' }], ['src/checkout', 'test'], true);
}
