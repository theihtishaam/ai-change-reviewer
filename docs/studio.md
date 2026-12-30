# Review Studio

**Goal.** When several assistants edit a project, a reviewer should be able to answer three questions in one place. What changed? What will pass if I keep only part of it? Can I undo a mistake?

## Investigate a failure or resume review

- **Tests → Find regression** retries your fixed test command with different file combinations. Inspect the trial history and preview a passing selection. [Test search and CLI](isolate.md)
- **History → Continue review** carries matching decisions and notes from another saved snapshot on the same base. [What carries over](carry.md)

## First run

~~~sh
acr studio --demo
~~~

Open the entire private URL. Start on **Review**, accept `checkout.mjs` and leave the other two files pending. Choose **Tests → Compare three versions**. View the individual failures. The base fails the eligibility test. The full change fixes eligibility and fails receipt formatting. The accepted selection passes both tests and the original coupon test.

[![Original and proposed lines for the discount condition.](studio-review.png)](../README.md)

1. In **Tests**, select Example B under **What if we leave one agent’s files out?** and run the comparison. The checkout and saved decisions stay unchanged. The result is labelled separately from your selection. A test or common configuration file in the omitted group blocks this shortcut. Use individual review decisions for those changes.
2. In **Activity**, filter by agent or path and export the comparison period. These examples have synthetic labels. In real work, unknown authorship stays unknown until recorded or labelled.
3. In **Review**, ignore a version and choose the **Ignored versions** filter. Unignore it later or keep it ignored. Pending, accepted and rejected decisions remain independent.
4. Select **Revert file** to inspect the current and original versions. Type the exact file path to apply it. Go to **History → Undo restore** to reverse that change after inspecting the backup.
5. Close the demo with Ctrl+C. The demo uses a disposable directory. Run in your own trusted Git checkout to keep history after restarting.

## Choose the permissions you need

| Start command | Source retention and access |
| --- | --- |
| `acr dashboard` | One local offline HTML file. No private server. Save decisions manually. |
| `acr live` | In-memory watcher. Refresh manually and keep old snapshots during the session. |
| `acr studio` | Local private history, review notes, reporting, agent handoff and export. Restore and test execution are off. |
| `acr studio --enable-restore` | Adds one-file, previewed and confirmed recovery. |
| `acr studio --trust-edits -- node --test --test-reporter=tap` | Allows the fixed test command on the selected versions. |
| `acr studio --base main --enable-restore --trust-edits -- node --test --test-reporter=tap` | Combines review, recovery, reports and tests with an explicit base. |

Use `--agent NAME` for a declared observation session, `--allow PATH` for review scope and `--require NAME` for recorded checks. Repeat the last two flags for multiple rules. Select an absolute directory outside the checkout with `--storage` for a separate local store. Pass the same location to Studio, track and activity. Use `--timeout` to bound each test command in milliseconds.

### Review and AI feedback

- Review compares the final worktree against the selected base. It includes tracked changes and non-ignored untracked files. The Git index can contain a different selection. Use [audit](audit.md) for a staged verification.
- Changed files remain listed when source cannot be shown. Sensitive files, binaries, links and oversize text are withheld. A dashboard limits rendered source across versions to 8 MiB or 100,000 lines. Large cases can require separate review. Splittable text changes support decisions per hunk. Structural changes are reviewed as a file.
- **Agent review** creates a brief, accepts structured suggestions and keeps decisions under human control. Inspect paths before sharing. [Set up VS Code, MCP or manual assistants](studio-clients.md).
- The working file is unaffected by **Accept**, **Reject** and **Ignore**. Accepting an edit selects it for patch export and accepted-only tests. Ignoring changes visibility under **Needs review**. It does not waive findings or unselect previously accepted edits.
- A change marks the displayed snapshot stale. The watcher samples the checkout about every eight seconds and on active browser requests. Short-lived intermediate changes can be missed. Open the latest snapshot explicitly when ready. A second tab cannot silently replace another saved review.

