# Replay an inventory error with Python DBM

A sale of four units from an opening stock of 27 should leave **23** units of A12. An incomplete refactor saves **4**, the number sold. Two edits make the check pass. Only one restores the correct inventory.

## Run it

Use a trusted copy of AI Change Reviewer with Git, Node.js 22.13 or newer and Python 3.10 or newer on your path. The example uses Python's standard library, with no database server, credentials or network connection.

From the package root, run

```sh
python -I -S examples/dbm/demo.py
```

Use `python3` if that is your Python 3 executable. You can also use the installed package directory, for example `python3 -I -S node_modules/@theihtisham/ai-change-reviewer/examples/dbm/demo.py`.

The script creates a private temporary Git checkout, commits the two bundled Python programs, edits only those copies and records a dashboard review. It runs the CLI with `--trust-edits` **only in that checkout**. This flag executes omitted edits with your account's permissions. Inspect the example before running it. The script accepts no project path and cleans up the checkout and evidence when it finishes.

## Read the result

| Version | Quantity read back | Check |
| --- | ---: | --- |
| Working base | 23 | Pass |
| Accepted caller only (`f2h1`) | 4 | Fail |
| Caller and storage fix (`f2h2`) | 23 | Pass |
| Caller and weaker check (`f1h1`) | 4 | Pass |
| All edits | 23 | Pass |

The original caller calculates remaining stock. The edited caller passes the number sold, moving the subtraction into the storage helper. Accepting only the caller leaves the old helper in place. The weaker test checks only the SKU and a nonnegative balance.

For reference, the script runs the equivalent of this command inside the generated checkout, using the package's own CLI and the current Python interpreter.

```sh
acr replay --case ../case.json --review ../decisions.json --code f2h2 --test f1h1 --out ../result.json --trust-edits -- python -I -S produce.py "{record}" --check python -I -S check_test.py "{record}"
```

Each producer opens a fresh `dbm.dumb` store, records the sale, closes it, reopens it read-only and exports the saved quantity as JSON. The checker runs separately. During replay the JSON adapter supplies the observed wrong record `{"sku":"A12","available":4}` to the checker after verifying a healthy producer result. The original check rejects it on the base and repaired versions. With both edits the weakened check accepts it.

The five normal runs and three replay runs each repeat twice. The expected CLI verdict is `protection-lost` with exit code 1. The example script verifies the verdict and all 16 observations, then exits 0 on success.

This exercise measures whether the test catches an incorrect **readback**. It does not inject a fault into DBM, modify a live database, simulate a crash or establish durability.
