# Connect a coding agent over MCP

`acr config` prints a configuration snippet. It does not inspect or change any client profile, run a server, or test a connection. Choose the client ID for the settings file you actually use. To run from a checkout, substitute `node cli.mjs` for `acr` at the package root.

## Set up a trusted project

Try `acr doctor --client codex` first. It tests the launcher on a temporary checkout. If local subprocesses are unavailable, see [authenticated loopback and offline exchange](agent-review.md). Add `.shadow-brain/` to the Git ignore rules before using project memory.

1. Use an absolute path to the Git working tree root. Quote paths containing spaces. Run the generator on the machine where the MCP host will start Node.js.

   ```sh
   acr config --client codex --root /path/to/git
   ```

2. To include Agent Shadow Brain, point `--shadow` to its installed JavaScript CLI. Run this command **instead of** the first one to get both entries together.

   ```sh
   acr config --client codex --root /path/to/git --shadow /path/to/dist/cli.js
   ```

   This adds `shadow_brain` alongside `ai_change_reviewer`. The second process receives the same project root and an explicit `--db` pointing to `.shadow-brain/project-memory.json` in that project. Shadow Brain can read and update its own project memory. Use a project that satisfies its local storage requirements.

3. Inspect the printed paths, then merge just the named server entries into your client's settings. Preserve existing servers and unrelated settings. Keep the snippet private because it includes absolute paths. Regenerate it after moving Node.js, either package, or the checkout.
4. Reconnect the client and inspect its MCP server list. Confirm the expected servers start and expose tools. Ask for the changed paths before requesting source review. Check client trust settings and tool approvals if a server is unavailable.

## Choose the right template

The client links point to the configuration documentation. Each JSON entry uses separate `command` and `args` fields unless the table specifies an array. The array form starts with the executable and keeps each argument as a separate element.

| Client ID | Intended host and settings | Server location and format |
| --- | --- | --- |
| `codex` | [Codex](https://developers.openai.com/codex/mcp/) in a trusted project's `.codex/config.toml` | TOML sections `[mcp_servers.<name>]` |
| `claude-code` | [Claude Code](https://code.claude.com/docs/en/mcp) project `.mcp.json` | `mcpServers.<name>` |
| `cursor` | [Cursor-compatible MCP settings](https://cursor.com/docs/context/mcp) in `mcp.json` | `mcpServers.<name>` |
| `gemini-cli` | [Gemini CLI](https://geminicli.com/docs/tools/mcp-server/) in `settings.json` | `mcpServers.<name>` |
| `vscode` | [VS Code Copilot](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) in workspace-root `.mcp.json` or Copilot user `mcp-config.json` | `mcpServers.<name>` with `type` set to `stdio` |
| `vscode-legacy` | [VS Code editor-managed servers](https://github.com/microsoft/vscode-docs/blob/main/docs/agents/reference/mcp-configuration.md#editor-managed-configuration-for-local-harness-compatibility) in `.vscode/mcp.json` or profile `mcp.json` | `servers.<name>` with `type` set to `stdio` |
| `windsurf` | [Windsurf Cascade](https://docs.devin.ai/windsurf/plugins/cascade/mcp) in the `mcp_config.json` opened by the client | `mcpServers.<name>` |
| `cline` | [Cline](https://docs.cline.bot/mcp/mcp-overview) MCP settings or CLI `cline_mcp_settings.json` | `mcpServers.<name>` |
| `kilo-code` | [Kilo Code](https://kilo.ai/docs/automate/mcp/using-in-kilo-code) in `kilo.jsonc` | `mcp.<name>` with `type` set to `local` and a `command` array |
| `roo` | [Roo Code](https://roocodeinc.github.io/Roo-Code/features/mcp/using-mcp-in-roo/) in `.roo/mcp.json` | `mcpServers.<name>` |
| `opencode` | [OpenCode V2](https://opencode.ai/docs/mcp-servers/) in `opencode.jsonc` | `mcp.servers.<name>` with `type` set to `local` and a `command` array |
| `opencode-v1` | [OpenCode V1](https://opencode.ai/docs/migrate-v1/) in `opencode.json` or `opencode.jsonc` | `mcp.<name>` with `type` set to `local` and a `command` array |
| `generic` | Other clients supporting [MCP stdio](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#stdio) | Common `mcpServers.<name>` JSON template for manual adaptation |

The generator leaves tool selection and approvals to the host. If your Copilot version requires a list of tools, select the specific names you intend to expose in the client's MCP settings. Tool availability and permission to run a tool are separate decisions.

## Choose what the reviewer can share

By default the reviewer uses `HEAD` and can expose metadata such as file paths, hunk locations and finding labels. To compare against another local revision and allow eligible diff rows, opt in explicitly.

```sh
acr config --client generic --root /path/to/git --base main --include-diff
```

`--include-diff` affects only AI Change Reviewer. Source lines can contain private data. The host may send tool results to a model provider. Review its data policy before enabling this option. The client still controls any separate access to files or other tools.

## Adapt the generic output

For a host with separate launcher fields, generate `--client generic` and copy each named entry into its own stdio launcher. Use the absolute Node executable as the command, and copy every `args` item in order. Do not join them into one shell command. A host accepting a single command array needs the executable first, followed by the arguments.

The two launchers have the following argument shapes. Substitute the actual paths printed for your installation.

```json
[
  ["/path/to/ai-change-reviewer/cli.mjs", "mcp", "--stdio", "--root", "/path/to/git", "--base", "HEAD"],
  ["/path/to/dist/cli.js", "mcp", "--stdio", "/path/to/git", "--db", "/path/to/git/.shadow-brain/project-memory.json"]
]
```

MCP standardizes the transport. Clients choose their own configuration format. The template tests check serialization, argument boundaries and project paths. Verify the connection in the installed host.
