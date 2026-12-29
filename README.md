# AI Change Reviewer

**Your agent said the tests passed. Then it edited one more file.**

AI Change Reviewer tells you which checks still apply to the working tree, which files changed outside the agreed scope, and where a test may have been weakened. It works on changes from people, Codex, Claude Code, Cursor, or any other editor.

[![Tests](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml/badge.svg)](https://github.com/theihtishaam/ai-change-reviewer/actions/workflows/test.yml) [![Node 22+](https://img.shields.io/badge/node-22%2B-155b48)](https://nodejs.org/) [![License MIT](https://img.shields.io/badge/license-MIT-185456)](LICENSE) ![Zero runtime dependencies](https://img.shields.io/badge/runtime_dependencies-0-185456)

## Try a report

With Node.js 22+ and Git, try the [tested release](https://github.com/theihtishaam/ai-change-reviewer/releases/tag/v1.0.0) directly from GitHub. There is no build step.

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
