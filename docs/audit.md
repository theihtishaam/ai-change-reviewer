# Audit the tests behind a green check

The discount calculation still works. A change skips its unit test and removes the receipt assertion. The test runner exits successfully. Would anyone notice a broken discount tomorrow?

```sh
acr audit --demo
```

The demo runs two small Node suites in a temporary directory. The second reports two tests, one skipped. Two formerly passing checks have lost their passing results. The **audit blocks**. The demo itself returns 0 when it reproduces this outcome.

## Choose the exact files

Start in the root of a trusted Git checkout with a commit. Use a suite that needs no install in the trial copy. This example assumes the built-in Node test runner and flat test names.

```sh
acr audit --trust --out ../main.json -- node --test --test-reporter=tap
```

After staging a proposed change, compare the index against the earlier passing record.

```sh
acr audit --trust --staged --baseline ../main.json --out ../candidate.json -- node --test --test-reporter=tap
```

- The default tests the **HEAD commit**. Any difference between HEAD and the index blocks approval. Use `--staged` to test exactly what Git has staged, including partial staging.
- Both modes exclude unstaged edits, untracked files, uncommitted dependencies and Git metadata. Only regular files are supported. Symlinks, submodules, unresolved conflicts and sparse entries stop the run. The copy uses raw Git contents without smudge filters. The limits are 48 MiB per blob and 512 MiB in total.
- To audit a proposed merge, have CI check out the candidate merge commit. Use `--expect` with its independently supplied full commit ID. A successful branch run cannot approve another commit.
- Use `--expect-tree` with a full Git tree ID to compare a staged result to the exact tree in a later commit. The staged record's `commit` is its parent HEAD, not the future commit. An approval tied to a tree does not bind parentage.
- The runner checks HEAD and the index again after execution and rechecks tracked bytes in the temporary copy. A change observed at those boundaries makes the run inconclusive. This does not detect transient changes that a process reverts before exit.

The audit emits a private `acr.audit.v1` record. It includes commit and tree IDs, test names and outcomes, recognized configuration paths and blob IDs, a digest of the command arguments and execution settings, policy, duration and issues. It excludes raw output and command arguments. Test names can include sensitive values. Keep the record private. Output files are created exclusively and must have fresh names.

## Reporters

The executable and arguments after `--` run directly, without a shell. On Windows, use a native executable such as `node`, `python` or `dotnet`. Select a reporter that emits just the report on standard output, or give a fresh file path relative to the disposable checkout.

```sh
acr audit --trust --format json -- node --test --test-reporter=junit
acr audit --trust --report results.xml -- python -m pytest --junitxml=results.xml
acr audit --trust --report results/unit.trx -- dotnet test --results-directory results --logger "trx;LogFileName=unit.trx"
```

Use a single TRX report per run. The examples require the corresponding runtime and project dependencies to be available to the command. Test names must be unique. JUnit IDs use `classname :: name` or the suite name when available. TRX uses `testName`. Flat TAP 13 requires numbered named results and a matching plan. Use JUnit for nested suites.

The parsers handle common UTF-8 report subsets. Unsupported structures, incomplete plans, duplicate test IDs, inconsistent summaries, oversized reports or a missing result file prevent a pass. Reports and captured standard output are limited to 8 MiB and 50,000 tests. The final evidence limit is 16 MiB. The direct command timeout defaults to 120,000 ms. Set `--timeout` from 100 to 600000 ms.

| Exit | Interpretation |
| --- | --- |
| 0 | A real run met policy, an approval operation succeeded, or the demo reproduced the expected block. |
| 1 | A valid report failed a gate, including zero passing tests, a nonzero command exit or a failed test. |
| 2 | Invalid input, inconclusive run or failed signature or approval check. |

A reliable reporter is essential. A test name and a zero exit cannot establish the strength of an assertion. An intentionally misleading runner can fabricate its report. Run behavioral experiments separately, review the runner itself and protect the baseline.

## Team policy

Set `--policy ../team-policy.json` to apply a trusted policy. These are the defaults.

```json
{
  "minPassed": 1,
  "maxSkipped": 0,
  "requiredTests": [],
  "requireBaseline": false,
  "requireDocker": false,
  "allowMissing": false,
  "allowConfigChanges": false,
  "allowCommandChanges": false
}
```

