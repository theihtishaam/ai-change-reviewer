# Compare fixes against the same requirements

A reviewer says that a coupon fix works. A second reviewer says that it overcharges. Give each implementation the same inputs, compare the observed totals with an independently written expectation, and save inputs that reproduce a failure.

[![A failing input of zero with a 300-cent discount. One implementation returns minus 300.](arena.png)](merge-lab.html)

## Run the exercise

~~~sh
acr arena --demo --html checkout.html
acr benchmark --init checkout.json
~~~

Open the HTML in a browser. Select an input, turn off **Differences only** to see all cases and reveal the shuffled names after comparing behavior. Names are masked in the interface for convenience. Anyone who reads the file can see them. The offline exercise runs three short JavaScript functions twice. They are synthetic examples. There are no paid API calls, model rankings or hidden network requests.

## Run your first real comparison

The following example uses a new, empty directory beside the reviewer. Install the CLI as described in the [README](../README.md) or substitute the absolute path to its entry point. These commands use a POSIX shell or PowerShell with Git configured for local commits.

~~~sh
git clone https://github.com/theihtishaam/ai-change-reviewer.git
git init sample-checkout
cd sample-checkout
node -e "require('node:fs').copyFileSync('../ai-change-reviewer/examples/arena/checkout.mjs','checkout.mjs')"
git add checkout.mjs
git commit -m "Add the checkout reference implementation"
~~~

**Important** The trial directory is temporary. Relative adapter paths are interpreted from inside that copy. Pass an **absolute** path for an external adapter. In PowerShell set `$adapter = (Resolve-Path ../ai-change-reviewer/examples/arena/adapter.mjs).Path`. In a POSIX shell set `adapter="$(cd ../ai-change-reviewer && pwd)/examples/arena/adapter.mjs"`. Run the measurement from the sample repository.

~~~sh
acr benchmark --agent fix=HEAD --ticket ../ai-change-reviewer/examples/arena/ticket.md --claims ../ai-change-reviewer/examples/arena/claims.json --holdout ../ai-change-reviewer/examples/arena/holdout.json --format json --out ../run.json --html ../run.html --trust-edits -- node "$adapter"
~~~

Expect **20 passes**, including the seven extra inputs. Replace the named commit with a real implementation or add another `--agent other=other-branch`. Labels are yours. They do not authenticate a particular model. Use up to eight candidates. A mixed selection from an existing dashboard is supported alongside commits.

~~~sh
acr arena --spec ../cases.json --base main --agent first=feature-a --agent second=feature-b --pick mixed=../decisions.json --allow src --allow tests --ticket ../issue.md --claims ../predictions.json --remember ../regressions.json --html ../comparison.html --trust-edits -- node "$adapter"
~~~

Run from a trusted Git root. Each candidate is measured twice in independent temporary copies. Only accepted edits appear in a pick. Pin the same base used to export the decisions. The CLI rejects changed snapshots and moved refs. A trial contains regular committed files and the selected patch, without Git history, ignored modules or a dependency install. A command runs with **your account, environment, filesystem and network access**. Use a separate restricted runner for code you do not control. Never provide secrets to candidate code. Temporary copies protect your checkout from ordinary edits, but cannot contain a malicious runner.

## Define the expected behavior

Use [checkout.json](../examples/arena/checkout.json) as a starting point. The reviewer owns expected values. A trusted adapter reads a single JSON array from stdin and writes exactly one JSON array in input order to stdout, exiting 0. A mismatched value is a measured failure. Crashes, timeouts, unstable answers or malformed responses leave the affected measurements inconclusive. Return structured values for expected errors. For example, an intentionally rejected purchase might return `{"accepted":false}`.

~~~json
{
  "format": "acr-cases/v1",
  "cases": [{
    "id": "floor",
    "requirement": "A coupon cannot turn a charge negative.",
    "input": { "price": 25, "coupon": 300, "eligible": true },
    "expected": 0,
    "vary": { "price": { "from": 0, "to": 300 } }
  }]
}
~~~

- `vary` changes one existing input field at a time, retaining the **same expected value**. Choose a domain where the rule holds. An integer range probes its endpoints, neighbors, midpoint and nearby values including zero when applicable. Explicit lists can vary locale, a simulated date, feature flags or API versions. The adapter must use those fields.
- Every generated input gets an ID such as `floor.1`. The report points to the shortest serialized failing input observed, measured in UTF-8 bytes. This is a bounded search. A passing sample cannot establish correctness for every input.
- Use up to 128 total cases, 32 KiB per case and 1 MiB combined. Prefer integers for monetary units. For exact decimals or integers beyond JavaScript’s safe range, use strings. Inputs and outputs must be valid UTF-8 JSON. Avoid duplicate object keys.
- `--holdout FILE` adds distinct cases. Keep real holdouts private until implementations are frozen. The bundled holdout illustrates the format and is public. The runner sees the inputs. It receives no expected values from the protocol.
- `--remember FILE` writes data for repeated failures when any exist. Use `--history FILE` on a future revision. A reused ID with a different expectation stops the run until you reconcile the contract. Reports and examples can contain sensitive input or output. Store evidence outside the checkout.
- `--ticket FILE` maps [Markdown task items](../examples/arena/ticket.md) to case IDs and numbered variants. Checked and unchecked boxes both require evidence. A missing ID or unmatched item remains **unverified**. A person must review whether each case really captures its requirement.
- `--allow PATH` requires an explicit `--base`. Scope includes both old and new paths on a rename. A path outside the allowed set fails the comparison even if every example passes.

## Check a reviewer’s predictions

Supply an array like [claims.json](../examples/arena/claims.json). Each entry names a reviewer, candidate, case ID and predicted result, either `passed` or `failed`. Use the report’s optional `runId` in a claim to bind it to the case set, candidates and command arguments. Editing a script in place can change its behavior without changing the command. Pin and inspect any external adapters independently. Results are **confirmed**, **contradicted** or **inconclusive**. A prediction never changes a measured result or decides which patch to keep.

## Bring in previous attempts

Use `--shadow ../retry.json` with a local export from `asb project retry --root . --task checkout --json`, or pass `--shadow-cli /absolute/agents-brain/dist/cli.js --task checkout` to run a trusted local installation directly. The report includes the task, status, attempt count and cycle flag. Historical context has no vote in the new verdict.

## Use the output

- Exit 0 means all requested checks passed. The bundled demo exits 0 when it finishes even though it illustrates failures. Exit 1 indicates a failed comparison. Exit 2 indicates incomplete evidence or invalid input. Inspect each candidate in mixed results.
- `--out` writes JSON. `--html` writes a private interactive comparison. Use `acr lab --arena ../run.json --protect ../proof.json --out ../review.html` to open two reports in one file. These are independent measurements. Verify that their revisions correspond before drawing a joint conclusion.
- The public **checkout-v1** benchmark fixes the 13 base cases in [checkout.json](../examples/arena/checkout.json). For comparable numbers use those cases alone. Record the commit, tool version, adapter revision, model settings, prompt, number of attempts and any selection criteria. Publish failure and inconclusive counts with passes. No run is uploaded automatically.
