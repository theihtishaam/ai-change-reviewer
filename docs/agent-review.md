# Review code with any assistant

Ask any assistant that accepts text and can return JSON for a second opinion on specific Git changes. You can use the dashboard without connecting a client. The assistant's recommendations arrive as notes, and you decide which changes enter the patch.

## Start the release candidate

Use Git and Node.js 22 or later. Install the exact release candidate shown here or use `@theihtisham/ai-change-reviewer@next` to follow prereleases. Stable 1.2.0 predates the agent workflow.

```sh
npm install --global "@theihtisham/ai-change-reviewer@1.3.0-rc.2"
acr --version
acr dashboard --demo
```

Open the printed file URL for a fresh review. To run directly from the source checkout, substitute `node /path/to/ai-change-reviewer/cli.mjs` for `acr`. For your own changes, run `acr dashboard` at the root of the Git project.

## Try the offline version

For the same checkout with four example notes already attached, download [agent-review.html](agent-review.html) and open it in a browser. Every change starts pending. The debug log and retry limit are two separate changes in one file.

1. Click **Agent review** or press **A**. Pick all changed files or the current file.
2. Expand the preview. Paths, change locations, finding labels, the commit, a snapshot fingerprint and check counts are included. Your notes and existing decisions stay local. Source sharing starts off. Turn it on only if you intend to share the changed lines and their context.
3. Choose **Copy prompt** or **Save brief**. Share the chosen page with an assistant that accepts text or JSON. The dashboard sends nothing automatically. Ask for one JSON object matching `replySchema` without Markdown fences. With no source, a recommendation should usually ask for more context.
4. Paste the reply or choose a JSON file and inspect it. **Add notes** merges recommendations and keeps your existing decisions. Current file mode rejects the whole import if any note points to a different file. **Undo** reverses the last import. The review summary shows notes across all files.
5. Use **Accept** and **Reject** yourself. **Result** previews the accepted changes. Save the review JSON before closing the tab. **Export patch** includes accepted changes only. No agent note can stage a file, change a decision or execute a check.

A new dashboard starts with the current Git state. It cannot watch your checkout after generation. Regenerate it after editing and use a fresh brief. If you need to check a proposal against live files, use the command below.

## Exchange JSON from a terminal

```sh
acr handoff --allow src --allow test --out ../brief.json
acr handoff --allow src --allow test --proposal ../reply.json --out ../feedback.html
```

The second command re-reads the checkout. A base or snapshot mismatch stops the import. Use new output names each time and keep the files outside the Git root. The HTML includes full reviewable source, even if the brief contained metadata only. Keep it private.

To try a complete exchange without a Git checkout or model, run the following in an empty folder. The first command prints a sample brief. The second saves it.

```sh
acr handoff --demo
acr handoff --demo --out brief.json
```

Copy the brief's `replyTemplate` object into `reply.json`. Keep its `format`, `base` and `fingerprint` unchanged and replace its empty `items` array with this example.

```json
[
  { "id": "f1h1", "decision": "discuss", "note": "Do retries reuse the payment identifier?" },
  { "id": "f1h2", "decision": "reject", "note": "Keep the backoff change but remove the debug log." }
]
```

```sh
acr handoff --demo --proposal reply.json --out feedback.html
```

Open the printed file URL. You should see the two notes on `retry.mjs` and zero accepted changes. To share a real diff use `--include-diff` on the brief command. Secret detection is incomplete. Check every brief before sending it to another provider.

### Scope and limits

- Repeat the same `--base`, `--allow` and `--require` options on import. Add `--file f1` to both commands to limit notes to one file. The fingerprint identifies a Git snapshot. It does not record these local restrictions. An allow list flags other paths and withholds their code and recommendation IDs. It still exposes names and metadata.
- One JSON page is under 128 KiB, with up to 40 change slots by default. For a smaller page use `--limit 10`. Follow `nextOffset` with `--offset N --fingerprint HASH` and unchanged options until it is null. A missing or withheld diff occupies one slot. Large or incomplete hunks can have no target IDs. Read them locally.
- Replies can combine eligible IDs from different pages of the same snapshot. Use 1 to 100 items, one per target, with a nonblank note of at most 2,000 characters. Use `accept`, `reject` or `discuss`. Choose a file or its individual changes, never both. Duplicate and overlapping targets fail. Page selection controls what is exported. Import checks the full local snapshot and current file and allow rules.
- Proposals must fit in 1 MiB. If merged notes exceed 4,000 characters on any target, the entire import is rejected. Trim the note or start a separate review. Treat repository content and assistant replies as untrusted text. Review a reply through **Agent review**, reserving **Load review** for your own saved decision files.

## Connect directly with MCP

Run a disposable test first. Both commands below use a synthetic checkout and an isolated home. Only supply a trusted, installed Shadow Brain JavaScript entry point.

```sh
acr doctor --client codex
acr doctor --client claude-code --shadow /absolute/path/to/agent-shadow-brain/dist/cli.js
```

The diagnostic launches the generated commands, checks one edit and a recommendation, and optionally lists Shadow Brain tools. It exits 0 for success, 1 for a failed check and 2 for invalid arguments. It does not sign into a provider, start a model or inspect an installed client's profile. A healthy launcher cannot guarantee a client has permission to start it.

Follow [the setup guide](agent-clients.md) to generate a snippet for your client. For a direct stdio connection use these arguments.

