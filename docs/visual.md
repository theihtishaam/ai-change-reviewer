# Compare two local applications

A green coupon message can hide a broken total. This report shows what changed after the same actions on two builds, at the same viewport size.

![Two checkout views. Both claim SAVE3 was applied. One charges $33, the other $36.](visual-comparison.png)

## Run the example

Visual comparison is optional. It uses a separate Playwright installation (1.48 or newer) and a Chromium browser. The rest of AI Change Reviewer works without them. From a trusted tools directory with a Node project, install them once if needed.

```sh
npm install --save-dev playwright
npx playwright install chromium
```

Use the absolute path to that trusted Playwright package. It runs as Node code with your permissions. If the reviewer already resolves the package from its own installation, omit `--playwright`. To use an installed Chrome or Edge instead of downloading Chromium, skip the browser install and pass `--channel chrome` or `--channel msedge`.

```sh
acr visual --demo --playwright /absolute/tools/node_modules/playwright --out ../checkout.html
```

In PowerShell with a trusted global installation and Chrome, use

```powershell
acr visual --demo --playwright "$(npm root -g)\playwright" --channel chrome --out ..\checkout.html
```

Open the output in your browser. The demo runs a synthetic checkout in memory. Compare the totals, switch to the phone viewport, drag the slider and select **Pixel changes**. The old checkout takes $3 off. The new one shows the discount but charges full price. The phone layout also overflows horizontally.

## Compare your own builds

Start both **trusted test builds** yourself, with synthetic data and stable fixtures. Choose the final URL of each page, without redirects. A normal run visits each page and takes measurements without filling fields or clicking. Use `--ready` to wait for a visible element in both builds.

```sh
acr visual --before http://127.0.0.1:3000/cart --after http://127.0.0.1:3001/cart --ready "#total" --playwright /absolute/tools/node_modules/playwright --out ../cart.html
```

To replay a flow, save an array like this in `actions.json`. Customize the CSS selectors and expected text for your fixture.

```json
[
  { "fill": "#coupon", "value": "SAVE3" },
  { "click": "#apply" },
  { "expect": "#total", "text": "$33.00" }
]
```

```sh
acr visual --before http://localhost:3000/cart --after http://localhost:3001/cart --steps actions.json --size 390x844 --strict --playwright /absolute/tools/node_modules/playwright --out ../coupon.html
```

- The steps file accepts up to 10 actions and 16 KiB. A selector should match a single visible element. Text checks compare trimmed visible text exactly. A failed step stops that side of the flow.
- By default the two viewports are 1280 × 800 and 390 × 844. Repeat `--size` for up to three distinct viewports from 280 × 280 to 1920 × 1200. Each capture starts in a fresh browser context with reduced motion, UTC time zone and US English.
- The self-contained HTML report contains viewport screenshots and visible labels. Keep it private. Use a new output path outside the checkout. Without `--out`, a new file is saved in your system’s temporary directory. Existing files are never overwritten.

## Interpret the results

| Exit | Meaning |
| --- | --- |
| 0 | Comparison completed. Differences are informational by default. |
| 1 | With `--strict`, a measured change or a missed step in the new build needs review. |
| 2 | Capture failed or the evidence is incomplete. Check setup, blocked requests, original page errors, failed baseline steps and the limit of 250 tracked elements. |

Pink pixels mark any RGB channel difference greater than 16. Element notes track common controls, headings, status messages and outputs by role or tag, ID, name or label and occurrence. Movement or resizing over 3 CSS pixels is flagged. A changed label without a stable identifier may appear as a removal and an addition. A small change can be important. Confirm the intended behaviour before accepting edits. Animation, changing data, fonts and timing can produce differences. A matching viewport says nothing about untested flows or content below the fold.

## Safety and limitations

- Only HTTP URLs using `127.0.0.1`, `localhost` or `[::1]` are accepted. Browser routing permits same-origin GET and HEAD requests. It blocks redirects, other methods, off-origin HTTP requests, WebSockets and service workers. Popups are closed. Use a static test build if a development server relies on live reload, third-party assets or streamed responses.
- Real apps run JavaScript and may change state even on page load or a GET. Browser routing provides limited safeguards. Never use this on an untrusted branch, a production system or a page with real customer data. Do not use secrets in steps. If stronger isolation is needed, run both builds and the reviewer in a disposable environment with restricted network access.
- URL capture requires a host that supports Chromium sandboxing. The built-in demo uses Playwright’s default launch settings and only renders the bundled example. Nothing installs browsers, launches app servers or executes project test commands automatically.