- Set `requiredTests` to exact IDs from the record's `tests` array. Each named test must pass. `minPassed` must be at least one.
- Use `requireBaseline` on protected branches. Supply a trusted, passing report from an earlier run with `--baseline`. Verify a signed baseline before passing it in. The comparison itself does not authenticate that file.
- `missing` lists earlier passes that have disappeared, failed or become skipped. A legitimate rename still requires review. Update the approved baseline after checking the change.
- Config drift covers common test settings, manifests and CI files including `package.json`, `pytest.ini`, `*.csproj`, `.github/workflows` and `.gitlab-ci.yml`. Arbitrary helpers and runtime settings can also affect test execution. Command drift compares the exact argv, report path and Docker reference. It cannot detect every change to installed tools or services.
- Keep the policy, baseline, CLI and runner under independent control. A proposal that can edit all four can set its own rules.

## Execution boundaries

Local execution with `--trust` uses your account and most of your environment. It can access the host and network. A temporary checkout is **not a sandbox**. Run only trusted commands and trusted project code. The timeout directly controls only the child process.

For a local Docker engine with a preloaded Linux image, request restricted execution explicitly.

```sh
acr audit --trust --docker node:22 -- node --test --test-reporter=tap
```

Docker receives a read-only project mount, a non-root UID, no container network, no added capabilities, a read-only root, a writable temporary filesystem and resource limits. The image must already exist. Docker mode reads standard output only and does not fall back to local execution. A project writing into its source directory may need a different runner. Set `requireDocker` to require a digest-pinned image such as `registry.example.org/team/tests@sha256:<64 hex digits>`. Use a trusted image on a dedicated runner. Protect the Docker daemon and never mount signing keys into a test container.

## Sign and verify independently

Use Ed25519 private keys in PKCS#8 PEM files and matching public keys in SPKI PEM files. Keep signing keys off test machines. A release reviewer should inspect a passing report and approve the independently known commit and policy. In the following examples `EXPECTED_SHA` is a trusted CI variable.

```sh
acr audit --sign audit.json --key /private/reviewer.pem --expect "$EXPECTED_SHA" --policy team-policy.json --out reviewer.sig
acr audit --verify audit.json --key /trusted/reviewer.pub --signature reviewer.sig --expect "$EXPECTED_SHA" --policy team-policy.json
```

The detached signature covers the exact bytes, including the final newline. Preserve the file as written. Changing even whitespace invalidates the signature. The signature proves that the holder of a trusted key signed those bytes. It cannot prove the runner was honest. Verify expected commit or tree, policy and evidence origin separately. For two-person approval, have each reviewer sign the same bytes with their own key. Require both verification jobs and control the two allowed public keys outside the checkout.

## CI examples

Use a trusted, preinstalled CLI in a clean runner image. Pin the reviewed version and the shell command in protected CI configuration. Run tests on a disposable runner with no credentials or privileged network access. These examples assume a trusted checkout with a built-in Node test suite and no install step. CI administrators supply the protected policy and baseline files.

### GitHub Actions

```yaml
name: Test audit
on: [push]
permissions:
  contents: read
jobs:
  audit:
    runs-on: [self-hosted, ephemeral-audit]
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - name: Audit the checked-out commit
        run: |
          acr audit --trust --expect "$GITHUB_SHA" --policy /trusted/team-policy.json --baseline /trusted/main.json --out "$RUNNER_TEMP/audit.json" -- node --test --test-reporter=tap
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: audit
          path: ${{ runner.temp }}/audit.json
          retention-days: 3
```

### GitLab CI

```yaml
test-audit:
  stage: test
  tags: [ephemeral-audit]
  script:
    - acr audit --trust --expect "$CI_COMMIT_SHA" --policy /trusted/team-policy.json --baseline /trusted/main.json --out audit.json -- node --test --test-reporter=tap
  artifacts:
    when: always
    expire_in: 3 days
    paths: [audit.json]
```

Limit artifact access to authorized reviewers. Require successful audit and independent approval jobs before release. No CI provider settings are changed by the CLI.
