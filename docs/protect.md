# Test protection across commits

Two pull requests remove different checks of the same discount. Each branch still catches an overcharge. Their combined suite passes on a healthy invoice **and** on the overcharge. `acr protect` checks which test IDs catch a specific wrong value on each revision.

Run the built-in example from any directory with Git 2.38 or newer and Node.js 22 or newer.

```sh
acr protect --demo
acr protect --demo --format json --out ../invoice-protection.json
```

The example creates temporary Git commits and invokes the bundled probe in fresh folders. It checks a $36 order with a $3 coupon, then replays $36 where the total should be $33. The two synthetic branches remove the coupon and receipt checks respectively.

| Version | Healthy run | Checks catching the overcharge |
| --- | --- | --- |
| Original | Pass | coupon-total, receipt-total |
| Change A | Pass | receipt-total |
| Change B | Pass | coupon-total |
| A + B | Pass | None |

Restore one of those checks or add an equivalent check in the combined version, then repeat the experiment. The command does not edit your branches.

## Try a real change

Use **trusted code only**. A probe runs as your user, with access to your environment, files and network. The temporary project is **not a sandbox**. Review all commits, the case and probe first. For code you do not trust, use a separate isolated environment with no credentials. A case never supplies shell commands.

From the root of a Git repository, choose local **committed** revisions. Uncommitted changes and the index are excluded. For two branches, use their single common merge base. To check which commit that is, run `git merge-base --all branch-a branch-b`. The reviewer will stop if the base differs or if Git cannot merge cleanly.

1. Place a case outside the repository, for example `../coupon.json`.

```json
{
  "requirement": "Apply the $3 coupon on a $36 invoice.",
  "fault": "The customer pays full price.",
  "expected": 3300,
  "wrong": 3600
}
```

2. Adapt a probe to the project. The executable receives two additional absolute paths, a read-only request by convention and an existing result file that it must truncate and fill. This example assumes the project exports a total calculator and a set of checks that return booleans. Reuse the actual test assertions from each revision, including the changed ones. A fixed external copy of the old assertions cannot expose lost checks.

```js
// probe.mjs, available at the same path in each revision
import { readFileSync, writeFileSync } from 'node:fs';
import { totalCents } from './checkout.mjs';
import { invoiceChecks } from './invoice-checks.mjs';

const [input, output] = process.argv.slice(2);
const request = JSON.parse(readFileSync(input, 'utf8'));
const original = totalCents({ subtotal: 3600, coupon: 'SAVE3' });
const observed = Object.hasOwn(request, 'replace') ? request.replace : original;
const tests = [];
for (const [id, check] of Object.entries(invoiceChecks)) {
  const passed = await check(observed);
  if (typeof passed !== 'boolean') throw Error('Probe expected a boolean check');
  tests.push({ id, status: passed ? 'passed' : 'failed' });
}
writeFileSync(output, JSON.stringify({ original, observed, tests }));
```

A minimal `invoice-checks.mjs` might export the following object. Change A removes the first check and B removes the second. For the comparison to reflect real protection, the project’s ordinary tests must use the same checks.

```js
export const invoiceChecks = {
  coupon: cents => cents === 3300,
  receipt: cents => (cents / 100).toFixed(2) === '33.00',
  amount: cents => Number.isSafeInteger(cents) && cents > 0,
};
```

3. Run one of the following. Replace `main` with the appropriate base commit when necessary.

```sh
acr protect --base main --a branch-a --case ../coupon.json --trust-edits -- node probe.mjs
acr protect --base main --a branch-a --b branch-b --case ../coupon.json --trust-edits --out ../protection.json -- node probe.mjs
```

Use `--allow src --allow tests` to require that **all changed paths** lie under those directories. This limits the scope of reviewed edits, not which paths a command can access. There is no automatic installation. Each copy contains committed regular files only, without Git metadata, ignored dependencies, symlinks or submodules. An absolute external adapter is also valid if it loads project files relative to its working directory. Git prepares a disposable merge using its standard local drivers, without repository hooks or user-specific merge driver configuration. The synthetic merge commit ID is for this trial and need not exist in the source repository.

