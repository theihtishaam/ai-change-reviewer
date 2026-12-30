import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { parseArgs } from 'node:util';
import { dashboardHtml } from './dashboard.mjs';
import { review } from './decision.mjs';
import { inspectDashboard } from './review.mjs';
import { liveShell } from './live-shell.mjs';

const help = `AI Change Reviewer / live review

  acr live [--base REF] [--allow PATH] [--require NAME] [--interval MS]

Open the private loopback URL printed in this terminal. Leave the server
running during review. Stop it with Ctrl+C. Only run in a trusted Git root.
Polling detects changes to the source and recorded checks. Refresh explicitly
to open a new review. No commands are launched from the browser. Snapshots
may contain source. Do not share the URL or forward the port.

--interval  Milliseconds between polls, 1000–60000 (default 4000)
--base      Local revision to compare with (default HEAD)
--allow     Project-relative path in scope (repeatable)
--require   Expected recorded check (repeatable)`;

export async function startLive({ root = process.cwd(), interval = 4000, base = 'HEAD', allow, require: checks } = {}) {
  if (!Number.isSafeInteger(interval) || interval < 1000 || interval > 60000) throw Error('Use --interval 1000 to 60000 ms.');
  const checkout = realpathSync.native(root);
  const token = randomBytes(32).toString('base64url');
  const expected = Buffer.from('Bearer ' + token);
  const options = { base, allow, require: checks };
  let host, cached;
  const snapshot = () => {
    if (cached && Date.now() - cached.time < Math.min(1000, interval)) return cached;
    if (realpathSync.native(checkout) !== checkout) throw Error('The Git root has moved.');
    const report = review(checkout, options, inspectDashboard);
    const id = createHash('sha256').update(JSON.stringify([report.fingerprint, report.checks])).digest('hex');
    if (cached?.id === id) {
      cached.time = Date.now();
      return cached;
    }
    cached = {
      id, time: Date.now(), html: dashboardHtml(report),
      meta: JSON.stringify({ id, files: report.files.length, verdict: report.verdict,
        passed: report.checks.filter(c => c.status === 'passed').length, checks: report.checks.length }),
    };
    return cached;
  };
  const { html, policy } = liveShell(interval, snapshot().html);
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 8192 }, (req, res) => {
    const reply = (status, body = '', type = 'text/plain') => {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
        'Cache-Control': 'no-store', 'Content-Security-Policy': policy });
      res.end(body);
    };
    const h = req.headers;
    if (req.method !== 'GET' || h['content-length'] || h['transfer-encoding']) return reply(405);
    if (h.host !== host || (h.origin !== undefined && h.origin !== 'http://' + host) ||
        ![undefined, 'none', 'same-origin'].includes(h['sec-fetch-site'])) return reply(403);
    if (req.url === '/') return reply(200, html, 'text/html');
    if (req.url !== '/status' && req.url !== '/snapshot') return reply(404);
    const auth = Buffer.from(h.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return reply(401);
    try {
      const { id, meta, html: content } = snapshot();
      if (req.url === '/status') return reply(200, meta, 'application/json');
      // Avoid displaying one version under the identity of another during rapid changes.
      if (h['if-match'] !== '"' + id + '"') return reply(412);
      return reply(200, content, 'text/html');
    } catch {
      return reply(503, 'No stable snapshot. Check the local working tree.');
    }
  });
  server.maxConnections = 12;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      host = '127.0.0.1:' + server.address().port;
      resolve();
    });
  });
  return {
    url: 'http://' + host + '/#' + token,
    close: () => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

export async function runLive(args) {
  const { values } = parseArgs({ args, options: {
    help: { type: 'boolean', short: 'h' }, base: { type: 'string' }, interval: { type: 'string' },
    allow: { type: 'string', multiple: true }, require: { type: 'string', multiple: true },
  } });
  if (values.help) { console.log(help); return 0; }
  const server = await startLive({ ...values, interval: values.interval === undefined ? 4000 : Number(values.interval) });
  console.log('Live review | Private URL grants access to source code. Press Ctrl+C to stop.\n' + server.url);
  await new Promise(resolve => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await server.close();
  return 0;
}
