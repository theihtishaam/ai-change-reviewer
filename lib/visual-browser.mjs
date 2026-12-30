import { checkoutPage } from './visual-demo.mjs';

// Runs only inside the temporary app context. Do not send the DOM, URLs,
// form values or console output to the report.
function layout() {
  const controls = document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role=button], [role=link], h1, h2, [role=status], output');
  const nodes = [], occurrences = new Map();
  let limited = false;
  for (const el of controls) {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (!r.width || !r.height || s.visibility === 'hidden' || !Number(s.opacity)) continue;
    if (nodes.length === 250) { limited = true; break; }
    const role = el.getAttribute('role') || el.localName;
    const label = (el.getAttribute('aria-label') || (el.matches('input,textarea,select') ?
      el.getAttribute('placeholder') : el.innerText) || el.name || role).replace(/\s+/g, ' ').trim().slice(0, 84);
    const key = JSON.stringify([role, el.id || el.name || label]);
    const index = occurrences.get(key) ?? 0;
    occurrences.set(key, index + 1);
    nodes.push({ key: key + index, label, disabled: el.matches(':disabled,[aria-disabled="true"]'),
      clipped: r.left < -1 || r.right > innerWidth + 1,
      box: [r.x, r.y, r.width, r.height].map(Math.round) });
  }
  return { nodes, limited, overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth) };
}

async function record(browser, { urls, steps, demo, ready }, size, index) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: 'reduce',
    acceptDownloads: false, serviceWorkers: 'block', locale: 'en-US', timezoneId: 'UTC' });
  try {
    const origin = demo ? null : new URL(urls[index]).origin;
    let blocked = 0, errors = 0;
    if (!context.routeWebSocket) throw Error('Visual comparison requires Playwright 1.48 or newer.');
    await context.routeWebSocket('**/*', socket => { blocked++; socket.close(); });
    await context.route('**/*', async route => {
      const req = route.request();
      if (origin && new URL(req.url()).origin === origin && ['GET', 'HEAD'].includes(req.method())) {
        // route.continue() follows redirects without calling this handler again.
        // Fetch only the single hop and reject redirects before Chromium sees them.
        let response;
        try {
          response = await route.fetch({ maxRedirects: 0, timeout: 10000 });
          if (![301, 302, 303, 307, 308].includes(response.status())) {
            await route.fulfill({ response });
            return;
          }
        } catch {
          // Transport failures leave the capture incomplete.
        } finally { if (response) await response.dispose().catch(() => {}); }
      }
      blocked++;
      await route.abort('blockedbyclient').catch(() => {});
    });
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    page.on('pageerror', () => { errors++; });
    page.on('response', response => { if (response.status() >= 400) errors++; });
    page.on('popup', popup => { blocked++; popup.close().catch(() => {}); });
    if (demo) await page.setContent(checkoutPage(index === 1));
    else {
      const response = await page.goto(urls[index], { waitUntil: 'load', timeout: 15000 });
      if (!response?.ok() || new URL(page.url()).origin !== origin) throw Error('Could not load comparison target.');
    }
    if (ready) await page.locator(ready).waitFor({ state: 'visible' });
    const probes = [];
    for (const [number, step] of steps.entries()) {
      const node = page.locator(step.selector);
      const probe = { step: number + 1, kind: step.kind, ok: false };
      probes.push(probe);
      try {
        if (step.kind === 'click') await node.click();
        if (step.kind === 'fill') await node.fill(step.value);
        if (step.kind === 'expect') {
          await node.waitFor({ state: 'visible' });
          await page.waitForFunction(({ selector, value }) => {
            const el = document.querySelector(selector);
            return el && el.innerText?.trim() === value;
          }, step);
        }
        probe.ok = true;
      } catch {
        // Later steps cannot be interpreted when an earlier action failed.
        break;
      }
    }
    if (!demo && new URL(page.url()).origin !== origin) throw Error('The page navigated away from its origin.');
    await page.waitForFunction(() => document.fonts.status === 'loaded');
    const image = await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', timeout: 10000 });
    const state = await page.evaluate(layout);
    return { ...state, probes, errors, blocked, image: image.toString('base64') };
  } finally { await context.close(); }
}

// Pixel comparison uses a separate, blank context. It never executes the
// application's scripts or accepts an image supplied by an agent.
async function difference({ width, height, a, b }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  async function pixels(src) {
    const image = new Image();
    image.src = 'data:image/png;base64,' + src;
    await image.decode();
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  }
  const before = await pixels(a), after = await pixels(b);
  let changed = 0;
  const d = after.data;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - before.data[i]) > 16 || Math.abs(d[i+1] - before.data[i+1]) > 16 ||
        Math.abs(d[i+2] - before.data[i+2]) > 16) {
      changed++;
      d[i] = 233;
      d[i+1] = 47;
      d[i+2] = 98;
    } else {
      const gray = 185 + Math.round((d[i] + d[i+1] + d[i+2]) / 11);
      d[i] = d[i+1] = d[i+2] = gray;
    }
  }
  ctx.putImageData(after, 0, 0);
  return { changed, mask: canvas.toDataURL().split(',')[1] };
}

export function compareLayout(before, after) {
  const notes = [];
  const remaining = new Map(after.nodes.map(node => [node.key, node]));
  for (const old of before.nodes) {
    const next = remaining.get(old.key);
    if (!next) { notes.push('Missing · ' + old.label); continue; }
    remaining.delete(old.key);
    if (old.label !== next.label) notes.push('Text · ' + old.label + ' → ' + next.label);
    if (old.disabled !== next.disabled) notes.push((next.disabled ? 'Disabled · ' : 'Enabled · ') + next.label);
    if (next.clipped !== old.clipped) notes.push((next.clipped ? 'Off screen · ' : 'Fits · ') + next.label);
    if (next.box.some((x, i) => Math.abs(x - old.box[i]) > 3)) notes.push('Layout · ' + next.label);
  }
  for (const added of remaining.values()) notes.push('Added · ' + added.label);
  if (before.overflow !== after.overflow) notes.push('Horizontal overflow · ' + before.overflow + ' → ' + after.overflow + ' px');
  if (before.errors !== after.errors) notes.push('Page errors · ' + before.errors + ' → ' + after.errors);
  return notes;
}

export async function compareViews(browser, options) {
  const frames = [];
  const comparator = await browser.newPage();
  try {
    for (const size of options.sizes) {
      const runs = [];
      for (const index of [0, 1]) {
        try { runs.push(await record(browser, options, size, index)); }
        catch { throw Error('Could not capture the ' + (index ? 'after' : 'before') + ' page at ' + size.width + ' px. Check its URL, availability and ready selector.'); }
      }
      const [before, after] = runs;
      const diff = await comparator.evaluate(difference, { ...size, a: before.image, b: after.image });
      const notes = compareLayout(before, after);
      const incomplete = runs.some(r => r.blocked || r.limited) || before.probes.some(p => !p.ok) || before.errors > 0;
      const changed = diff.changed > 0 || notes.length > 0 || after.probes.some(p => !p.ok);
      frames.push({ ...size, ...diff, notes, incomplete, changedView: changed,
        runs: runs.map(({ nodes, ...data }) => data) });
    }
  } finally { await comparator.close(); }
  const status = frames.some(f => f.incomplete) ? 'Inconclusive' : frames.some(f => f.changedView) ? 'Differences' : 'No differences';
  return { demo: options.demo, frames, status };
}
