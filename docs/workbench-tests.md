# Review and run tests in one dashboard

Start from the root of a **trusted Git checkout**. For a Node.js project with flat test names, use a TAP reporter.

~~~sh
acr studio --trust-edits -- node --test --test-reporter=tap
~~~

Open the private URL printed by the terminal. Select the edits you want, then use the test controls. Loading or refreshing a review does not launch tests. The terminal chooses one executable and an exact argument list. The browser can request a run or a comparison. It cannot supply a new command, change the timeout, set an environment variable or choose a working directory.

## Choose what to run

| Mode | Files under test |
| --- | --- |
| Base | The original Git revision selected at launch. |
| Current | The base plus every reviewed change, including pending and rejected changes and non-ignored untracked files. If a binary, private or otherwise unavailable change cannot be represented in full, the run is marked inconclusive. |
| Accepted | The base plus just the edits currently accepted in the dashboard. An empty selection does not run tests. |
| Compare | Base, current and accepted, each in a fresh copy with the same command. |

The comparison lists changes to individual test outcomes. For instance, a fix can make the current version pass by removing the test that caught a bug. If a previously executed base test is missing or skipped in the accepted selection, the comparison flags the lost observation. A renamed test also appears as a removed test and a new one. Review that change before deciding whether the two checks are equivalent. Use [protection replay](protect.md) to compare the actual behavior against a known wrong value.

A failed base can help distinguish a long-standing failure from one introduced by an edit. Passing a previously failing check is evidence about that check. It cannot prove every requirement was satisfied.

## Read the evidence

- A named test report must contain at least one passing test, no failures and a successful command exit for the individual run to pass. Skipped checks are counted separately. Zero tests, all skipped, incomplete reports and timeouts are inconclusive. A failed process or failed test fails the run.
- Supported stdout formats are flat TAP 13, JUnit XML and TRX, using the same strict subsets as [audit](audit.md). Use unique test names. For test frameworks with nested output, send a supported report to stdout via a trusted adapter. Exit code 0 alone means the process finished successfully. The dashboard leaves test coverage unverified.
- Each report records the base, review fingerprint, a digest of the command arguments and a digest of each patch. Accepted selections are bound to the chosen edit IDs. If source changes during execution, the dashboard marks the result stale and stops the comparison. Re-run after changing the selection, environment, test command or source.
- The runner discards stderr and retains no raw command output in the report. It reads up to 4 MiB of stdout. The dashboard receives up to 200 labels per run with failures and skips first, plus up to 200 changed outcomes. Counts use the full parsed report. Labels can still contain project details. Keep the URL and results private.

## Trust and limits

Each run uses a new temporary directory with regular files. It omits Git history, ignored dependencies, untracked ignored files and external services. It never installs packages automatically. With Git automatic line-ending conversions enabled, tests use the reviewed Git representation. The dashboard does not update your index or working files when testing.

**Use trusted edits and commands only.** The command runs as your user and can access the local filesystem, network and inherited environment. A temporary copy is not a sandbox. An executable, library or script can change without the arguments changing. A faulty or malicious reporter can fabricate test results. Use independent, isolated CI to verify untrusted contributions. Keep credentials off test systems. The timeout applies to the direct command in each copy. Use a runner that terminates its own child processes.
