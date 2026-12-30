import { createHash } from 'node:crypto';

function viewer() {
  const get = id => document.getElementById(id);
  const report = JSON.parse(get('data').textContent);
  const container = get('preview');
  let mode = 'Split', active = 0;
  function group(id, labels, selected, onChange) {
    const parent = get(id);
    labels.forEach((text, i) => {
      const button = document.createElement('button');
      button.textContent = text;
      button.setAttribute('aria-pressed', String(i === selected));
      button.onclick = () => {
        for (const child of parent.children) child.setAttribute('aria-pressed', String(child === button));
        onChange(i);
        render();
      };
      parent.append(button);
    });
  }
  const modes = ['Split', 'Slider', 'Pixel changes'];
  group('modes', modes, 0, i => { mode = modes[i]; });
  group('screens', report.frames.map(f => f.width + ' × ' + f.height), 0, i => { active = i; });
  const setPosition = () => container.style.setProperty('--cut', get('slide').value + '%');
  get('slide').oninput = setPosition;
  function render() {
    const f = report.frames[active], [before, after] = f.runs;
    get('alert').hidden = !f.incomplete;
    get('pixels').textContent = f.changed.toLocaleString('en-US') + ' pixels';
    get('fraction').textContent = (100 * f.changed / (f.width * f.height)).toFixed(2) + '% of viewport';
    get('noteCount').textContent = f.notes.length;
    const messages = [];
    for (const [run, name] of [[before, 'Before'], [after, 'After']]) {
      if (run.limited) messages.push(name + ' · Element limit reached');
      if (run.blocked) messages.push(name + ' · ' + run.blocked + ' blocked requests or popups');
      if (run.errors) messages.push(name + ' · ' + run.errors + ' page errors');
      if (run.overflow) messages.push(name + ' · ' + run.overflow + ' px horizontal overflow');
    }
    const count = Math.max(...f.runs.map(r => r.probes.length));
    const rows = Array.from({ length: count }, (_, i) => {
      const probe = before.probes[i] || after.probes[i];
      const tr = document.createElement('tr');
      const action = { click: 'Click', fill: 'Fill', expect: 'Check text' }[probe.kind];
      const td = document.createElement('td');
      td.textContent = probe.step + '. ' + action;
      tr.append(td);
      for (const run of f.runs) {
        const cell = document.createElement('td');
        const state = run.probes[i];
        cell.textContent = state ? state.ok ? 'Pass' : 'Miss' : 'Skipped';
        cell.className = state?.ok ? 'ok' : 'miss';
        tr.append(cell);
      }
      return tr;
    });
    get('probes').replaceChildren(...rows);
    get('checks').hidden = count === 0;
    get('empty').hidden = !!count;
    get('notes').replaceChildren(...[...messages, ...f.notes].map(note => {
      const li = document.createElement('li');
      li.textContent = note;
      return li;
    }));
    get('noNotes').hidden = messages.length + f.notes.length > 0;
    container.className = mode === 'Split' ? 'split' : mode === 'Slider' ? 'slider' : 'mask';
    get('slideArea').hidden = mode !== 'Slider';
    get('legend').hidden = mode !== 'Pixel changes';
    get('before').src = 'data:image/png;base64,' + before.image;
    get('after').src = 'data:image/png;base64,' + after.image;
    get('diff').src = 'data:image/png;base64,' + f.mask;
    container.style.setProperty('--max', Math.min(f.width, Math.round(600 * f.width / f.height)) + 'px');
    setPosition();
  }
  render();
}

