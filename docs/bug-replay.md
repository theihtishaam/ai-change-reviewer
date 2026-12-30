# Would the edited test catch the same bug twice?

A coupon should reduce a $36 invoice to $33. A refactor loses the discount. One edit fixes the calculation. Another changes the test so it accepts any positive total. Both make the test pass. When the reviewer tries the complete patch, even the saved amount looks right. Bug Replay checks what happens when the **actual $36 result** comes back.

## Run the examples

Use Node.js 22.13 or newer and Git. Each demo builds a private synthetic repository, executes real command-line programs and removes the repository. The HTML includes only the bundled example in demo mode. Open [the measured invoice review](bug-replay.html) for an offline inspection.

```sh
node cli.mjs replay --demo invoice --dashboard ../invoice.html
node cli.mjs replay --demo api
node cli.mjs replay --demo permissions
node cli.mjs replay --demo sqlite
python -I -S examples/dbm/demo.py
```

| Example | Expected result | Original error | Edited check misses |
| --- | --- | --- | --- |
| Invoice | 3300 cents | 3600 cents | A missing discount |
| API | HTTP 200 and item A12 | 200 with an empty list | A missing item |
| Permissions | Read-only viewer | Viewer can write | Extra permission |
| SQLite | Level 12 | Level 1 | Incorrect progress |
| [Python DBM](../examples/dbm/README.md) | 23 units | 4 units | Wrong inventory after a sale |

The API and permission cases use local functions with synthetic inputs. DBM uses Python's standard library. The DBM recorder reopens the database and supplies its readback as JSON. SQLite uses an in-database trigger. No cloud database or production credentials are needed.

## Review your own edits

1. Run `acr dashboard` in a trusted Git checkout and open the offline page. Accept the blocks you want to keep. Leave the competing source and test blocks rejected or pending. Only ordinary modified files with separable text changes are eligible.
2. Open **Bug Replay**. Select the two blocks and the case type. Save the review and case template outside the checkout. Set the expected value from an independent requirement. A passing base and a reproducibly failing selection are required.
3. Review the generated command. Supply the same base and any original `--allow` paths. The dashboard records the base commit. The decisions file omits path restrictions. High findings stop execution.
4. Run the trusted command explicitly. Load the JSON with **Load replay** or open a fresh preloaded dashboard made with `--dashboard`. The two links jump to the affected blocks. Changing a decision clears the displayed result. Changing source invalidates the snapshot.
5. Make your own decisions, then run `acr verify` on the resulting selection. The replay never approves a patch or changes your Git index.

### JSON output

The case contains exactly two properties. The expected value can be a JSON scalar, object or array. Use integer cents or decimal strings when precision matters.

```json
{"kind":"json","expected":3300}
```

```sh
acr replay --review ../review.json --case ../case.json --code f2h2 --test f1h1 --out ../evidence.json --dashboard ../result.html --trust-edits -- node output.mjs "{record}" --check node check.test.mjs "{record}"
```

Replace the example IDs and commands with those for your review. The producer writes a single UTF-8 JSON value to the supplied, pre-created file and exits 0. The checker reads its own fresh copy in a separate clean worktree, compares the value and exits 0 for accept, 1 for rejection or 2 for a setup error. Both programs must be deterministic and standalone. Do not change, replace or delete the checker input. The loader bounds input to 256 KiB and 64 container levels, sorts object keys, preserves array order and rejects duplicate keys, invalid Unicode, unsafe integers and numbers that change on a decimal round trip.

### SQLite insert

```json
{"kind":"sqlite","schema":"CREATE TABLE progress (player TEXT PRIMARY KEY, level TEXT NOT NULL);","table":"progress","key":"player","field":"level","expectedKey":"player-1","expectedValue":"12"}
```

```sh
acr replay --review ../review.json --case ../save.json --code f1h2 --test f2h1 --out ../save-evidence.json --trust-edits -- node save.test.mjs "{db}"
```

Use trusted schema SQL with an empty table and no triggers. The command inserts one row, reads the saved value and uses the same exit convention as the JSON checker. The key and value must be nonempty text. A trigger logs the incoming row, then updates the field identically in every arm except for the replacement value. A new read-only connection checks the saved row. Tests depending on affected-row counts, trigger internals, or side effects are unsuitable.

## How to interpret 16 observations

Five normal conditions and three replays run twice. Each uses a separate temporary checkout of the same Git base plus the named edits. JSON mode runs a producer and checker for each observation. A completed comparison has 16 observations and up to 32 process invocations. The replay substitutes the exact wrong value only after confirming the unmodified producer still returns the expected result.

| Changes applied | Normal check | Replayed wrong result |
| --- | --- | --- |
| Original base | Must pass with expected value | Must be caught |
| Accepted selection | Must fail with same bad value twice | Already observed |
| Selection plus source edit | Must pass with expected value | Must be caught |
| Selection plus test edit | Must still produce that bad value | Already observed |
| Selection plus both | Must pass with expected value | Decides whether protection was lost |

A loss requires the edited check to accept both the original error and its replay. An edited test that rejects both earns **no loss shown** for this case. Mixed outcomes, timeouts, unexpected exit codes, inconsistent values and checkout changes cannot establish a loss. A repeated setup failure incorrectly returning exit 1 can still look like a rejected value. Inspect the test program.

| Real command exit | Interpretation |
| --- | --- |
| 1 | Protection lost on the supplied case |
| 0 | No loss shown on that case. The original selection still failed. |
| 2 | Inconclusive result or invalid input |

Bundled demos return 0 when the expected contrast is reproduced. Use `--format json` for structured output and `--timeout` for a 100–120000 ms per-process limit. The default is 15000 ms. No installation runs in trial folders.

**Privacy and execution** — The trust flag runs both selected and specifically named omitted code under your account with your environment and network access. Use trusted projects, SQL and executable commands only. The offline dashboard cannot execute them. Avoid secrets in any inputs. Keep HTML private because it includes source and review notes. The evidence JSON contains paths, IDs, a snapshot fingerprint and trial results. It omits commands, child logs and actual values. It is unsigned and describes one case only. Verify the behavior independently before release.
