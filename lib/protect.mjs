import { closeSync, fstatSync, lstatSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { parseRecord } from './replay-json.mjs';
import { runTrial } from './verify-runner.mjs';
import { privateDir, withCommits, withInvoice } from './protect-git.mjs';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const only = (x, allowed) => object(x) && Object.keys(x).every(key => allowed.includes(key));
const label = s => typeof s === 'string' && s.trim() !== '' && s.length <= 300 &&
  !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(s);

function validatedValues(spec, rows) {
  if (!only(spec, ['requirement', 'fault', 'expected', 'wrong', 'scale', 'approval']) ||
      !label(spec.requirement) || !label(spec.fault) || !Object.hasOwn(spec, 'expected') ||
      !Object.hasOwn(spec, 'wrong') || same(spec.expected, spec.wrong)) {
    throw Error('Supply a named requirement and fault with distinct expected and wrong values.');
  }
  if (spec.scale !== undefined && !only(spec.scale, rows.map(row => row.id))) {
    throw Error('Use only the current variant IDs in scale.');
  }
  const approval = spec.approval;
  if (approval !== undefined && (rows.length !== 2 || !only(approval, ['commit', 'reason', 'expected', 'wrong']) ||
      approval.commit !== rows[1].commit || !label(approval.reason) || !Object.hasOwn(approval, 'expected') ||
      !Object.hasOwn(approval, 'wrong') || same(approval.expected, approval.wrong) || same(approval.expected, spec.expected))) {
    throw Error('A changed requirement needs one full A commit ID, a reason, a changed expected value and a distinct fault value.');
  }
  return rows.map(({ id }) => {
    const values = id === 'a' && approval ? approval : spec;
    const factor = spec.scale?.[id];
    const convert = value => {
      if (factor === undefined) return value;
      if (!Number.isSafeInteger(factor) || factor < 1 || !Number.isSafeInteger(value) ||
          !Number.isSafeInteger(value * factor)) throw Error('Only exact, positive integer unit multipliers on safe integers are supported.');
      return value * factor;
    };
    return { expected: convert(values.expected), wrong: convert(values.wrong) };
  });
}

function readOutput(file, fd) {
  // Read the original descriptor only. Do not follow an adapter's replacement path.
  const info = fstatSync(fd, { bigint: true });
  const disk = lstatSync(file, { bigint: true });
  if (!disk.isFile() || disk.dev !== info.dev || disk.ino !== info.ino || info.nlink !== 1n ||
      info.size < 1n || info.size > 262144n) throw Error();
  const bytes = Buffer.alloc(Number(info.size) + 1);
  if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length - 1) throw Error();
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, -1));
}

function evidence(data, values, inject) {
  if (!only(data, ['original', 'observed', 'tests']) || !same(data.original, values.expected) ||
      !same(data.observed, inject ? values.wrong : values.expected)) {
    return { reason: 'The probe did not confirm the expected original and observed values.' };
  }
  const valid = t => only(t, ['id', 'status']) && label(t.id) && ['passed', 'failed'].includes(t.status);
  if (!Array.isArray(data.tests) || !data.tests.length || data.tests.length > 4096 ||
      !data.tests.every(valid) || new Set(data.tests.map(t => t.id)).size !== data.tests.length) {
    return { reason: 'The probe needs at least one executed test with unique IDs and explicit outcomes.' };
  }
  return {
    tests: data.tests.map(t => t.id).sort(),
    failures: data.tests.filter(t => t.status === 'failed').map(t => t.id).sort(),
  };
}

async function observe(root, commit, argv, timeoutMs, values, inject) {
  return privateDir(async dir => {
    const input = join(dir, 'input.json'), output = join(dir, 'result.json');
    const payload = JSON.stringify(inject ? { replace: values.wrong } : {});
    const fds = [];
    try {
      for (const path of [input, output]) fds.push(openSync(path, 'wx+', 0o600));
      writeFileSync(fds[0], payload);
      const execution = await runTrial(root, commit, '', [...argv, input, output], timeoutMs);
      if (execution.status !== 'passed') {
        return { reason: execution.reason || 'The probe did not complete. Report assertion failures in JSON and exit zero.' };
      }
      if (readOutput(input, fds[0]) !== payload) return { reason: 'The probe changed the replay input.' };
      return evidence(parseRecord(readOutput(output, fds[1])), values, inject);
    } catch {
      return { reason: 'Missing or malformed probe output. Use the documented UTF-8 JSON protocol.' };
    } finally {
      for (const fd of fds) closeSync(fd);
    }
  });
}