```sh
acr mcp --stdio --root /absolute/path/to/git
```

| Tool | Availability | Behavior |
| --- | --- | --- |
| `acr_review` | Always | Start with `{}`. Page with `offset` and the returned `fingerprint`. Request a file with `fileId`. For source, the operator must start the server with `--include-diff` and the client must request `includeDiff: true`. |
| `acr_propose` | Always | Supply the filled `replyTemplate` directly as arguments. It returns validated proposal JSON for import into the dashboard. |
| `acr_dashboard` | Only stdio with `--reports /absolute/private/folder` | Supply the latest fingerprint and, optionally, a proposal. Creates a private HTML file with source and pending notes, up to eight per process. The existing directory must be outside the checkout. |

Each call re-reads the pinned checkout. Clients cannot select commands, repositories, base revisions or output paths. Use only trusted local repositories. The server takes `--allow` and `--require` at startup. Untracked `.shadow-brain` directories are excluded. Tracked memory blocks review. Add `.shadow-brain/` to your own Git ignore rules before using project memory. A Shadow Brain stdio connection can expose other memory tools. Enable only the ones you need and keep tool approvals under your control.

## Compatibility checks

These checks used AI Change Reviewer 1.3.0-rc.2 and Agent Shadow Brain 7.29.0-rc.2 on Windows with Node.js 26.13.1. The test checkout and client profiles were disposable. No model generated a review.

| Check | Verified behavior | Coverage limit |
| --- | --- | --- |
| All [13 generated configurations](agent-clients.md) | The diagnostic launched both commands from each template. It found one Git edit, validated a recommendation and listed Shadow Brain tools. | This checks the generated launchers. The fixture leaves optional retry sharing off. |
| Codex CLI 0.174.0 | Both authenticated local HTTP endpoints reported ready. Codex called `acr_review`, submitted `acr_propose` and read a passing `project_retry_check` result. | Windows denied child-process startup in the isolated stdio session. The model endpoint was offline. |
| Claude Code 2.1.332 | The MCP health check reported both stdio servers connected. | The packaged CLI wrapper was used because the default executable did not start. Tool calls through Claude remain unverified. |
| OpenCode 2.6.6 | An ACP session discovered two reviewer tools and 38 Shadow Brain tools with retry sharing enabled. | The standalone list command timed out. The session verified discovery only. |

The Windows run passed 146 reviewer tests. Three filesystem tests were skipped because the environment did not permit the required directory link, hard link or junction. The protocol tests covered four versions using initialization and the per-request MCP 2026-07-28 protocol.

The offline dashboard was also checked in Chrome at widths of 390 and 1,400 pixels. The checks covered downloading a brief, opting into source, rejecting a stale reply, loading JSON, merging notes, keeping decisions pending and undoing the import.

## Codex over local HTTP

Use this connection when the client can reach the local machine but cannot start a subprocess. In the Codex check above, the reviewer handled the Git review and proposal. A separate Shadow Brain endpoint returned the previously recorded check result.

The local HTTP option supports clients on this computer. It binds to a random port on `127.0.0.1`, requires a bearer token and does not create HTML reports. Keep tokens in the process environment. Do not put them in URLs, settings files, source control or screenshots.

In a private PowerShell session, start in your project's Git root. The commands below locate a global npm installation and create a fresh token. For a source checkout, set `$cli` to the absolute path of its `cli.mjs` instead. Leave the job running for your client session.

```powershell
$project = (Get-Location).Path
$cli = Join-Path (npm.cmd root --global) '@theihtisham\ai-change-reviewer\cli.mjs'
$env:ACR_MCP_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
$review = Start-Job -ScriptBlock {
  node $using:cli mcp --http --root $using:project
}
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  $url = Receive-Job -Job $review
  if ($url) { Write-Output $url; break }
  if ($review.State -ne 'Running') { break }
}
```

Use the printed URL in a trusted Codex MCP configuration. Replace the example port with your port. If the job prints no URL, inspect `Receive-Job -Job $review` before continuing. Keep a single entry per server and remove any duplicate stdio entry with the same name.

```toml
[mcp_servers.ai_change_reviewer]
url = "http://127.0.0.1:12345/mcp"
bearer_token_env_var = "ACR_MCP_TOKEN"
```

Start Codex from the same PowerShell session so it inherits the token. Check that `ai_change_reviewer` is ready. A first `acr_review` call with `{}` should return a snapshot fingerprint and file metadata. A successful `acr_propose` call returns a validated JSON reply you can import through **Agent review**.

To use the optional Shadow Brain retry-only HTTP service, set a **different** random token in `SHADOW_BRAIN_MCP_TOKEN`. Start its trusted CLI with `project retry --serve --root ABSOLUTE_PROJECT` and configure a second server named `shadow_brain` with that URL and token variable. The project must permit relay and handoffs. The read-only `project_retry_check` tool compares recorded checks, never runs them. A held retry means a matching prior check failed on the declared inputs. The agent connection may still be working normally.

When finished, close the client, stop the job and clear the temporary variable. Restarting a service assigns a new port. Remove outdated entries before your next session.

```powershell
Stop-Job -Job $review
Remove-Job -Job $review
Remove-Item Env:ACR_MCP_TOKEN
```

A hosted client that cannot reach this computer can still use the offline JSON exchange. Do not expose the local listener through a public tunnel.
