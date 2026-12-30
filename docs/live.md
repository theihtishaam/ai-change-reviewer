# Follow a checkout during review

Run this from the root of a trusted Git checkout.

```sh
acr live
```

Open the complete private URL printed in the terminal. Leave the command running while an agent edits the project. Press Ctrl+C in the terminal to stop serving reviews.

1. The first snapshot opens in the review dashboard. Inspect files, record decisions and export work as usual. Changes in the dashboard stay in your browser.
2. When the source or recorded checks change, the top bar marks the open review **Outdated**. Your current view remains in place. Save your decisions before moving on.
3. Select **Open new review** to inspect the latest snapshot. Use the history menu to return to an earlier review in the same tab. Decisions are kept separate for each snapshot.
4. Up to three snapshots stay in memory. Opening a fourth asks before closing the oldest one. Cancel if you still need to export it. Reloading or closing the tab discards all unsaved work.

## Scope and polling

```sh
acr live --base HEAD --allow src --allow test --require checkout --interval 5000
```

- `--base` chooses a local revision. The default is `HEAD`.
- Repeat `--allow` with repository-relative file or directory names. Out-of-scope edits are flagged and remain visible. The list does **not** hide source.
- Repeat `--require` for expected recorded checks. The server reads existing evidence and never starts those checks.
- `--interval` sets the time between polls in milliseconds, from 1000 to 60000. The default is 4000. Large checkouts may benefit from slower polling. A snapshot can be cached for one second. Browser background throttling may delay updates.
- **Cannot verify freshness** means a poll or snapshot transfer failed. The current dashboard stays open while the browser retries. Confirm the latest source and evidence before using any exported decisions.

## Access and privacy

The command binds only to `127.0.0.1` on an automatically assigned port. Every launch generates a fresh access token. The URL fragment carries that credential to the page. The page removes the fragment from the address bar, keeps the credential in memory and reads the server using authenticated GET requests. Reloading requires opening the full terminal URL again.

Anyone with the URL and access to the listener can read review data, which may include private source. Keep terminal logs private. Do not forward the port, share the link, expose it through a tunnel or use it on a shared machine. Stopping the server prevents new reads. Already displayed snapshots and exported files remain available until you close or remove them.

The browser has no API for starting commands, editing the worktree or writing decisions back to the server. Each view runs in a sandboxed frame. The same Git inspection and local evidence rules apply as in a regular review. For a one-time snapshot without a listener, use `acr dashboard`.