### Tests and accountability

[![Test results for the base, all edits and the accepted changes.](studio-tests.png)](workbench-tests.md)

The terminal supplies the only runnable test command. The browser can select a mode, never a shell command. Temporary working copies share the host operating system. Use a trusted account with no unnecessary credentials. Never start trusted test mode on unreviewed code from an untrusted contributor. The built-in test comparison recognizes flat TAP and supported XML reports. Empty or ambiguous runs remain inconclusive. See [the test protocol](workbench-tests.md).

A persisted result is bound to a checkout fingerprint, command and, where applicable, decision set. Changing the runner’s contents at an unchanged external path or changing the environment may alter the behavior without changing that key. Rerun after environment changes. A comparison that omits a labelled group is a separate experiment. It cannot establish who wrote a particular line.

[![Report filters with UTC dates, agent names, paths and evidence source.](studio-activity.png)](activity.md)

Use [activity reports](activity.md) to filter changes by date, source and label. Use test report JSON to retain the measured outcomes, command digest and snapshot fingerprint. Local activity JSON includes the corresponding fingerprint. A matching fingerprint identifies the same observed project state. It does not mean that each file was individually tested. Git-derived rows use their commit IDs.

### Storage and recovery

[![Past snapshots with timestamps, IDs, changed files and recovery controls.](studio-history.png)](timeline.md)

Real Studio runs store local source snapshots, decisions, notes, test names and attribution. Keep the storage private. There is no encryption added by Studio. Operating-system access controls and encrypted disks are appropriate for sensitive work. To clear the stored records, open History and type the requested confirmation. Previously exported files remain separate.

The server listens only on IPv4 loopback. Requests require the local host, matching browser origin and a random session credential delivered in the link fragment. The browser removes the credential from the visible address after loading. Use **Refresh** inside Studio to reopen the review, or reopen the complete terminal link after a browser reload. Keep that link private. Do not forward the port. Browser tabs can see the current review while the server is running. The terminal closes the session with Ctrl+C. [Retention and supported restore operations](timeline.md).

## Design and validation plan

### What existing tools already do

[VS Code](https://code.visualstudio.com/docs/agents/run/review-code-edits) and [Claude Code](https://code.claude.com/docs/en/checkpointing) already provide recovery workflows. [Git AI](https://usegitai.com/docs/get-started/how-git-ai-works) records AI authorship in Git notes. Those are useful precedents. Studio focuses on comparing the same test command across the base, current checkout, chosen changes and a version with one labelled group omitted. Its session labels do not implement Git AI line attribution.

### Acceptance criteria for this version

| Risk | Check |
| --- | --- |
| A green total hides a different failing test | Compare the named tests in all three versions. Flag missing tests and changed results. |
| Incorrectly blaming an assistant | Keep Git author and declared agent separate. Leave unlabelled activity unknown. Preserve the earlier snapshot’s attribution. |
| An edit after approval | Re-read the fingerprint, reject stale requests and keep previous evidence separate. |
| Accidental loss on revert | Require a matching preview, exact path and stored backup. Check that Git staging remains unchanged. |
| Untrusted remote access | Deny mismatched hosts, origins, credentials and browser-supplied command arguments. |
| Portability regression | Run disposable checkout tests on Windows, Linux and macOS with Node 22 and 24. Exercise browser-specific cases locally with Playwright. |

### Further work that requires separate validation

- **Provenance.** Compare explicit session labels with editor-native attribution, test simultaneous writers and distinguish mixed-author files before reporting line ownership.
- **Scale.** Measure capture latency and retained bytes on large monorepos. Keep eligibility limits visible and avoid storing protected content.
- **Team use.** Verify signed CI results against independently administered keys. Test organizational access controls, retention and deletion with a real deployment before using this local tool as a shared service.
- **Compatibility.** Test each installed vendor application and model version with user-approved accounts. Local MCP protocol verification does not exercise a vendor’s complete UI or hosted model.
