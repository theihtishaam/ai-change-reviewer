# Review changes from VS Code or another assistant

Studio watches a Git checkout. An assistant can edit files in an IDE, in the terminal or through another app. The review, tests and activity report all use the same Git root. No model account, memory service or editor extension is required for these views.

## Start a review

Use the same machine and checkout as the agent. In VS Code, open a terminal at the project root. Run the following commands in PowerShell on Windows, or a shell on macOS or Linux. The examples assume the current build is installed as `acr`. To run from source, substitute `node "C:\Tools\ai-change-reviewer\cli.mjs"` or `node "/opt/ai-change-reviewer/cli.mjs"` using the actual path.

~~~sh
acr --version
acr studio --agent "VS Code / Copilot"
~~~

1. Open the private browser URL printed in the terminal. Keep Studio running while the agent works. This stores local snapshots, including eligible source. Do not forward the port or share the URL.
2. Ask the agent to make an edit. When the checkout changes, choose **Open latest**. In **Review**, inspect files and hunks and accept or reject changes. Select the agent name beside the file to correct a label. Preexisting changes can be unknown.
3. Open **Activity** to filter by agent, path and UTC dates. A label associates a version with a declared session. A formatter, another user or an overlapping agent can contribute to that same version. Use distinct Git worktrees for concurrent agents.
4. Stop Studio with Ctrl+C. To enable verification, relaunch it with a command you trust. The following example assumes a Node project with a flat TAP test suite.

~~~sh
acr studio --agent "VS Code / Copilot" --trust-edits -- node --test --test-reporter=tap
~~~

From **Tests**, compare your accepted selection against the original and all edits. With more than one group of files, choose a label and **Test without these files**. Inspect the exact files that would be omitted. This measures the effect of a file group in a temporary copy. Your decisions stay unchanged. See [test controls and limits](workbench-tests.md) and [recovery](timeline.md).

## Label a terminal session

Wrap a trusted agent executable to record its net changes when it exits.

~~~sh
acr track --agent Codex -- codex
~~~

Use the actual executable on your PATH. Windows shell wrappers may require launching the agent's JavaScript entry point through Node. When the launcher exits immediately and the editor keeps running, use Studio instead. The [activity guide](activity.md) covers commit trailers and exports.

## Connect VS Code through MCP

MCP is optional. Run this check first, then generate settings on the machine where the client starts Node. The generator prints absolute paths for that machine.

~~~sh
acr doctor --client vscode
acr config --client vscode
~~~

| VS Code configuration | Generator | Top-level key |
| --- | --- | --- |
| Native Copilot workspace `.mcp.json` or Copilot user `mcp-config.json` | `acr config --client vscode` | `mcpServers` |
| Existing editor-managed `.vscode/mcp.json` or profile `mcp.json` | `acr config --client vscode-legacy` | `servers` |

Prefer the native destination for new Copilot setups. Check [VS Code’s configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) for the active harness and workspace trust settings.

1. Inspect the generated `ai_change_reviewer` entry. Keep the executable and every argument separate. Check the absolute Node and CLI paths, `--root` and `--base HEAD`. Leave `--include-diff` off for a metadata-only review.
2. Merge just that entry into the matching settings object. Preserve other servers. Use one destination to avoid duplicate launches. Keep personal paths out of shared commits.
3. Reconnect the host and inspect its tool list. Ask the assistant to use `acr_review` to identify changed paths and request `acr_propose` for proposed notes. Review permissions before granting them. An assistant’s own filesystem access is controlled separately.
4. Run `acr clients --format json` for the local launcher checks. A successful round trip confirms the local server protocol. It does not establish that a vendor app was installed, a model answered or an organization allowed MCP.

For Codex, Claude Code, Cursor, OpenCode, Cline and the other generated formats, use the [client table](agent-clients.md). An extension inside VS Code may use its own settings. Pick the template for the extension that launches the server.

## Use any chat assistant

In **Review**, select **Agent review** or press **A**. Check the prompt preview for sensitive paths, findings and metadata. Keep source sharing off unless you intentionally need it. Choose **Copy prompt**, paste it into the assistant, then paste its single JSON reply into the dashboard and choose **Add notes**. A note leaves the decision with you. The [manual exchange guide](agent-review.md) also works without a live MCP connection.

## Keep memory optional

Agent Shadow Brain is a separate installation and process. Studio, agent activity, file restoration and comparison run independently. To configure memory too, use the optional `--shadow` recipe in the [MCP guide](agent-clients.md) after installing Shadow Brain. Review the second server's permissions and storage independently. Omit that entry for a reviewer-only configuration.
