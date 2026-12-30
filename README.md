# AI Change Reviewer

**An agent fixed checkout and broke receipts. Which edit can you leave out?**

Review a Git checkout in one private dashboard. Find a passing combination of edits, carry decisions into the next revision and export an activity report by date and agent.

[![Tests](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml/badge.svg)](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml) [![Node 22+](https://img.shields.io/badge/node-22%2B-155b48)](https://nodejs.org/) [![License MIT](https://img.shields.io/badge/license-MIT-185456)](LICENSE) ![Zero runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-185456)

[**Open the Studio guide**](docs/studio.md) · [Agent activity reports](docs/activity.md) · [Recovery](docs/timeline.md) · [VS Code and MCP](docs/studio-clients.md) · [Offline challenge](#the-merge-challenge)

[![Studio shows a split diff of a coupon calculation with separate accept, reject, ignore and revert actions. The navigation includes tests, history and activity.](docs/studio-review.png)](docs/studio.md)

## Try the complete dashboard

The GitHub source is **1.6.0-rc.1**. Use Node.js 22+ and Git 2.38+. No model, API key, Shadow Brain install or package install is needed for this demo.

~~~sh
git clone https://github.com/theihtishaam/ai-change-reviewer.git
cd ai-change-reviewer
node cli.mjs studio --demo
~~~

Open the private URL printed in the terminal. The demonstration creates a temporary checkout with three tests and edits from two **synthetic** agents. Choose **Accept file** on `checkout.mjs`, open **Tests** and select **Compare three versions**.

| Version | Result | What happened |
| --- | --- | --- |
| Original commit | 2 of 3 passed | The store gives an ineligible customer a discount. |
| All edits | 2 of 3 passed | Eligibility is fixed, but a receipt displays cents as dollars. |
| Accepted fix | 3 of 3 passed | The eligibility fix works with the original receipt. |

Now select **Example B** and **Test without these files**. The trial leaves out both file versions labelled Example B. Compare the failing test names. Your review choices, working files and index stay intact. A label can include concurrent edits, so inspect the files before attributing a defect.

[![The same test command on the base, complete checkout and accepted edits. Two of three tests pass on the first two versions, then three of three on the selection.](docs/studio-tests.png)](docs/workbench-tests.md)

## Find a regression without discarding the good edits

Choose **Tests → Find regression**. In the demo, the original checkout and the complete change both pass two tests out of three. The failing test changes. Reviewer tries leaving out one or two files at a time, repeats the passing selection and restores all edits to reproduce the failure.

[![A ten-trial search isolates receipt.mjs. It keeps the coupon fix and a second edit from the same agent that changed receipts.](docs/studio-isolate.png)](docs/isolate.md)

**The result keeps `checkout.mjs` and `notes.md`.** Leaving out `receipt.mjs` makes all three tests pass. Preview the decision changes and choose **Use selection** or cancel. The selection is undoable and leaves your working files alone.

~~~sh
node cli.mjs isolate --demo
~~~

[How the search works](docs/isolate.md) · [Test evidence and limits](docs/workbench-tests.md)

## Continue after an agent edits again

Open the latest checkout, then **History → Continue review** on an earlier saved review. Studio previews the decisions and notes it can safely reuse. It preserves your current choices and flags shifted or ambiguous edits for review. Run new tests for the new snapshot. [See the matching rules](docs/carry.md).

## Use it on your project

To install the source build, run the following in your AI Change Reviewer clone. Then change to the Git root you want to review.

~~~sh
npm pack --ignore-scripts
npm install --global --ignore-scripts ./theihtisham-ai-change-reviewer-1.6.0-rc.1.tgz
acr --version
~~~

Run `acr studio` for local review and history. You can also use `acr dashboard --studio`. To enable file recovery and run a specific test suite in a **trusted** project, use this example for Node’s built-in test runner.

~~~sh
acr studio --enable-restore --trust-edits -- node --test --test-reporter=tap
~~~

- **Review** shows before and after, the resulting file, recommendations, notes and patch export. Ignoring a file version removes it from **Needs review**. It stays in **All files**. A new edit brings it back.
- **Tests** runs the terminal’s fixed command on fresh copies. A changed checkout or decision invalidates the corresponding evidence. [How results are counted](docs/workbench-tests.md)
- **History** lets you reopen earlier reviews, preview an eligible file, confirm its path and undo the restoration. [Recovery rules and storage limits](docs/timeline.md)
- **Activity** filters by inclusive UTC dates, agent, path and source. Export JSON, CSV or Markdown. [Tracking and attribution](docs/activity.md)

[![A date-filtered activity report groups observed file changes by declared agent. Git authors and unknown editors are separate.](docs/studio-activity.png)](docs/activity.md)

~~~sh
acr studio --agent "VS Code Copilot"
acr activity --from 2026-12-01 --to 2026-12-30 --format csv --out ../changes.csv
~~~

Stop Studio with Ctrl+C before running another command in the same terminal. Session labels cover newly observed changes. Git history uses explicit `AI-Agent:` trailers and lists Git authors separately. Unattributed changes remain unknown. Review [the evidence limits](docs/activity.md) before interpreting counts.

**Private by default.** Studio saves eligible source snapshots and review metadata locally. Use the printed link only on your machine. Optional tests execute trusted code with your account permissions. To avoid persistent Studio history, use `acr dashboard` for a standalone HTML snapshot. Real dashboards can contain source. Keep them private.

## The merge challenge

Two branches pass CI. Each removes a different test for the same discount. Merge both and a customer can pay **$36 instead of $33** without a single test failing.

**[Download the offline challenge](https://github.com/theihtishaam/ai-change-reviewer/raw/refs/heads/main/docs/merge-lab.html)** · [Compare two fixes](#compare-fixes-without-seeing-the-names) · [Review your own code](#review-your-own-code) · [Inspect the visual demo](https://github.com/theihtishaam/ai-change-reviewer/raw/refs/heads/main/docs/visual.html)

Save the HTML and open it in a browser. Predict the outcome, reveal the tests that caught the overcharge and try the **Fix arena** tab. The examples use synthetic code and run offline without an account or model key.

[![All four normal runs passed. Two tests caught the bug originally, one caught it on each branch and none caught it after the merge.](docs/merge-lab.png)](docs/merge-lab.html)

Run `acr lab --demo` to reproduce the exercise from temporary revisions. [Earlier GitHub releases](https://github.com/theihtishaam/ai-change-reviewer/releases) and [npm versions](https://www.npmjs.com/package/@theihtisham/ai-change-reviewer?activeTab=versions) may differ from the source.

## More review tools

| Question | Start here | What you can inspect |
| --- | --- | --- |
| Did two good branches remove the last check for a bug? | [`acr protect --demo`](docs/protect.md) | Original, A, B and the merge, with the tests that caught a declared fault |
| Did a test get weaker or did the requirement change? | [Compare protection](docs/protect.md) | Lost or moved checks, approved changes tied to a commit and inconclusive results |
| Which agent’s fix actually works? | [`acr arena --demo`](docs/arena.md) | Blind comparison of commits and selected edits against the same examples |
| Can I find an input that proves a reviewer wrong? | [Boundary probes and predictions](docs/arena.md#check-a-reviewers-predictions) | Measured outputs, confirmed and contradicted predictions, and a small failing input |
| Is every ticket item covered? | [`--ticket` and `--allow`](docs/arena.md#define-the-expected-behavior) | Unverified requirements, failed cases and changes outside approved paths |
| Will an old bug return with the next change? | [`--remember`, `--history` and `--holdout`](docs/arena.md) | Replayed failures and extra cases, with optional [Shadow Brain history](docs/arena.md#bring-in-previous-attempts) |
| Can the patch be smaller? | [`acr reduce`](docs/reduce.md) | A separate patch and decisions, with a log of the edits omitted and retested |
| Did tests disappear behind a successful exit? | [`acr audit --demo`](docs/audit.md) | Test counts, skipped checks, baseline drift, staged content, policy and detached signatures |
| What changed on screen? | [`acr visual --demo`](docs/visual.md) | Screenshots, changed pixels, mobile overflow and replayed browser steps |
| Can I watch an agent edit files? | [`acr live`](docs/live.md) | A local dashboard with snapshot history and explicit refresh |
| Can I bring another assistant? | [`acr clients` and `acr ask`](docs/clients.md) | Local protocol checks, a trusted adapter or a manual JSON handoff |
| Can others rerun the same comparison? | [`acr benchmark --demo`](examples/arena/checkout.json) | A public, versioned 13-case checkout benchmark and a [working adapter](examples/arena/adapter.mjs) |

## Compare fixes without seeing the names

One fix gives the discount to ineligible orders. Another permits negative charges. Each passes **9 of 13** cases. The combined implementation passes **13 of 13**. These numbers come from three bundled JavaScript examples. Run actual candidate commits to evaluate your own agents.

[![The arena compares three anonymous fixes on a zero-price order. One produces a negative total.](docs/arena.png)](docs/arena.md)

~~~sh
acr arena --demo --html checkout.html
acr benchmark --init checkout.json
~~~

Select an input to see the expected answer and each actual result. Choose **Reveal names** when you are ready. On a real project, define the inputs and expected results independently, then provide an adapter that runs each candidate. The [worked example](docs/arena.md#run-your-first-real-comparison) includes a ticket, predictions, extra cases and a reference implementation.

## See what users would see

Both builds display a successful coupon message. Only one applies the discount. Drag the divider in the [downloadable visual comparison](https://github.com/theihtishaam/ai-change-reviewer/raw/refs/heads/main/docs/visual.html) to inspect the difference on desktop and mobile.

[![Side-by-side checkout comparison with an applied coupon. The total changes from $33 to $36.](docs/visual-comparison.png)](docs/visual.md)

Opening the saved example needs only a browser. Capturing your own local apps requires a separate [Playwright installation and a supported Chromium browser](docs/visual.md).

## Review your own code

For lighter review modes, run these from the root of a Git checkout. Use `dashboard` for one offline snapshot or `live` for a session-only watcher. Both work independently of Studio.

~~~sh
acr dashboard --base HEAD
acr live --base HEAD
~~~

Open the printed URL. Review files and individual edits, compare before and after, then export just the accepted changes. Save decisions and reports outside your checkout. The dashboard leaves your files and index untouched.

[![An offline checkout review with separate agent recommendations for a retry limit and a debug log. Both changes are pending, with their own Accept and Reject buttons.](docs/agent-review.png)](docs/agent-review.html)

Press **A** for **Agent review**. Preview the brief, choose **Copy prompt**, and paste it into an assistant that can return JSON. Paste the reply back and select **Add notes**. Only you decide which edits enter the patch. Use `acr clients` to check generated MCP launchers, or [connect a trusted local adapter](docs/clients.md). Launcher checks do not call vendor models.

**Privacy and execution.** Source sharing starts off. Briefs still include paths and review metadata. Keep real dashboards, screenshots, patches, reports and private URLs local. A trusted adapter or command can read files and use the network. Temporary copies share your user permissions. Only run code you trust. A passing result applies to the specific cases and revisions tested.

## Choose how to review

| Your setup | Start here |
| --- | --- |
| Chat, web or offline assistant | Try `acr handoff --demo` and the [two-note JSON example](docs/agent-review.md#exchange-json-from-a-terminal). No client integration is required. |
| Local MCP client | Run `acr doctor --client codex`, then `acr config --client codex --root /path/to/git`. Substitute your [client ID](docs/agent-clients.md). |
| Codex with restricted subprocess access | Use [authenticated loopback HTTP](docs/agent-review.md#codex-over-local-http). Earlier checks used Codex CLI 0.174.0 on Windows. |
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
| Bug Replay | Select two omitted edits, download a case template, run the explicit command and load the measured outcomes. |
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

## Boundaries for working-tree review

- Review compares the **final working tree** to the selected base. It includes non-ignored untracked files. A partially staged commit can differ from what you tested. Review a clean checkout of the intended revision to assess that revision alone.
- Fingerprints cover the base, changed paths, modes and file content. Ignored files, environment variables, services and transient edits reverted between snapshots are outside that evidence. The command, its arguments and its output are not saved in the evidence records.
- Each check name keeps one latest record in `.ai-change-reviewer/`. Keep it local. A checksum helps detect corruption. A writer who controls the directory can fabricate evidence. Run fresh checks in trusted CI for independent verification.
- The reviewer skips text analysis of binary files, links and files over 4 MiB. Edited moves can appear as a deletion and an addition. Large rewrites can produce estimated line counts. Sparse, conflicted and submodule checkouts require separate review. Git content filters are not run.
- Inspect reports before sharing. They include file paths, check names and revision identifiers. Ordinary review reports omit source excerpts, but a command you run can print its own output.

## Development

Run `npm test` with Node.js 22 or newer and Git 2.38+ on your PATH. Tests create disposable repositories. Run the optional browser suite separately to avoid test-runner contention. Set `ACR_BROWSER_TESTS` to an absolute path to a trusted Playwright installation with Chrome available, then run `node --test --test-concurrency=1 test/studio-browser.test.mjs test/live.test.mjs test/visual.test.mjs`. See [the visual guide](docs/visual.md) for browser requirements. Use `npm pack --dry-run --ignore-scripts` to inspect the package. [MIT License](LICENSE).
