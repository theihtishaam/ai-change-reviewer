# When a passing patch breaks after review

A reviewer keeps one change, rejects another and leaves the rest out. The last successful test covered a different version. The question for the reviewer is whether their exact choice works and, if it fails, which rejected changes are worth a second look.

## Reproduce the failure

From the repository root with Node.js 22+ and Git, run the two fixtures.

```sh
node --test test/selected-result.test.mjs test/verify-cli.test.mjs
```

The first fixture keeps the same subtotal assertion for every run. Three units at 250 cents must cost 750 cents. The caller starts passing a whole item instead of a number, and a separate block adapts the price helper. A third edit changes the heading of the receipt.

| Code applied to a clean base | Observed command exit | What the reviewer learns |
| --- | --- | --- |
| Original files | 0 | The old caller and helper agree. |
| All three edits | 0 | The new caller and helper agree. |
| Accepted caller alone | 1 | The old helper receives an object. |
| Caller and new heading | 1 | The same subtotal assertion still fails. |
| Caller and price conversion | 0 | The subtotal is correct without the new heading. |

The second fixture exercises the CLI, including optional diagnosis and a stale review. The browser displays a failed selection even when a candidate passes. It never accepts that candidate on the reviewer's behalf.

## What earlier work establishes

- In the [2026 Stack Overflow Developer Survey](https://survey.stackoverflow.co/2026/technology/data/disruption), 54.2% of 13,648 respondents to this multiple-choice question selected difficulty reviewing generated code as a source of lost time. This describes the broader problem. It does not estimate the frequency of this particular bug. Data from Stack Exchange Inc. under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
- [SmartCommit](https://www.cs.cmu.edu/~ckaestne/pdf/fse21_sc.pdf) grouped changes by activity. In its industrial field study, 83 developers tried the tool and 13 used it in at least ten weeks. Frequent use concentrated among a subset of the team.
- [preen](https://github.com/dcadolph/preen) groups changes into commits and can run a gate after each commit. [ProofCheck](https://github.com/marketplace/actions/proofcheck-pr-evidence) reruns evidence after reverting individual hunks and documents a limitation for interactions between hunks.
- [patchmin](https://github.com/vipul21435/patchmin) already searches for passing subsets with delta debugging and can pin matching files. Finding a passing subset is an established technique.

## What this workflow adds

A reviewer can hold some blocks in a file fixed, test omitted blocks from the same file, follow a result back to the decision in the offline dashboard and then export just the approved patch. The search uses a bounded number of trials. It stops on inconclusive candidates and repeats a candidate pass before suggesting it.

This is a controlled demonstration. The examples do not establish market demand or a competitive performance advantage. A useful field comparison would have developers review the same mixed changes with ordinary staging and with this workflow. Measure time to a passing accepted patch, unrelated edits included, inconclusive trials and which test actually ran. Include negative controls where the complete change also fails or where the failure is unrelated to the review.
