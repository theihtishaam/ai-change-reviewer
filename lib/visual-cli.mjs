import { randomUUID } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compareViews } from './visual-browser.mjs';
import { visualHtml } from './visual-report.mjs';

const help = `AI Change Reviewer / visual comparison

  acr visual --demo --out ../checkout.html
  acr visual --before http://127.0.0.1:3000 --after http://127.0.0.1:3001
             [--steps actions.json] [--ready SELECTOR] [--size 1280x800]
             [--strict] [--channel chrome] [--playwright ABSOLUTE_PATH]
             [--out ../comparison.html]

Requires Playwright 1.48+ and Chromium, installed separately. See docs/visual.md.
Use only trusted HTTP loopback apps and test data. Pages run JavaScript.
Compares visible controls, text, positions, errors, page overflow and pixels.
Repeat --size up to three times. Defaults to 1280x800 and 390x844.
--steps accepts a local JSON array with up to ten click, fill or expect steps.
--strict exits 1 on differences. A failed baseline probe or blocked request
makes the result inconclusive (2). Reports contain private screenshots.`;

export function localURL(value) {
  if (typeof value !== 'string' || !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(value))
    throw Error('Specify an HTTP URL on 127.0.0.1, localhost or [::1].');
  const url = new URL(value);
  if (url.username || url.password || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw Error('Use a loopback URL without credentials.');
  return url.href;
}

export function visualSteps(input) {
  if (!Array.isArray(input) || input.length > 10) throw Error('Use an array of up to 10 steps.');
  return input.map((step, i) => {
    const invalid = () => { throw Error('Invalid visual step ' + (i + 1) + '. Use click, fill with value, or expect with text.'); };
    if (!step || typeof step !== 'object' || Array.isArray(step)) invalid();
    const kind = ['click', 'fill', 'expect'].find(key => Object.hasOwn(step, key));
    const field = { click: null, fill: 'value', expect: 'text' }[kind];
    if (!kind || Object.keys(step).some(key => key !== kind && key !== field) ||
        typeof step[kind] !== 'string' || !step[kind].trim() || step[kind].length > 200 ||
        (field && (typeof step[field] !== 'string' || step[field].length > 500))) invalid();
    return { kind, selector: step[kind], value: field ? step[field] : undefined };
  });
}

export function viewports(sizes = ['1280x800', '390x844']) {
  if (sizes.length > 3 || !sizes.length || new Set(sizes).size !== sizes.length) throw Error('Use one to three distinct sizes.');
  return sizes.map(size => {
    const [, w, h] = /^([1-9]\d{2,3})x([1-9]\d{2,3})$/.exec(size) || [];
    if (!w || +w < 280 || +w > 1920 || +h < 280 || +h > 1200) throw Error('Use --size WIDTHxHEIGHT from 280x280 to 1920x1200.');
    return { width: +w, height: +h };
  });
}

function loadPlaywright(path) {
  const require = createRequire(import.meta.url);
  if (path !== undefined && !isAbsolute(path)) throw Error('Use an absolute path to a trusted Playwright package.');
  try {
    const manifest = path ? join(path, 'package.json') : require.resolve('playwright/package.json');
    const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
    const [major, minor] = String(version).split('.').map(Number);
    if (name !== 'playwright' || !(major > 1 || (major === 1 && minor >= 48))) throw Error('Unsupported package');
    return require(path ?? 'playwright').chromium;
  } catch { throw Error('Install Playwright 1.48+ separately and use --playwright ABSOLUTE_PATH_TO_PLAYWRIGHT. See docs/visual.md.'); }
}

export async function runVisual(args) {
  const string = { type: 'string' };
  const { values: v } = parseArgs({ args, options: {
    help: { type: 'boolean', short: 'h' }, demo: { type: 'boolean' }, strict: { type: 'boolean' },
    size: { ...string, multiple: true }, before: string, after: string, steps: string, out: string,
    channel: string, playwright: string, ready: string,
  } });
  if (v.help) { console.log(help); return 0; }
  if (v.demo && ['before', 'after', 'steps', 'ready'].some(key => key in v))
    throw Error('Use --demo alone or compare local URLs without --demo.');
  if (v.channel !== undefined && !['chrome', 'msedge', 'chromium'].includes(v.channel)) throw Error('Choose chrome, msedge or chromium.');
  const urls = v.demo ? [] : [localURL(v.before), localURL(v.after)];
  if (v.steps !== undefined && (!statSync(v.steps).isFile() || statSync(v.steps).size > 16384)) throw Error('Use a steps file up to 16 KiB.');
  const steps = visualSteps(v.demo ? [{ click: '#apply' }, { expect: '#total', text: '$33.00' }] :
    v.steps === undefined ? [] : JSON.parse(readFileSync(v.steps, 'utf8')));
  const sizes = viewports(v.size);
  const chromium = loadPlaywright(v.playwright);
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: v.channel, chromiumSandbox: !v.demo,
      args: ['--disable-crash-reporter', '--disable-crashpad-for-testing'] });
  } catch {
    throw Error('Could not launch Chromium. Check browser installation, --channel chrome or msedge, and host support for Chromium sandboxing.');
  }
  let result;
  try {
    result = await compareViews(browser, { urls, sizes, steps, ready: v.ready, demo: Boolean(v.demo) });
  } finally { await browser.close(); }
  const out = v.out ?? join(tmpdir(), 'acr-visual-' + randomUUID() + '.html');
  writeFileSync(out, visualHtml(result), { flag: 'wx', mode: 0o600 });
  console.log('Visual review | ' + result.status + ' | ' + sizes.length + ' viewports\n' + pathToFileURL(out).href);
  if (!v.demo) console.log('Private screenshots and visible text. Inspect before sharing.');
  return result.status === 'Inconclusive' ? 2 : v.strict && result.status === 'Differences' ? 1 : 0;
}
