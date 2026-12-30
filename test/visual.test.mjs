import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compareLayout, compareViews } from '../lib/visual-browser.mjs';
import { localURL, runVisual, viewports, visualSteps } from '../lib/visual-cli.mjs';
import { visualHtml } from '../lib/visual-report.mjs';

test('visual accepts only explicit HTTP loopback targets and bounded viewports', async () => {
  for (const url of ['http://127.0.0.1:3001/cart', 'http://localhost/', 'http://[::1]:8080/']) {
    assert.equal(localURL(url), url);
  }
  for (const url of ['file:///foo', 'https://localhost', 'http://localhost.invalid/', 'http://localhost@else.invalid',
    'http://127.1/', 'http://user:pass@127.0.0.1/', 'http://[::]', 'http://0.0.0.0']) {
    assert.throws(() => localURL(url));
  }
  assert.deepEqual(viewports(['1280x800']), [{ width: 1280, height: 800 }]);
  for (const sizes of [[], ['200x200'], ['1930x1080'], ['390x844', '390x844'], Array(4).fill('320x640')]) {
    assert.throws(() => viewports(sizes));
  }
  await assert.rejects(runVisual(['--demo', '--steps', 'ignored']), /alone/);
  await assert.rejects(runVisual(['--demo', '--playwright', 'relative']), /absolute path/);
  await assert.rejects(runVisual(['--demo', '--run', 'anything']), /Unknown option/);
});

test('visual steps permit only fill, click and text checks', () => {
  const parsed = visualSteps([{ fill: '#promo', value: 'SAVE3' }, { click: '#apply' }, { expect: '#total', text: '$33' }]);
  assert.deepEqual(parsed.map(x => x.kind), ['fill', 'click', 'expect']);
  assert.equal(parsed[2].value, '$33');
  for (const invalid of [{ run: 'hello' }, { click: '#order', js: 'do()' }, { click: '' }, null,
    { fill: '#x', value: 42 }, { expect: '#x' }, { click: 'a', fill: 'b' }]) {
    assert.throws(() => visualSteps([invalid]));
  }
  assert.throws(() => visualSteps(Array(11).fill({ click: '#a' })));
});

test('layout comparison records new overflow, text, movement and disabled controls', () => {
  const item = { key: 'button1', disabled: false, clipped: false, box: [10, 10, 20, 30], label: 'Submit' };
  const changed = { ...item, disabled: true, clipped: true, label: 'Pay', box: [15, 10, 20, 30] };
  const before = { nodes: [item], errors: 0, overflow: 0 };
  assert.deepEqual(compareLayout(before, before), []);
  assert.deepEqual(compareLayout(before, { nodes: [changed], errors: 1, overflow: 34 }), [
    'Text · Submit → Pay', 'Disabled · Pay', 'Off screen · Pay', 'Layout · Pay',
    'Horizontal overflow · 0 → 34 px', 'Page errors · 0 → 1',
  ]);
});

test('private visual report encodes page labels as data and pins viewer code', () => {
  const injection = '</script><script>alert(1)</script>';
  const html = visualHtml({ frames: [{ notes: [injection] }] });
  assert.ok(!html.includes(injection));
  assert.match(html, /default-src 'none'; img-src data:/);
  assert.equal(JSON.parse(html.match(/type="application\/json">(.*?)<\/script>/)[1]).frames[0].notes[0], injection);
  const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.ok(html.includes('sha256-' + createHash('sha256').update(code).digest('base64')));
});

test('visual exercises the coupon and compares responsive screenshots in Chromium', {
  skip: !process.env.ACR_BROWSER_TESTS,
}, async () => {
  const { chromium } = createRequire(import.meta.url)(process.env.ACR_BROWSER_TESTS);
  const browser = await chromium.launch(process.env.ACR_BUNDLED_CHROMIUM==='1'?{}:
    {channel:'chrome',args:['--disable-crash-reporter','--disable-crashpad-for-testing']});
  try {
    const result = await compareViews(browser, { demo: true, sizes: viewports(['390x844']),
      steps: visualSteps([{ click: '#apply' }, { expect: '#total', text: '$33.00' }]) });
    assert.equal(result.status, 'Differences');
    const frame = result.frames[0];
    assert.ok(frame.changed > 0);
    assert.ok(frame.runs[1].overflow > frame.runs[0].overflow);
    assert.deepEqual(frame.runs.map(run => run.probes.map(p => p.ok)), [[true, true], [true, false]]);
    const page = await browser.newPage({ viewport: { width: 320, height: 660 } });
    page.setDefaultTimeout(5000);
    await page.setContent(visualHtml(result));
    await page.getByRole('button', { name: 'Slider' }).click();
    await page.locator('#slide').fill('30');
    assert.equal(await page.locator('#preview').evaluate(el => el.style.getPropertyValue('--cut')), '30%');
    await page.getByRole('button', { name: 'Pixel changes' }).click();
    assert.ok(await page.locator('#diff').isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); }
});

test('local captures block off-origin reads, redirects and POST even when triggered by the page', {
  skip: !process.env.ACR_BROWSER_TESTS,
}, async t => {
  const requests = [];
  const serve = async handler => {
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }));
    return 'http://127.0.0.1:' + server.address().port;
  };
  const other = await serve((req, res) => { requests.push('other'); res.end(); });
  const origin = await serve((req, res) => {
    requests.push(req.method + ' ' + req.url);
    if (req.url === '/redirect') return res.writeHead(302, { Location: other }).end();
    res.writeHead(200, { 'Content-Type': 'text/html' });
    const source = '<input id="promo"><button onclick="document.querySelector(\'output\').innerText=\'saved\'">Apply</button><output></output>';
    if (req.url === '/plain') return res.end(source);
    res.end(source + '<img src="/redirect"><img src="' + other + '/"><script>fetch("/write",{method:"POST"}).catch(()=>{})</script>');
  });
  const { chromium } = createRequire(import.meta.url)(process.env.ACR_BROWSER_TESTS);
  const browser = await chromium.launch(process.env.ACR_BUNDLED_CHROMIUM==='1'?{}:
    {channel:'chrome',args:['--disable-crash-reporter','--disable-crashpad-for-testing']});
  try {
    const options = { sizes: viewports(['390x844']), ready: 'button',
      steps: visualSteps([{ fill: 'input', value: 'SAVE3' }, { click: 'button' }, { expect: 'output', text: 'saved' }]) };
    const same = await compareViews(browser, { ...options, urls: Array(2).fill(origin + '/plain') });
    assert.equal(same.status, 'No differences');
    const restricted = await compareViews(browser, { ...options, urls: Array(2).fill(origin + '/blocked') });
    assert.equal(restricted.status, 'Inconclusive');
    assert.ok(restricted.frames[0].runs.every(run => run.blocked >= 3));
    assert.ok(requests.includes('GET /redirect'));
    assert.ok(requests.every(r => r.startsWith('GET ')));
  } finally { await browser.close(); }
});
