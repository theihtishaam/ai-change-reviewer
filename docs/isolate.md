# Find a passing combination of changes

Use **Tests → Find regression** in [Studio](studio.md) or run an investigation in your terminal. It works on a local Git checkout regardless of which editor or agent produced the edits. No agent label is needed.

~~~sh
acr isolate --demo
~~~

[![Receipt formatting fails again when all edits return.](studio-isolate.png)](../README.md)

## Choose a trusted test command

Run from a trusted Git root. Use a small, deterministic test suite that can run from tracked files and the available runtime in a fresh copy. The example uses a Node.js test file committed on the base branch.

~~~sh
acr studio --trust-edits -- node --test --test-reporter=tap checkout.test.mjs
acr isolate --trust-edits --max-runs 16 --target "Receipts show cents as dollars" --format json --out ../trials.json --decisions ../selection.json -- node --test --test-reporter=tap checkout.test.mjs
~~~

Use one command at a time. The first starts Studio. The second runs the search in the terminal. Omit `--target` to use the first matching regression in sorted test-name order. Supply `--base` to select a different commit. The default is HEAD. Use `--timeout` for the per-trial timeout in milliseconds, from 100 to 600000, default 30000.

**Trust matters.** This executes code repeatedly as your user. A disposable working directory protects the original working files from the reviewer's patch operations. It cannot contain arbitrary code or external side effects. Use a disposable, isolated environment for unfamiliar code. Keep credentials, services, production data and network operations out of the suite. See the [workbench restrictions](workbench-tests.md).

## What the trials establish

1. Run the base and all edits twice each. Match tests by their unique names. The target must pass on the base and fail with all edits on both attempts. Different existing failures on the base are allowed.
2. Omit one file at a time, then pairs if needed. A candidate must pass every reported test, including any previously failing test. Another single-file combination may appear as an unconfirmed alternative.
3. Repeat the chosen combination twice in fresh copies. Restore the full change and require the original failure to return. Only the confirmed combination receives review decisions.
4. Inspect the file list and trial history. A combination can work because of an interaction. The result cannot identify a responsible person, prove root cause or guarantee global minimality.

In Studio, **Stop search** lets the current trial finish. **Export trials** saves test names, file paths, status, timing and identifiers. The export omits the decision document. Save it before leaving the page. **Preview selection** shows what will change. **Use selection** replaces the current review decisions and preserves notes. **Undo** reverses the import. Run **Test accepted** for a new review-bound report. Isolation never grants a passing badge to the full change.

## Limits and output

- A run budget of 4–40 bounds the work, with 16 by default. Four trials can detect a regression. A confirmed proposal needs at least eight trials. Increase the budget or narrow the checkout if a search stops early.
- Use flat TAP 13 or supported JUnit/TRX output with at most 200 uniquely named tests. A skipped, missing, added, duplicate or renamed test, inconsistent repeated result, incomplete report, or changed checkout prevents a confirmed proposal.
- The search declines common test, configuration, fixture and dependency edits, conflicts, unsupported content and paths referenced by the command. These are conservative checks. An unusual harness or a change to behavior outside the tested paths still needs human review.
- New output paths must be outside the checkout. Existing files are never replaced. `--format json` returns `acr-isolate/v1` with the chosen target, changed-file omissions, alternative observations, trial results, command digest and snapshot fingerprint. A confirmed result includes a serialized decision document. `--decisions` writes it separately only on confirmation. Keep reports private. Test names and paths may be sensitive.
- An exit code of **0** means a passing selection was confirmed while the complete change still failed. **1** means no matching target or passing combination was found. **2** means the investigation was inconclusive or the request invalid. Use ordinary test results for merge gates.