## Probe contract

- The request is `{}` for healthy controls and `{"replace":3600}` for this fault. Use property presence for replacements, including zero, false and null.
- Return the unmodified application result as `original` and the actual tested value as `observed`. They must equal the case’s expected value on controls. Under replay, `original` must still equal the expected value and `observed` must equal the declared wrong value.
- Write one JSON object containing only `original`, `observed` and `tests`. Each of 1–4,096 executed checks needs a unique `id` and a `status` of `passed` or `failed`. Use stable IDs that local reviewers can recognize. Do not report an exception or a skipped test as a caught fault.
- Exit **0** after writing the result, even for failed assertions. A nonzero exit indicates an adapter or setup error. A successful exit alone is never evidence.
- Use unambiguous UTF-8 JSON up to 256 KiB, with unique keys, safe numbers and at most 64 levels. Each label or test ID is limited to 300 characters without control characters.
- Each revision runs two normal controls and two fault trials. Test order may change. Test identities must remain stable between control and fault within one revision. The observed outcomes must agree across repetitions. A changed source ref, unexpected value, missing output, timeout or inconsistent result prevents a conclusive verdict.
- `--timeout` limits each direct probe process to 100–120000 milliseconds. The default is 15000. The limit does not manage grandchildren.

## A migration or an intentional policy change?

When the base uses dollars and change A uses cents, set an exact unit conversion. Both the expected value and the wrong value are converted. Under this case, the new representation must still reject 3600.

```json
{
  "requirement": "The coupon price remains $33.",
  "fault": "The charge is $36.",
  "expected": 33,
  "wrong": 36,
  "scale": { "a": 100 }
}
```

Each optional multiplier for `base`, `a`, `b` or `combined` must be a positive safe integer. Only include IDs in the run. Unspecified revisions use the case’s original units. Scale requires safe integers before and after conversion. For a change in object shape, normalize both results and replayed values in the trusted probe.

If an approved policy actually **changes** the expected result, the single-change form accepts a revision-specific declaration. Replace the placeholder with the full hash from `git rev-parse branch-a`. This example tests whether an expired coupon still applies.

```json
{
  "requirement": "The original coupon reduces the invoice to $33.",
  "fault": "The original checkout charged full price.",
  "expected": 3300,
  "wrong": 3600,
  "approval": {
    "commit": "FULL_COMMIT_ID_OF_CHANGE_A",
    "reason": "Ticket 146 retires SAVE3 after its expiry date.",
    "expected": 3600,
    "wrong": 3300
  }
}
```

A declaration records a reviewer’s intent. It does not authenticate the reviewer. The tool never infers policy from the edited test. Both revisions must reject the fault for their respective contracts. Check the policy decision against the actual requirement before accepting the change.

## Read the verdict

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `combined-loss` | 1 | Both individual changes caught the fault and their combination missed it. |
| `protection-lost` | 1 | The original caught it and the final revision missed it. |
| `preserved` | 0 | At least one original check ID still catches the replay. |
| `moved` | 0 | A different set of check IDs now catches it. The evidence cannot distinguish a rename from a replacement. |
| `approved-change` | 0 | Both versions rejected their declared fault under a revision-specific policy change. |
| `inconclusive` | 2 | Evidence is incomplete or the original did not catch the fault. Invalid input and merge problems also return 2. |

The demo returns 0 when it demonstrates the intended combined loss. For a pair of branches the verdict applies to the combined version. Inspect the individual rows before merging a branch on its own.

`--format json` prints the report. `--out` writes the same JSON to a new file. Keep reports private. They include the requirement, fault label, changed paths, test IDs, commits and any approval reason. They omit raw values, commands, source code and child logs. Reports depend on honest probes and are unsigned. This one-case experiment cannot establish complete coverage, every business requirement or what a later merge queue will ship.
