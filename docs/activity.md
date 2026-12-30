# Which agent changed these files?

Run `acr studio` from a trusted Git root and open **Activity**. Choose **From** and **Through**, select **Git commits** or **Local sessions**, then select **Apply filters**. A card summarizes each agent's distinct files, commits and local file observations. Select **Filter** on a card to inspect individual paths, change types, timestamps, line counts and references.

[![Example activity report with declared agent labels, changed paths and evidence sources](studio-activity.png)](studio-activity.png)

**An agent label is a declaration.** ACR keeps the Git author and the evidence source separate. It leaves the agent unknown when there is no usable declaration. It does not infer the model from a person's name, file contents or coding style.

## Record a session

Choose the method that matches how you work. Use consistent labels such as `Codex`, `Claude Code` or `VS Code / Copilot`. They are case-sensitive and limited to 64 characters.

### Command-line agent

From the project root, wrap the executable you normally use. For example, if your installation provides the executable `codex` on your PATH, run the following command.

```sh
acr track --agent Codex -- codex
```

Everything after `--` is your trusted command and its arguments. ACR runs it directly, with your permissions and terminal. It compares the checkout immediately before and after the command against the same starting base. It records net file changes on exit, including changes left by an unsuccessful run. It does not store the command, prompts or terminal output in the activity report.

On Windows, if your CLI uses a PowerShell or batch wrapper, use its native executable or invoke its JavaScript entry point through Node. For example, replace the illustrative path with your own trusted launcher.

```powershell
acr track --agent "Local assistant" -- node "C:\Tools\assistant\cli.mjs"
```

For a Node-based launcher on Linux or macOS, the equivalent is `acr track --agent "Local assistant" -- node /opt/assistant/cli.mjs`. A launcher that immediately exits after opening an editor cannot observe the rest of that session. Use Studio instead.

### VS Code and other editors

1. Open the integrated terminal at the Git root. Start Studio **before** asking the agent to edit files.
2. If only one agent will work in this checkout, use `acr studio --agent "VS Code / Copilot"`. Otherwise use `acr studio` and label each file you can attribute.
3. Open the full private URL from the terminal. On **Review**, open the latest checkout and select the agent name or **Unknown agent** beside a changed file. Enter the appropriate name and choose **Save label**. Leave the field blank to mark it unknown.
4. Inspect **Activity** and filter by agent. Stop Studio with Ctrl+C when finished.

The session label applies to newly observed changes while the base stays the same. Existing edits retain their previous attribution when available. Studio samples the checkout, so an edit undone between observations can disappear. An editor save, formatter or another agent can contribute to the same observation. Keep independent agents in separate Git worktrees for clearer attribution.

A manual correction adds a new observation for that file version. Earlier observations remain in history. A new version can have a different label. File labels do not change review decisions, run tests or rewrite Git history.

### Committed history

To carry a declaration across clones, put a single `AI-Agent` trailer at the end of the commit message, separated from the body by a blank line. This example shows message text.

```text
Apply coupons only to eligible orders

AI-Agent: Claude Code
```

The trailer covers the whole commit. Use it only if that attribution fits every path. A missing, invalid or ambiguous trailer leaves the agent unknown. ACR reads non-merge commits reachable from the current `HEAD`. Git renames appear as a deletion and an addition. Changing branches changes the available Git history.

## Export by agent and date

The following examples use a fictional reporting week. Run them in PowerShell, Bash or Zsh. Choose new output filenames in a private directory outside the checkout.

```sh
acr activity --from 2026-07-01 --to 2026-07-07 --agent "Claude Code" --scope git --format markdown --out ../claude-week.md
acr activity --from 2026-07-01 --to 2026-07-07 --agent "VS Code / Copilot" --scope local --path src/ --format csv --out ../copilot-src.csv
acr activity --from 2026-07-01 --to 2026-07-07 --scope all --format json --out ../week.json
acr activity --scope git --agent "(unknown)"
```

- **Dates** include both calendar days in UTC. A local record uses the observation time. A commit uses the Git committer timestamp converted to UTC. For example, 03:59 on July 1 in Dubai belongs to June 30 UTC.
- **Scope** defaults to `all`. Choose `git` for committed changes or `local` for session observations, manual labels and recovery events. The same edit can appear in both. Local line counts describe the change relative to the base and can include earlier edits. Adding these counts together can double-count work.
- **Path** matches a case-insensitive substring of the displayed path. Use forward slashes on every platform. **Agent** requires the exact label. Use `"(unknown)"` for unattributed records.
- **Format** defaults to Markdown. CSV provides file rows for spreadsheets. JSON includes the applied filters, generation time, agent summaries, full references and history-limit indicators. Without `--out`, the CLI prints the report. Studio also offers **Markdown**, **CSV** and **JSON** after applying filters.
- **Limits** apply before filtering by agent and path. Studio displays up to 32 agent cards and 400 file rows. Exports include the available filtered records beyond that display limit. Git queries inspect up to 2,000 non-merge commits and reject more than 50,000 file records. Narrow the dates if necessary. Check `commitLimitReached` and `omittedOlderLocal` in JSON before treating a report as complete.

## Keep reports private

Local activity stays with the worktree under `~/.ai-change-reviewer/history-v1/`. If you choose a different location, pass the same absolute `--storage` directory outside the checkout to `studio`, `track` and `activity`. A fresh clone has separate local history. The session file retains up to 10,000 file observations alongside review drafts and test reports, with a 32 MiB file limit.

Activity exports contain metadata including paths, agent labels, Git author names and identifiers. Review them before sharing. Studio also retains eligible source snapshots in [local history](timeline.md). Export required records before using **Clear local history**. Clearing local history does not remove Git commits or files you exported separately.
