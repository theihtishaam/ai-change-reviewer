# Local review history and recovery

Use `acr studio` from the root of a trusted checkout. A saved review contains the file list, findings, check results and eligible source versions at that moment. Open an earlier entry to see the old review. Its test results belong to that snapshot. Recheck the current working tree after restoring anything.

## Decide what happens to one file

- **Ignore** marks the reviewed version for your own triage. It leaves the file, index, findings and test results intact. Editing a file makes its new version visible again. A withheld file is tied to the entire review fingerprint because its source is unavailable.
- **Restore from the base** replaces a changed file with its committed bytes. A newly added file is removed. A deleted file is recreated. Git stores the executable flag but does not record all filesystem permissions.
- **Restore from history** uses the saved working copy, including its exact line endings and final newline. The source and target must share a base commit. Entries from other bases can still be read.
- **Undo** uses the checkpoint taken immediately before a restore. Preview that version and confirm the inverse operation. Checkpoints age out with the rest of the history.

Every restore targets **one exact path**. Inspect the action and the full before and after text. A preview is single use, expires in five minutes and belongs to the process that issued it. A changed working copy, path, base or file identity invalidates it. Restoring a file changes the working copy only. Git's staging area and every other edit stay in place. If a staged edit differs from the restored file, reviewing or committing the index can produce a different result.

## Where the copies live

History uses a private subdirectory of `~/.ai-change-reviewer/history-v1/` keyed to the canonical root and the worktree's Git entry. It survives restarting the dashboard. Pass `--storage /absolute/private/directory` to keep it under another location outside the checkout. Using a new clone creates a different history. The newest **20 snapshots** are retained, with a combined payload limit of **128 MiB**. An individual snapshot can use up to 64 MiB and 4 MiB of metadata. Identical consecutive captures share an entry. Clearing history deletes these checkpoints and ignore choices for this worktree. It also clears saved Studio decisions, notes, activity and test history, then captures the current checkout again. Working files, commits and previously exported documents remain untouched.

History contains **local plaintext source**. Keep the directory private and out of cloud sync. On POSIX the store requires owner-only directories and files. On Windows use your own private user profile and check its access controls. These copies are for short-term recovery. Maintain a separate backup of important work.

## What can be restored

Only complete UTF-8 text visible in the dashboard is eligible. Hidden credentials, binary and oversized files, ambiguous paths, links, renames and paths with missing parent directories remain review-only. Secret detection is heuristic. Never rely on it to decide whether it is safe to share a report. The reviewer does not apply Git filters when restoring committed bytes. Windows line endings may differ from those produced by a normal Git checkout.

Pause agents and editors that are actively writing the selected file. A local lock coordinates history changes. It cannot lock other applications or protect against a malicious process with the same filesystem permissions. The reviewer validates a private backup, moves the previous file aside and creates the replacement exclusively. On a write error, look for the reported `.acr-recover-*/previous` in the affected directory. Inspect this source copy before staging any files. If a process was interrupted, close all Studio sessions before investigating a stale `snapshot.lock` in the private history folder.
