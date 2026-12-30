import { createHash } from 'node:crypto';

// The shell alone holds the credential. Each review runs in its own opaque
// origin so a rendered source file never has access to the watch channel.
function watch(interval) {
  const token = location.hash.slice(1);
  history.replaceState(null, '', '/');
  const get = id => document.getElementById(id);
  const status = get('status'), info = get('info'), open = get('open'), list = get('history');
  const frames = new Map();
  let current, waiting, busy = false;
  const notify = (text, warn = true) => {
    status.textContent = text;
    status.className = warn ? 'warn' : 'ok';
  };
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    notify('Open the full private URL printed in the terminal.');
    return;
  }
  async function read(url, extra = {}) {
    const r = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, ...extra } });
    if (!r.ok) throw Error('Unavailable');
    return r;
  }
  function render() {
    for (const [id, frame] of frames) frame.hidden = id !== list.value;
    const stale = list.value !== current?.id;
    open.hidden = !stale || !current;
    open.textContent = frames.has(current?.id) ? 'Return to latest' : 'Open new review';
    list.hidden = !frames.size;
    if (!current) return;
    notify(stale ? 'Outdated review · Save your work before leaving' : 'Live · Up to date', stale);
    info.textContent = 'Latest · ' + current.files + ' files · ' +
      (current.checks ? current.passed + '/' + current.checks + ' checks passed' : 'No checks recorded') +
      ' · ' + current.verdict;
  }
  async function load(meta) {
    if (!frames.has(meta.id)) {
      const oldest = frames.keys().next().value;
      if (frames.size >= 3 && !confirm('Close review ' + oldest.slice(0, 9) +
          '? Unsaved decisions in that review will be lost. Cancel to save them first.')) return;
      const html = await (await read('/snapshot', { 'If-Match': '"' + meta.id + '"' })).text();
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
      frame.title = 'Review ' + meta.id.slice(0, 9);
      frame.srcdoc = html;
      if (frames.size >= 3) {
        frames.get(oldest).remove();
        frames.delete(oldest);
        list.remove(0);
      }
      document.body.append(frame);
      frames.set(meta.id, frame);
      list.add(new Option(meta.id.slice(0, 9) + ' · ' + new Date().toLocaleTimeString(), meta.id));
    }
    list.value = meta.id;
  }
  async function poll(requested = false) {
    if (busy) return;
    busy = true;
    open.disabled = true;
    clearTimeout(waiting);
    try {
      current = await (await read('/status')).json();
      if (requested || !frames.size) await load(current);
      render();
    } catch {
      current = null;
      open.hidden = true;
      notify('Cannot verify freshness · Retrying');
      info.textContent = 'Check the server and repository.';
    } finally {
      busy = false;
      open.disabled = false;
      waiting = setTimeout(poll, interval);
    }
  }
  list.onchange = render;
  open.onclick = () => poll(true);
  get('theme').onclick = () => {
    get('theme').setAttribute('aria-pressed', String(document.body.classList.toggle('dark')));
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  poll();
}

export function liveShell(interval, dashboard) {
  const sha = value => "'sha256-" + createHash('sha256').update(value).digest('base64') + "'";
  const script = ('(' + watch + ')(' + interval + ');').replaceAll('\r\n', '\n');
  // srcdoc inherits its parent's CSP. Permit exactly the existing offline
  // dashboard's code and styles in addition to our fixed shell.
  const hashes = dashboard.match(/<meta http-equiv="Content-Security-Policy" content="[^"]*script-src ('sha256-[A-Za-z0-9+/=]+'); style-src ('sha256-[A-Za-z0-9+/=]+')/);
  if (!hashes) throw Error('Cannot validate offline dashboard policy.');
  const css = `body{margin:0;height:100vh;height:100dvh;display:flex;flex-direction:column;color:#f8fafc;background:#101e34;font:14px/1.4 system-ui,sans-serif}
header{padding:8px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
button,select{background:#203453;color:white;border:1px solid #475775;padding:6px 9px;border-radius:7px;font:inherit;cursor:pointer}
button:disabled{opacity:.7}button:focus-visible,select:focus-visible{outline:2px solid #73ebd7}
#open{background:#ffd68a;color:#301900;font-weight:650}#info{margin-right:auto;color:#c6d4e6}
.ok{color:#86efd1}.warn{color:#ffdc95}iframe{border:none;width:100%;flex:1;min-height:0;background:white}
.dark iframe{filter:invert(.91) hue-rotate(180deg)}
@media(max-width:750px){header{font-size:12px;gap:6px;padding:7px}#info{width:100%}button,select{padding:5px}}`;
  const policy = "default-src 'none'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; " +
    "base-uri 'none'; form-action 'none'; script-src " + sha(script) + ' ' + hashes[1] +
    '; style-src ' + sha(css) + ' ' + hashes[2];
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live review · AI Change Reviewer</title><style>${css}</style>
<body><header><strong id="status" role="status">Connecting…</strong><span id="info"></span>
<button id="open" hidden>Open new review</button><select id="history" aria-label="Review history" hidden></select>
<button id="theme" aria-pressed="false">Dark mode</button></header>
<script>${script}</script></body></html>`;
  return { html, policy };
}