const css = `
:root{color-scheme:light dark;--paper:#fff;--bg:#f2f5fa;--ink:#14233d;--rule:#dce3ee;--muted:#566982;--brand:#413cb4;--ok:#00745c;--red:#b3294a;--pill:#e8ebff}
@media(prefers-color-scheme:dark){:root{--paper:#152034;--bg:#0d1626;--ink:#f0f5ff;--rule:#364661;--muted:#b0bdd3;--brand:#bdc8ff;--ok:#84e0bf;--red:#ff91ac;--pill:#303a60}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{background:#10213b;color:#f9fbff}header div{display:flex;align-items:center;gap:12px;font-size:16px;font-weight:650;padding:17px 0}
header span{margin-left:auto;font-size:13px;color:#95edd4}header svg{width:30px;height:30px}
main,header div{width:min(94%,1550px);margin:auto}h1{font-size:clamp(28px,3vw,42px);line-height:1.12;letter-spacing:-1.2px;margin:0 0 10px}
h2{font-size:17px;margin:0 0 13px}p{margin:0;color:var(--muted)}.hero,.bar,.tabs,.facts{display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.hero{padding:32px 0 25px}.tag{background:var(--pill);color:var(--brand);font-weight:700;padding:8px 15px;border-radius:26px}
.bar{margin-bottom:18px}.tabs{gap:3px;background:var(--paper);border:1px solid var(--rule);padding:4px;border-radius:12px}
button{background:transparent;border:0;border-radius:8px;font:inherit;font-weight:600;font-size:14px;padding:8px 14px;color:var(--muted);cursor:pointer}
button[aria-pressed=true]{background:#4243b6;color:white}button:hover{outline:2px solid #838aec}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start}
.box{background:var(--paper);border:1px solid var(--rule);border-radius:17px;padding:19px;min-width:0;box-shadow:0 3px 8px #10213b05}
#preview{display:grid;justify-content:center;gap:17px;grid-template-columns:minmax(0,var(--max));position:relative}
#preview.split{grid-template-columns:repeat(2,minmax(0,var(--max)))}
figure{margin:0;position:relative}figcaption{display:flex;gap:9px;align-items:center;font-weight:700;font-size:14px;margin-bottom:13px}
figcaption:before{content:'';width:9px;height:9px;background:#97a8ca;border-radius:50%}.post figcaption:before{background:#6658e8}
img{display:block;width:100%;border-radius:10px;border:1px solid var(--rule)}
.slider .pre,.slider .post{grid-area:1/1}.slider .post{clip-path:inset(0 0 0 var(--cut))}.slider .post figcaption{justify-content:end}
.slider .pre:after{content:'';position:absolute;inset:34px auto 0 var(--cut);border-left:2px solid #635aff;box-shadow:0 0 5px #0d112b33}
.mask .pre,.mask .post,.slider .delta,.split .delta{display:none}
label{display:block;padding:14px 0 0;font-size:13px;color:var(--muted)}[hidden]{display:none!important}
input{width:100%;accent-color:#5350db}#legend{padding-top:12px}#alert{padding:14px;background:var(--pill);color:var(--ink);margin-bottom:16px}
aside{display:grid;gap:14px}.metric{font-size:27px;font-weight:700;letter-spacing:-.65px;font-variant-numeric:tabular-nums}
aside p,footer,#legend{font-size:13px}table{width:100%;font-size:14px;border-collapse:collapse;text-align:left}th{font-size:12px;color:var(--muted);font-weight:600}
td,th{padding:7px 0;border-bottom:1px solid var(--rule)}.ok{color:var(--ok);font-weight:700}.miss{color:var(--red);font-weight:700}
ul{font-size:14px;margin:0;max-height:254px;padding:0;overflow:auto;list-style:none}li{padding:7px 0;border-top:1px solid var(--rule);overflow-wrap:anywhere}
#noteCount{float:right;color:var(--muted)}footer{margin:22px 0;color:var(--muted)}
@media(max-width:1030px){.grid{grid-template-columns:100%}aside{grid-template-columns:repeat(auto-fit,minmax(min(265px,100%),1fr))}}
@media(max-width:640px){#preview.split{grid-template-columns:minmax(0,var(--max))}.box{padding:12px}header div{font-size:13px}header span{font-size:11px}button{font-size:12px;padding:8px}.hero{padding:22px 0 16px}.tabs{gap:0}}
`;

export function visualHtml(report) {
  const digest = s => "'sha256-" + createHash('sha256').update(s).digest('base64') + "'";
  const code = ('(' + viewer + ')();').replaceAll('\r\n', '\n');
  const payload = JSON.stringify(report).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
  const label = report.status === 'Differences' ? 'Differences detected' :
    report.status === 'No differences' ? 'No differences detected' : 'Inconclusive';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src ${digest(code)}; style-src ${digest(css)}; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Visual review · AI Change Reviewer</title><style>${css}</style></head>
<body><header><div><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#79e4bb"/><path d="M7 10h8M7 21h8m-4-4v8m7-10 3 3 5-6" fill="none" stroke="#10213b" stroke-width="2.5" stroke-linecap="round"/></svg> AI Change Reviewer<span>${report.demo ? 'Synthetic checkout' : 'Private capture'}</span></div></header>
<main><section class="hero"><div><h1>${report.demo ? 'Did the coupon work?' : 'Visual review'}</h1>
<p>${report.demo ? 'Apply SAVE3 to a $36 order. Check the total and try the phone layout.' : 'Compare the same viewport after the same actions.'}</p></div><div class="tag">${label}</div></section>
<noscript>Open in a browser with JavaScript enabled.</noscript>
<nav class="bar"><div id="screens" class="tabs" role="group" aria-label="Screen size"></div><div id="modes" class="tabs" role="group" aria-label="Compare"></div></nav>
<p id="alert" hidden>This capture is incomplete. Check the baseline, blocked requests and probe results.</p>
<div class="grid"><section class="box"><div id="preview">
<figure class="pre"><figcaption>Before</figcaption><img id="before" alt="Before the change"></figure>
<figure class="post"><figcaption>After</figcaption><img id="after" alt="After the change"></figure>
<figure class="delta"><figcaption>Changed pixels</figcaption><img id="diff" alt="Differences highlighted in pink"></figure>
</div><label id="slideArea" hidden>Drag to compare<input id="slide" type="range" min="0" max="100" value="50"></label>
<p id="legend" hidden>Pink marks pixels where at least one RGB channel changed by more than 16.</p></section>
<aside aria-live="polite"><section class="box"><h2>Visual change</h2><div class="metric" id="pixels"></div><p id="fraction"></p></section>
<section class="box"><h2>Interaction checks</h2><table id="checks"><thead><tr><th>Step</th><th>Before</th><th>After</th></tr></thead><tbody id="probes"></tbody></table>
<p id="empty">No interaction steps supplied.</p></section>
<section class="box"><h2>Page changes <span id="noteCount"></span></h2><ul id="notes"></ul><p id="noNotes">No tracked element changes.</p></section></aside></div>
<footer>Measured in Chromium · Viewport only · A difference can be intentional. Confirm expected behaviour before accepting edits.</footer></main>
<script id="data" type="application/json">${payload}</script><script>${code}</script></body></html>\n`;
}
