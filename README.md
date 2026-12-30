# AI Change Reviewer

**An agent simplified a test. It still passes. Which bugs would it miss now?**

AI Change Reviewer checks local Git changes for outdated test results, edits outside the requested scope and signs of weaker tests. For SQLite saves, you can also run the old and proposed tests against the same three storage faults and see which mistakes now go unnoticed. No account, model or uploaded diff is needed.

[![Tests](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml/badge.svg)](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml) [![Node 22+](https://img.shields.io/badge/node-22%2B-155b48)](https://nodejs.org/) [![License MIT](https://img.shields.io/badge/license-MIT-185456)](LICENSE) ![Zero runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-185456)

## Challenge a passing test

In the [game checkpoint example](examples/progress/save.mjs), an edit removes one assertion. Both versions reopen the database and find the right player. Only the original checks the saved level.

| SQLite trial | Original test | Edited test |
| --- | --- | --- |
| Normal save | Passes | Passes |
| Progress disappears | Fails | Fails |
| Progress moves to another player | Fails | Fails |
| Correct player, wrong level | Fails | **Passes twice** |

The reviewer returns exit code 1 and shows the missing check. See the [standalone comparison report](docs/save-challenge.html). To run the example yourself, use Node.js 22.13 or later with `node:sqlite` enabled from this 1.1.0 source checkout. No install is required.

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

With Node.js 22+ and Git, try the [1.0.0 release](https://github.com/theihtishaam/ai-change-reviewer/releases/tag/v1.0.0) directly from GitHub. That release includes the Git review commands below. The save challenge requires 1.1.0.

```sh
npm install --global https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.0.0/theihtisham-ai-change-reviewer-1.0.0.tgz
acr demo --format html --out sample-review.html
```

Prefer a one-time preview? Download [theihtisham-ai-change-reviewer-1.0.0.tgz](https://github.com/theihtishaam/ai-change-reviewer/releases/download/v1.0.0/theihtisham-ai-change-reviewer-1.0.0.tgz) and run `npm exec --yes --package=./theihtisham-ai-change-reviewer-1.0.0.tgz -- acr demo` in the download folder.

Open `sample-review.html` in a browser. The sample has a passing lint check, a stale checkout test and a missing integration check. The agent also touched production settings outside its assignment.

[![Sample report showing a scope violation, skipped test and stale checkout result](https://raw.githubusercontent.com/theihtishaam/ai-change-reviewer/main/docs/preview.png)](docs/preview.png)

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
