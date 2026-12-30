# AI Change Reviewer

**Get a second opinion from any assistant. Test the exact changes you keep.**

An agent changes a payment retry limit and adds a debug log in the same file. Keep the retry change, leave out the logging change, then run your check against that selection in a clean copy. If it fails, AI Change Reviewer can test which omitted edits restore a pass.

[![An offline checkout review with separate agent recommendations for a retry limit and a debug log. Both changes are pending, with their own Accept and Reject buttons.](docs/agent-review.png)](docs/agent-review.html)

**[Download the example HTML](docs/agent-review.html)** and open it in a browser. The example has four notes on a synthetic checkout. Each recommendation sits beside the change it refers to. Only your decisions put edits into the exported patch.

[![Tests](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml/badge.svg)](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml) [![Node 22+](https://img.shields.io/badge/node-22%2B-155b48)](https://nodejs.org/) [![License MIT](https://img.shields.io/badge/license-MIT-185456)](LICENSE) ![Zero runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-185456)

## Quick start with 1.3.0-rc.2

Use Node.js 22 or newer and Git. Install the [verified GitHub prerelease](https://github.com/theihtishaam/ai-change-reviewer/releases/tag/v1.3.0-rc.2) directly, or [download the offline demo](https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.3.0-rc.2/agent-review.html). [All four CI jobs passed](https://github.com/theihtishaam/ai-change-reviewer/actions/runs/52660374043) on Windows and Ubuntu with Node.js 22 and 24.

```sh
npm install --global https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.3.0-rc.2/theihtisham-ai-change-reviewer-1.3.0-rc.2.tgz
acr dashboard --demo
```

To try the current GitHub checkout without installing dependencies, run these commands.

```sh
git clone https://github.com/theihtishaam/ai-change-reviewer.git
cd ai-change-reviewer
node cli.mjs dashboard --demo
```

When the candidate is available on npm, install it with the `next` tag. To pin this version, replace `@theihtisham/ai-change-reviewer@next` with `@theihtisham/ai-change-reviewer@1.3.0-rc.2`.

```sh
npm install --global "@theihtisham/ai-change-reviewer@next"
acr --version
acr dashboard --demo
```

Open the printed file URL. Press **A** for **Agent review**, preview the brief, then choose **Copy prompt**. Paste it into any assistant that accepts text and returns JSON. Paste its reply back into the dashboard and choose **Add notes**. Your decisions stay intact and **Undo** reverses the import.

The dashboard works offline without a model or account. **Source sharing starts off.** The brief includes paths, change locations, findings and check counts. Inspect it before sharing, especially if you opt into changed lines and context.

From a source checkout, substitute `node /path/to/ai-change-reviewer/cli.mjs` for `acr`. For the **stable 1.2.0** dashboard, use the [GitHub archive](https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.2.0/theihtisham-ai-change-reviewer-1.2.0.tgz) or its [standalone demo](https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.2.0/review-dashboard.html). Agent review and Bug Replay are new in the 1.3.0 candidate.

## Choose how to review

| Your setup | Start here |
| --- | --- |
| Chat, web or offline assistant | Try `acr handoff --demo` and the [two-note JSON example](docs/agent-review.md#exchange-json-from-a-terminal). No client integration is required. |
| Local MCP client | Run `acr doctor --client codex`, then `acr config --client codex --root /path/to/git`. Substitute your [client ID](docs/agent-clients.md). |
| Codex with restricted subprocess access | Use [authenticated loopback HTTP](docs/agent-review.md#codex-over-local-http). This path worked with Codex CLI 0.174.0 on Windows. |
| Multiple coding agents | Add the optional Shadow Brain launcher to check project-local retry history when sharing is enabled. |

All 13 generated launcher pairs passed a disposable Git fixture. [See exactly what was tested](docs/agent-review.md#compatibility-checks), including the separate Codex, Claude Code and OpenCode client checks.

## Replay a real failure before accepting the test change

An invoice should cost $33 after a coupon. A refactor charges $36. One edit restores the discount. The other accepts any positive total. With both changes, the invoice looks correct and the test passes. When Bug Replay brings the $36 result back, only the original check catches it.

**[Open the measured invoice review](docs/bug-replay.html)** · [Run the five examples and inspect the trial rules](docs/bug-replay.md)

![Offline replay showing the source edit catching the error twice and the revised test missing it twice](docs/bug-replay.png)

Run the invoice demo with Git and Node.js 22.13 or newer.

```sh
acr replay --demo invoice --dashboard ../invoice.html
```

The demo runs real checks in disposable copies of a synthetic Git repository. Each source and test link jumps to its exact edit. The local workflow handles JSON output and SQLite inserts. The Python DBM recipe uses JSON readback. The review stays on your machine.

## Review a change in your browser

In the sample checkout, accept the retry limit change and reject the change containing the debug log. Switch to **Result** to see which lines will ship. Try **Undo**, attach a note and download the patch. The example includes a skipped test, a production setting and stale check evidence.

[![Reviewing two separate edits to one checkout file, with one accepted and one rejected](https://raw.githubusercontent.com/theihtishaam/ai-change-reviewer/main/docs/dashboard.png)](https://github.com/theihtishaam/ai-change-reviewer/blob/main/docs/review-dashboard.html)

In a real project, run this from the working tree root. Use the second form to check an assignment against a specific local revision.

```sh
acr dashboard
acr dashboard --base origin/main --allow src --allow test --require unit --out ../review.html
```

| In the dashboard | What you can do |
| --- | --- |
| Changed files | Search current and previous paths, filter by decision, notes or findings, and jump to a flagged line. |
| Split, Unified, Full file | Read changed lines in context, or expand both full versions. The highlighted text includes line numbers and missing final newlines. |
| Accept / Reject | Decide by file or by change block (a Git hunk). Creations, deletions, renames and permission changes stay together. File decisions override their individual blocks. |
| Result | Compare the original file to the version with only accepted edits. A rejected removal keeps the original lines. |
| Agent review | Choose all edits or the current file. Copy a prompt, download a brief and import proposed notes. Review sensitive information before sharing. |
| Bug Replay | In the 1.3.0 candidate, select two omitted edits, download a case template, run the explicit command and load the measured outcomes. |
| Save review / Load review | Save decisions, file paths and notes as JSON. Load them into the same snapshot later. The browser keeps unsaved edits in memory only. |
| Export patch | Preview and download just the accepted edits. Neither the working tree nor the Git index is changed. Apply the patch only to a clean copy of the displayed base after reviewing it. |

Use **/** to search, **J** and **K** to switch files, **N** to reach the next pending change and **Ctrl+Z** or **⌘+Z** to undo. Regenerate the dashboard after editing your project.

**Treat the HTML like a copy of your source.** It can contain unchanged lines from both versions. Store it outside the checkout, keep it private and remove it when finished. The reviewer withholds likely credentials, sensitive paths, binary files, links and files over 4 MiB. The combined preview budget is 8 MiB and 100,000 lines. A withheld file stays listed with a reason and cannot enter the patch. The filters can miss secrets or hide harmless text. The ordinary `acr review` reports omit source excerpts.

## Verify only the changes you accepted

Save the dashboard's decisions as `../review.json`. Run a trusted test at the project root. Use the same `--base` as the dashboard if you selected one.

```sh
acr verify --review ../review.json --out ../verification.json -- node --test
```

Open **Verify selection → Load verification** to inspect the result. Changed files or a different set of accepted edits invalidate the result. Use a fresh name for each output file. The CLI also supports `--format json` for automation.

**Optional diagnosis runs rejected and pending code.** Enable it only when you trust the complete change. Repeat any `--allow` restrictions so the diagnostic run can enforce your intended scope.

```sh
acr verify --review ../review.json --diagnose --max-trials 8 --out ../diagnosis.json -- node --test
```

The example below shows a caller now passing an entire item to a price helper. The accepted caller fails with the old helper. Restoring the conversion fixes the subtotal. An unrelated label change can stay out.

[![A failed selection, a passing full change, and a confirmed candidate pointing to the missing price conversion](https://raw.githubusercontent.com/theihtishaam/ai-change-reviewer/main/docs/verification.png)](https://github.com/theihtishaam/ai-change-reviewer/blob/main/test/selected-result.test.mjs)

- Each trial starts with regular files from the Git base and applies the selected patch to a temporary index. Your command runs in a fresh directory without Git metadata, ignored files or locally installed dependencies. No install or shell is added. Use a directly executable command that works in that environment.
- The command runs with your account and environment. **A temporary directory is not a sandbox.** Commands may access other files and services. Use trusted projects, decision records and tests. The default 30-second timeout applies to the direct child. Set `--timeout` in milliseconds from 100 to 600000.
- Diagnosis repeats the failure, checks the complete patch, then tries additions while keeping accepted edits fixed. It confirms a passing candidate twice. It skips the full control for incomplete content, high findings or omitted edits to recognized tests and command files. This cannot detect every way a configuration or helper changes what a test executes.
- The default budget is eight trials including controls and confirmation. Set `--max-trials` from 1 to 32. A budget can run out. A suggestion is evidence for the supplied command, not proof of a unique cause or the smallest possible fix. Review it and run the check again.
- Exit **0** means the selected command passed, **1** means the selection failed even if a candidate passed, and **2** means invalid input or an unresolved verification. A clean result does not establish coverage. Imported JSON is unsigned. Rerun trusted checks for an independent release decision.

See [the experiment and related tools](https://github.com/theihtishaam/ai-change-reviewer/blob/main/docs/selection-evidence.md) for a reproducible comparison.

## Challenge a passing test

In the [game checkpoint example](examples/progress/save.mjs), an edit removes one assertion. Both versions reopen the database and find the right player. Only the original checks the saved level.

| SQLite trial | Original test | Edited test |
| --- | --- | --- |
| Normal save | Passes | Passes |
| Progress disappears | Fails | Fails |
| Progress moves to another player | Fails | Fails |
| Correct player, wrong level | Fails | **Passes twice** |

The reviewer returns exit code 1 and shows the missing check. See the [standalone comparison report](docs/save-challenge.html). To run the example yourself, use Node.js 22.13 or later with `node:sqlite` enabled from this source checkout. No install is required.

```sh
node cli.mjs challenge --schema examples/progress/schema.sql --table progress --key player --field checkpoint --compare -- node examples/progress/save.mjs original --vs node examples/progress/save.mjs proposed
```

To start with a shorter example, use `node cli.mjs challenge --demo`. It compares a success response check with a fresh read of the saved data. It returns 0 only if it reproduces the expected contrast.

### Use your own test

Choose a trusted, isolated test that can open a file from the `ACR_DB` environment variable or another test database path such as `TEST_DB_PATH`. Supply a trusted SQL file that creates the empty table. The command should commit one insert with a nonempty text key and text value, then leave the file intact. Other columns are fine.

```sh
acr challenge --schema init.sql --table notes --key ref --field body -- node save-test.mjs
acr challenge --schema init.sql --table notes --key ref --field body --db-env TEST_DB_PATH --format html --out save.html -- python save_test.py
```

The reviewer sets up a fresh temporary SQLite database for every trial and uses a trigger to record the original insert. After two healthy controls it runs the same command twice per fault. Each time, a separate read-only connection checks the actual rows against the original insert. The report includes a parameterized SQL check you can adapt when a fault goes unnoticed.

| Exit | Meaning for real commands |
| --- | --- |
| 0 | Every verified fault produced a consistent nonzero exit. Inspect the failing assertions to confirm why. |
| 1 | At least one fault was independently verified twice while the command returned success twice. |
| 2 | Inconclusive or invalid. Check for a failed control, blocked mutation, missing insert, timeout or inconsistent outcomes. |

With `--compare`, provide two explicit commands separated by `--vs`. The exit code evaluates the proposed test, with any uncertainty on either side taking precedence. Use equivalent inputs and isolate other dependencies. The reviewer does not check out old code. The comparison measures changes in command outcomes. It cannot identify which edit caused them.

- Choose `--format text`, `json`, `markdown` or `html` before `--`. Add `--out FILE` to create a new report. JSON comparisons include `newlyMissed`, `newlyRejected` and `uncertain`. Reports omit row contents, command arguments and child output.
- Use `--timeout MS` to change the 15-second limit per direct child process. Commands run under your account with your environment and working directory. They can affect other files or services. Confirm your test actually uses the temporary database path before running it. Never point a challenge at a production service.
- This version targets one committed insert into an empty SQLite table. Updates, asynchronous writes after exit and tests that remove their own database are outside its scope. SQL identifiers must be simple names. The fixture rejects external-file SQL such as `ATTACH` and `VACUUM`. Only use trusted schema files.
- The independent read compares the stored result to what reached SQLite. Check your original request separately. If the application sent SQLite the wrong level in the first place, these trials alone cannot reveal that mistake.

## Try a Git review

For a source-free report with a summary of the checks and findings, run the following after installation.

```sh
acr demo --format html --out sample-review.html
```

Open `sample-review.html` in a browser. The sample has a passing lint check, a stale checkout test and a missing integration check. The agent also touched production settings outside its assignment.

[![Sample report showing a scope violation, skipped test and stale checkout result](docs/preview.png)](docs/preview.png)

## Check a real change

Suppose the agent's task was to fix checkout retries. It may edit the checkout module and its tests.

```sh
acr review --allow src/checkout --allow test
acr check unit -- node --test
acr review --allow src/checkout --allow test --require unit --strict
```

1. **Set the scope.** Any edit outside the listed files or directories receives a high-priority finding. Both ends of an exact rename count.
2. **Run a check you choose.** The check records the working tree fingerprint before and after the command. A change during the run makes the result stale.
3. **Review again after the last edit.** Even a previously successful check becomes stale if the fingerprint differs. Rerun that check on the version you intend to ship.

The reviewer uses local Git and deterministic rules. No model key, account, background service or uploaded diff is required. The name refers to the changes you are reviewing. The tool cannot identify who wrote a line.

### Watch a passing check go stale

In a disposable folder, create a tiny project. These commands use Node to write two example files and work in PowerShell and Bash.

```sh
mkdir acr-example
cd acr-example
git init
node -e "require('node:fs').writeFileSync('total.cjs','module.exports = 42')"
node -e "require('node:fs').writeFileSync('total.test.cjs','require(\x27node:assert/strict\x27).equal(require(\x27./total.cjs\x27),42)')"
acr check unit -- node --test total.test.cjs
acr review --require unit --strict
node -e "require('node:fs').writeFileSync('total.cjs','module.exports = 41')"
acr review --require unit --strict
```

The first review sees a current pass. The second exits 1 with a **stale** result. Running the check again exposes a failed assertion. No test ran during either review.

## Understand the result

| Check | Meaning |
| --- | --- |
| Passed | The named command exited zero and both snapshots agree with this review. |
| Failed | The command failed or did not finish successfully. |
| Stale | The checked snapshot differs from this review or changed during the run. |
| Missing | A required name has no recorded run in this checkout. |

The review looks for possible skipped tests, lost assertions, test deletion, merge markers, sensitive changes, debug output and other patterns. Findings need human review. A successful command can still run zero tests or make a weak assertion.

## Use it in a pull request

Compare to a locally available base commit using the same base for both steps. To isolate a branch's changes, supply its merge base. Local changes are included too.

```sh
acr check unit --base origin/main -- node --test
acr review --base origin/main --require unit --format markdown --out ../review.md
acr review --base origin/main --require unit --format json --strict
```

Review does not execute code from the checkout. The **check** command runs the exact executable and arguments you supply with your permissions. Run it only in a trusted checkout. Choose the test command yourself. Keep output files outside the reviewed tree or in an ignored directory. Existing reports are never overwritten.

| Option | Effect |
| --- | --- |
| `--base REF` | Use a local Git revision. Defaults to HEAD, or an empty baseline before the first commit. |
| `--allow PATH` | Permit one project-relative file or directory. Repeat for more paths. No globbing. |
| `--require NAME` | Require a recorded passing check. Repeat for each name. |
| `--format` | Choose text, Markdown, JSON or standalone HTML using lowercase names. |
| `--strict` | Exit 1 on high findings, failed, missing or stale checks, or changes with no recorded checks. Lower findings remain available for review. |

Exit 0 means the command completed under the selected rules. A failed or stale `check` also exits 1. Usage or inspection errors exit 2.

## Boundaries

- Review compares the **final working tree** to the selected base. It includes non-ignored untracked files. A partially staged commit can differ from what you tested. Review a clean checkout of the intended revision to assess that revision alone.
- Fingerprints cover the base, changed paths, modes and file content. Ignored files, environment variables, services and transient edits reverted between snapshots are outside that evidence. The command, its arguments and its output are not saved in the evidence records.
- Each check name keeps one latest record in `.ai-change-reviewer/`. Keep it local. A checksum helps detect corruption. A writer who controls the directory can fabricate evidence. Run fresh checks in trusted CI for independent verification.
- The reviewer skips text analysis of binary files, links and files over 4 MiB. Edited moves can appear as a deletion and an addition. Large rewrites can produce estimated line counts. Sparse, conflicted and submodule checkouts require separate review. Git content filters are not run.
- Inspect reports before sharing. They include file paths, check names and revision identifiers. Ordinary review reports omit source excerpts, but a command you run can print its own output.

## Development

Run `npm test` with Node.js 22 or newer and Git on your PATH. The tests use disposable Git repositories and the built-in Node test runner. [MIT License](LICENSE).
