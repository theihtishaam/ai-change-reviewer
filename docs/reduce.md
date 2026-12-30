# Try a smaller passing patch

After a dashboard review, you might have accepted both a bug fix and a cleanup. Use a check that fails on the original bug and covers the behavior you want to preserve. Export the dashboard decisions **outside** the checkout. From the same Git root, run the following command using the same base as your review.

~~~sh
acr reduce --base main --review ../decisions.json --keep src/public-api.mjs --max-trials 16 --out ../trials.json --patch ../candidate.patch --decisions ../candidate.json --trust-edits -- node --test
~~~

1. The original accepted selection must pass twice in separate temporary copies.
2. The reducer tries omitting one accepted edit at a time. A normal failure keeps that edit. Two passes retain the omission. Unresolved trials or a pass that fails on repeat stop the search.
3. Each omission is tested together with all earlier omissions. The algorithm retains at least one edit and stops at the trial budget or when a full sweep removes nothing.
4. Open the proposed decisions in the original dashboard or inspect the patch against a clean copy of the displayed base. Recheck the intended behavior before accepting a smaller selection.

Test files, common build and CI paths, direct command input paths and explicit `--keep` paths stay protected. Repeat `--keep` for custom fixtures, nested dependencies or other essential files. Automatic path detection is heuristic. A command reporting success after running zero tests can mislead the reducer. Use a trusted test harness that checks test counts and review the [audit guide](audit.md).

Exit 0 provides a candidate that passed this command twice. It can be unchanged, and it may still contain removable edits. Exit 1 indicates the initial command failed. Exit 2 indicates invalid input or unresolved evidence. On failure the tool offers no new patch. Inspect the trial log for every attempted omission. The original review and checkout remain untouched by the reducer.

Each trial runs with your user permissions in a temporary project without installed dependencies or Git metadata. Only run commands and edits you trust. Pick new destinations outside the checkout and keep patches private.