function summarize(rows, approval) {
  const base = rows[0], last = rows.at(-1);
  if (base.fault !== 'caught') {
    return ['inconclusive', 'The original suite did not detect this fault. No prior protection was established.', []];
  }
  if (approval) {
    return last.fault === 'caught'
      ? ['approved-change', 'The changed requirement is declared for this commit. Both suites rejected their respective fault.', []]
      : ['inconclusive', 'The changed requirement was declared, but its new fault was missed.', []];
  }
  if (last.fault === 'missed') {
    if (rows.length === 4 && rows[1].fault === 'caught' && rows[2].fault === 'caught') {
      const [, a, b] = rows;
      return ['combined-loss', 'Each change alone detects the fault. The combined suite passes even with the wrong result.', [
        'Keep A and restore the protection from ' + a.caughtBy.join(', ') + '.',
        'Keep B and restore the protection from ' + b.caughtBy.join(', ') + '.',
        'Or add an equivalent assertion to the merge. Verify the revised combination before shipping.',
      ]];
    }
    return ['protection-lost', 'The original suite detected this fault and the final suite missed it.', [
      'Inspect the original checks: ' + base.caughtBy.join(', ') + '. Restore an equivalent check and rerun.',
    ]];
  }
  const moved = !last.caughtBy.some(id => base.caughtBy.includes(id));
  const risk = rows.slice(1, -1).filter(row => row.fault === 'missed').map(row => row.label);
  return [moved ? 'moved' : 'preserved',
    (moved ? 'Different test IDs now catch this fault.' : 'An original test ID still catches this fault.') +
    (risk.length ? ' Do not rely on ' + risk.join(' or ') + ' alone for this case.' : ''), []];
}

async function exercise(root, snapshots, stable, spec, argv, timeoutMs, demo) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000 ||
      !Array.isArray(argv) || !argv.length || argv.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
      !argv[0].trim()) throw Error('Supply a trusted executable and a timeout of 100 to 120000 ms.');
  const inputs = validatedValues(spec, snapshots);
  const variants = snapshots.map(row => ({ ...row, normal: 'inconclusive', fault: 'inconclusive',
    tests: [], caughtBy: [], runs: 0 }));
  const finish = (verdict, detail, remedies = []) => ({
    format: 'acr-protect/v1', demo, requirement: spec.requirement, fault: spec.fault,
    ...(spec.approval ? { approval: { commit: spec.approval.commit, reason: spec.approval.reason } } : {}),
    verdict, detail, remedies, variants, runs: variants.reduce((count, row) => count + row.runs, 0),
  });
  for (const inject of [false, true]) {
    for (const [i, row] of variants.entries()) {
      const unclear = reason => finish('inconclusive', row.label + (inject ? ' replay. ' : ' control. ') + reason);
      let first;
      for (let trial = 0; trial < 2; trial++) {
        const outcome = await observe(root, row.commit, argv, timeoutMs, inputs[i], inject);
        row.runs++;
        if (outcome.reason) return unclear(outcome.reason);
        if (first && !same(first, outcome)) return unclear('The repeated observations disagreed.');
        first = outcome;
      }
      if (!inject) {
        row.tests = first.tests;
        row.normal = first.failures.length ? 'failed' : 'passed';
        if (row.normal === 'failed') return unclear('Fix the normal test failure before comparing protection.');
      } else {
        if (!same(row.tests, first.tests)) return unclear('Different tests ran under the fault.');
        row.caughtBy = first.failures;
        row.fault = first.failures.length ? 'caught' : 'missed';
      }
    }
  }
  if (!stable()) return finish('inconclusive', 'A source ref changed during the experiment. Run again.');
  return finish(...summarize(variants, spec.approval));
}

export async function protect({ root, base, a, b, allow, spec, argv, timeoutMs = 15000, trustEdits }) {
  if (trustEdits !== true) throw Error('Use --trust-edits only with trusted committed code and a trusted probe.');
  return withCommits({ root, base, a, b, allow },
    (dir, rows, stable) => exercise(dir, rows, stable, spec, argv, timeoutMs, false));
}

export async function protectDemo({ timeoutMs = 15000 } = {}) {
  return withInvoice((dir, rows, stable) => exercise(dir, rows, stable, {
    requirement: 'A $3 coupon reduces a $36 invoice to $33.',
    fault: 'The customer is charged $36 despite the coupon.',
    expected: 3300, wrong: 3600,
  }, [process.execPath, 'probe.mjs'], timeoutMs, true));
}
