// Render only the supplied snapshot. Never consult Git, the clock, or remote resources.
const statuses = ['passed', 'failed', 'stale', 'missing'];
const severities = ['high', 'medium', 'low'];
const verdicts = { blocked: 'Blocked', review: 'Review required', checked: 'Checked', clean: 'Clean' };
const counts = new Intl.NumberFormat('en-US');
const number = n => counts.format(n);
const label = value => value[0].toUpperCase() + value.slice(1);
const plural = (n, singular, many = singular + 's') => number(n) + ' ' + (n === 1 ? singular : many);

// Git allows newlines, control characters and direction overrides in path names.
// Keep them visible and on a single line in both output formats.
const plain = value => String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
  c => '\\u{' + c.codePointAt(0).toString(16).toUpperCase() + '}');
const escape = value => plain(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
// Entities keep Markdown links, table separators, mentions and raw HTML inert.
// Apply before placing untrusted text inside any table or list.
const md = value => plain(value)
  .replace(/[&<>\\\x60[\]!*_|~#@:=]/gu, c => '&#' + c.codePointAt(0) + ';')
  .replace(/\bwww\./giu, prefix => prefix.slice(0, -1) + '&#46;');
const location = (finding, encode) => finding.path ? encode(finding.path) +
  (Number.isSafeInteger(finding.line) && finding.line > 0 ? ':' + finding.line : '') : '';
const duration = ms => ms < 1000 ? number(ms) + ' ms' : number(Math.round(ms / 10) / 100) + ' s';
function receipt(check) {
  if (check.status === 'missing') return 'No recorded result';
  const parts = [];
  if (check.status === 'stale') parts.push('Earlier state');
  if (Number.isFinite(check.durationMs)) parts.push(duration(check.durationMs));
  if (Number.isInteger(check.exitCode)) parts.push('Exit ' + check.exitCode);
  else if (check.exitCode === null) parts.push('No exit code');
  return parts.join(' · ') || 'Current state';
}

function summarize(report) {
  const { checks, files, verdict } = report;
  const findings = [...report.findings].sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity));
  const high = findings.filter(f => f.severity === 'high').length;
  const tests = files.filter(f => f.test).length;
  const tally = Object.fromEntries(statuses.map(key => [key, checks.filter(c => c.status === key).length]));
  const { passed, failed, missing, stale } = tally;
  const current = passed + failed;
  const clean = verdict === 'clean' && !files.length;
  const actions = [];
  let title;
  if (failed) title = 'Checks failed on this version';
  else if (high) title = 'Review high-risk changes';
  else if (stale) title = 'Earlier checks are out of date';
  else if (missing) title = 'Required checks are missing';
  else if (clean) title = 'No changes to review';
  else if (!checks.length) title = 'No checks recorded';
  else if (findings.length) title = 'Review the flagged changes';
  else if (verdict !== 'checked') title = 'Review these edits';
  else title = 'Recorded checks passed';

  if (failed) actions.push('Investigate the failed checks and rerun them after the fix.');
  if (high) actions.push('Review the high-risk findings before merging.');
  if (stale) actions.push('Rerun stale checks on the current files. Earlier results do not cover these edits.');
  if (missing) actions.push('Run the missing checks against the current files.');
  if (!checks.length && !clean) actions.push('Record the relevant tests on this version before relying on the changes.');
  if (findings.length > high) actions.push('Inspect the flagged changes and confirm the intended behavior.');
  if (!actions.length) actions.push(clean ? 'Run another review after making changes.' : 'Read the diff and confirm the intended behavior before merging.');
  const tone = failed || high || verdict === 'blocked' ? 'danger' : clean ? 'neutral' :
    missing || stale || !checks.length || verdict === 'review' ? 'warn' : 'good';
  const status = Object.hasOwn(verdicts, verdict) ? verdicts[verdict] : 'Review required';
  return { actions, title, high, tally, current, tests, findings, tone, status };
}

export function markdown(report) {
  const { files, totals, checks } = report;
  const { title, high, tally, current, tests, findings, status, actions } = summarize(report);
  const lines = [
    '# AI Change Reviewer', '',
    ...(report.demo ? ['**Sample report · Synthetic changes**', ''] : []),
    '## ' + status + ' · ' + title, '',
    plural(files.length, 'changed file') + ' · ' + plural(tests, 'test file') + ' · +' + number(totals.added) +
      ' / −' + number(totals.removed) + ' lines · ' + plural(high, 'high-risk finding'), '',
    '### Checks on this version', '',
    '**' + current + ' of ' + checks.length + ' current** · ' + statuses.map(key => tally[key] + ' ' + key).join(' · '), '',
  ];
  if (checks.length) {
    lines.push('| Check | Status | Run details |', '| --- | --- | --- |');
    for (const c of checks) lines.push('| ' + md(c.name) + ' | ' + md(label(c.status)) + ' | ' + md(receipt(c)) + ' |');
  } else lines.push('No recorded checks are available for this comparison.');
  lines.push('', '### Next steps', '', ...actions.map(step => '- ' + step),
    '', '### Findings', '');
  if (!findings.length) lines.push('No findings from the enabled rules.');
  for (const f of findings) {
    lines.push('- **' + md(label(f.severity)) + ' · ' + md(f.title) + '**' +
      (f.path ? ' (' + location(f, md) + ')' : '') + ' — ' + md(f.detail));
  }
  lines.push('', '### Changed files', '');
  if (!files.length) lines.push('No changed files.');
  else {
    lines.push('| File | Change | Added | Removed |', '| --- | --- | ---: | ---: |');
    for (const f of files) lines.push('| ' + (f.previousPath ? md(f.previousPath) + ' → ' : '') + md(f.path) +
      ' | ' + md(label(f.kind)) + (f.test ? ' · Test' : '') +
      (f.binary ? ' · Binary or skipped | — | — |' : ' | +' + number(f.added) + ' | −' + number(f.removed) + ' |'));
  }
  lines.push('', '### Snapshot', '', '- Base · ' + md(report.base), '- Fingerprint · ' + md(report.fingerprint),
    '', 'Run `acr review` again after edits. This local report covers only the recorded checks and enabled rules.', '');
  return lines.join('\n');
}

const badge = (title, tone = 'neutral') =>
  `<span class="tag ${tone}"><i aria-hidden="true"></i>${escape(title)}</span>`;
const segment = (tone, count) => count > 0 ? `<span class="${tone}" style="flex:${Number(count)}"></span>` : '';
const heading = (text, meta) =>
  `<div class="row heading"><h2>${text}</h2><span class="meta">${meta}</span></div>`;

function fileRow(file) {
  const prior = file.previousPath ? '<bdi>' + escape(file.previousPath) + '</bdi> → ' : '';
  const delta = file.binary ? '<span class="meta">Binary or skipped</span>' :
    `<div class="lines"><span class="add">+${number(file.added)}</span><span class="del">−${number(file.removed)}</span>
    <div class="rail" aria-hidden="true">${segment('plus', file.added)}${segment('minus', file.removed)}</div></div>`;
  return `<tr><td><code>${prior}<bdi>${escape(file.path)}</bdi></code>${file.test ? '<span class="tag">Test</span>' : ''}</td>
    <td>${escape(label(file.kind))}</td><td>${delta}</td></tr>`;
}

function findingEntry(finding) {
  const point = location(finding, escape);
  return `<li class="entry">${badge(label(finding.severity), severities.includes(finding.severity) ? finding.severity : 'neutral')}
    <div><h3>${escape(finding.title)}</h3>${point ? '<code><bdi>' + point + '</bdi></code>' : ''}
    <p>${escape(finding.detail)}</p></div></li>`;
}

function checkEntry(check) {
  return `<li><div><code><bdi>${escape(check.name)}</bdi></code><span class="meta">${escape(receipt(check))}</span></div>
    ${badge(label(check.status), statuses.includes(check.status) ? check.status : 'neutral')}</li>`;
}

export function html(report) {
  const { files, checks, totals, demo } = report;
  const { title, status, tone, actions, high, tally, current, tests, findings } = summarize(report);
  const rail = statuses.map(key => segment(key, tally[key])).join('');
  const legend = statuses.map(key => `<div><dt class="key ${key}"><i></i>${label(key)}</dt><dd>${number(tally[key])}</dd></div>`).join('');
  const context = tally.stale ? 'Files changed during or after a check. Its previous exit code cannot confirm the current state.' :
    'Current results match this snapshot. Only the checks listed here are covered.';
  const summary = !checks.length ? 'No checks have been recorded for this comparison.' :
    plural(tally.passed, 'check') + ' passed on this snapshot.' +
    (tally.failed ? ' ' + number(tally.failed) + ' failed.' : '') +
    (tally.stale || tally.missing ? ' ' + plural(tally.stale + tally.missing, 'check needs', 'checks need') + ' a fresh run.' : '');
  const code = value => `<code><bdi>${escape(value)}</bdi></code>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${status} · AI Change Reviewer</title><style>${styles}</style></head>
<body><main>
<header><div class="identity">
<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#0b6158"/>
<path d="M9 10v6a6 6 0 0 0 6 6h3m-9-6a6 6 0 0 0 6-6V8" stroke="#b5f1df" stroke-width="2.4" fill="none" stroke-linecap="round"/>
<path d="m15 21 5 5 9-12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
AI Change Reviewer</div>
<div class="row">${demo ? badge('Sample report', 'warn') : ''}<span class="meta">Snapshot ${code(String(report.fingerprint).slice(0, 12))}</span></div></header>
<section class="card hero ${tone}"><div class="lead"><div class="headline">
${badge(status, tone)}<h1>${title}</h1><p>${summary}</p></div>
<div class="gauge"><div class="row"><h2>Checks on this version</h2><strong>${current} / ${checks.length}</strong></div>
<div class="rail" aria-hidden="true">${rail}</div><dl class="counts">${legend}</dl></div></div>
<dl class="metrics"><div><dt>Changed files</dt><dd>${number(files.length)}</dd></div>
<div><dt>Line changes</dt><dd><span class="add">+${number(totals.added)}</span> <span class="del">−${number(totals.removed)}</span></dd></div>
<div><dt>Test files</dt><dd>${number(tests)}</dd></div>
<div><dt>Findings</dt><dd>${number(findings.length)} <span class="meta">${high} high risk</span></dd></div></dl></section>
<div class="content"><section class="card">${heading('Findings', 'Highest risk first')}
${findings.length ? '<ul>' + findings.map(findingEntry).join('') + '</ul>' : '<p class="note">No findings from the enabled rules.</p>'}</section>
<div class="side"><section class="card">${heading('Recorded checks', plural(tally.passed, 'current pass', 'current passes'))}
${checks.length ? '<ul class="checks">' + checks.map(checkEntry).join('') + '</ul><p class="note">' + context + '</p>' : '<p class="note">No recorded checks are available for this comparison.</p>'}</section>
<section class="next card"><h2>Next steps</h2><ol>${actions.map(item => '<li>' + item + '</li>').join('')}</ol></section></div></div>
<section class="card">${heading('Changed files', plural(files.length, 'file'))}
${files.length ? '<table aria-label="Changed files"><thead><tr><th>Path</th><th>Change</th><th>Lines</th></tr></thead><tbody>' + files.map(fileRow).join('') + '</tbody></table>' : '<p class="note">No changed files.</p>'}</section>
<footer><p>Base · ${code(report.base)}</p><p>Fingerprint · ${code(report.fingerprint)}</p>
<p>Run <code>acr review</code> again after edits. This local report covers only the recorded checks and enabled rules.</p></footer>
</main></body></html>
`;
}

const styles = `
:root{color-scheme:light;--ink:#162f38;--muted:#51676e;--rule:#d9e1df;--sea:#086c61;--green:#167458;--red:#ae3731;--amber:#935400;--mono:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;background:#f4f6f4;color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1152px;padding:0 32px 30px;margin:auto}
h1,h2,h3,p,ol,ul,dl,dd{margin:0}h1,h2,h3{line-height:1.2;text-wrap:balance}
h1{font-size:clamp(1.9rem,3.4vw,2.65rem);letter-spacing:-.044em;font-weight:700}
h2{font-size:1.13rem;letter-spacing:-.025em}h3{font-size:1rem;letter-spacing:-.015em}
code{font:.85rem/1.55 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}
bdi{unicode-bidi:isolate}p,td,dd,h3,li,.entry{overflow-wrap:anywhere}
header,.row,.identity,.key,.counts{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header,.row,.counts{justify-content:space-between}
header{padding:25px 0 22px}.identity{font-size:1.08rem;letter-spacing:-.025em;font-weight:720}
.identity svg{display:block;width:33px;height:33px}.meta,footer{font-size:.82rem;color:var(--muted);letter-spacing:0;font-weight:500}
.tag{display:inline-flex;align-items:center;gap:7px;padding:4px 9px;border-radius:6px;background:#e9efee;color:#425a61;font-size:.76rem;font-weight:650;line-height:1.45}
.danger,.failed,.high{--accent:var(--red);--wash:#fbe8e5}.warn,.stale,.medium{--accent:var(--amber);--wash:#fff0d5}
.good,.passed{--accent:var(--green);--wash:#dff3e8}.neutral,.missing,.low{--accent:#516570;--wash:#e8eef1}
.tag[class]{color:var(--accent,#425a61);background:var(--wash,#e9efee)}
.tag i,.key i{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--accent,#809091)}
.card{background:white;border:1px solid var(--rule);border-radius:15px;overflow:hidden;min-width:0}
.hero{border-top:4px solid var(--accent);box-shadow:0 4px 16px #182d3310}
.lead{display:grid;grid-template-columns:minmax(0,1.36fr) minmax(310px,1fr);align-items:center;gap:32px;padding:30px 32px}
.headline h1{margin:12px 0 10px}.headline p{font-size:1rem;max-width:52ch;color:var(--muted)}
.gauge{padding:20px;background:#f4f7f6;border-radius:10px}
.gauge h2{font-size:.92rem;letter-spacing:0}.gauge strong{font-size:1.4rem;letter-spacing:-.04em}
.rail{display:flex;gap:3px;height:11px;overflow:hidden;border-radius:4px;margin:12px 0 16px}
.rail span{background:var(--accent);border-radius:2px}
.rail .stale{background:repeating-linear-gradient(120deg,#cf830b 0 6px,#e3a541 6px 10px)}
.rail .missing{background:#9eafb6}.rail:empty{background:#dae3e4}
.counts{gap:6px}.counts div{display:grid;gap:2px}.counts dd{font-size:1.15rem;font-weight:680}
.key{font-size:.78rem;gap:6px;color:#425960}.key i{width:7px;height:7px}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--rule);padding:19px 0}
.metrics div{padding:0 12%;min-width:0}.metrics div+div{border-left:1px solid var(--rule)}
.metrics dt{font-size:.85rem;color:var(--muted)}.metrics dd{font-size:1.4rem;letter-spacing:-.035em;font-weight:660;margin-top:2px}
.add{color:var(--green)}.del{color:var(--red)}
.content{display:grid;grid-template-columns:minmax(0,1.36fr) minmax(310px,1fr);gap:20px;margin:20px 0;align-items:start}
.side{display:grid;gap:20px;min-width:0}.heading{padding:19px 22px;border-bottom:1px solid var(--rule)}
ul{padding:0;list-style:none}li+li{border-top:1px solid var(--rule)}
.entry{padding:18px 22px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:12px;align-items:start}
.entry h3{margin:3px 0 5px}.entry code{font-size:.79rem;color:var(--sea)}.entry p{margin-top:6px;color:var(--muted);font-size:.9rem}
.checks li{padding:14px 22px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:12px}
.checks code{display:block;font-weight:620;font-size:.92rem}
.note{color:var(--muted);font-size:.89rem;padding:15px 22px}.checks+.note{background:#f8faf9;border-top:1px solid var(--rule)}
.next{padding:21px 22px;background:#103e40;color:white;border-color:#103e40}
.next h2{color:#b6f1dc}.next ol{padding:0 0 0 20px;margin-top:12px;font-size:.91rem}
.next li+li{padding-top:8px;border:0}.next li{padding-left:4px}.next li::marker{color:#a7dacf;font-weight:680}
table{width:100%;border-collapse:collapse;text-align:left;table-layout:fixed;font-size:.86rem}
th{font-size:.78rem;font-weight:620;background:#f7f9f8;color:var(--muted)}
th,td{padding:11px 22px}td{border-top:1px solid var(--rule)}
th:nth-child(2){width:21%}th:nth-child(3){width:26%}th:last-child,td:last-child{text-align:right}
td .tag{margin-left:7px;padding:2px 6px}td code{font-size:.82rem}.lines{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap;font-weight:600}
.lines .rail{width:70px;height:8px;gap:2px;margin:0}.lines .rail span{background:var(--green)}.lines .rail .minus{background:var(--red)}
@media(max-width:830px){
 main{padding:0 18px 16px}.lead,.content{grid-template-columns:minmax(0,1fr);gap:18px}.lead{padding:22px}
 .gauge{padding:16px}.metrics div{padding:0 10%}.metrics dd{font-size:1.26rem}.lines .rail{display:none}
}
@media(max-width:570px){
 body{font-size:14px}main{padding:0 12px 12px}header{padding:16px 0}.lead{padding:17px}
 h1{font-size:1.8rem}.headline p{font-size:.93rem}.gauge{padding:13px}.gauge h2{font-size:.85rem}
 .counts{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px}.counts div{display:flex;justify-content:space-between;align-items:center;gap:4px}
 .counts dd{font-size:.95rem}.key{font-size:.73rem}.metrics{grid-template-columns:1fr 1fr;row-gap:12px;padding:14px 0}
 .metrics div:nth-child(3){border-left:0}.metrics dd{font-size:1.19rem}.entry{grid-template-columns:minmax(0,1fr);justify-items:start;gap:7px}
 .entry,.checks li,.heading,.note,.next{padding:15px}.content,.side{gap:13px}.content{margin:13px 0}
 th,td{padding:9px 7px}th:nth-child(2){width:24%}th:nth-child(3){width:22%}td .tag{margin:3px 0 0 4px}
 td code{font-size:.75rem}.lines{gap:4px}
}
@media print{body{background:white}main{padding:0}.card{box-shadow:none}.next{color:var(--ink);background:white}.next h2,.next li::marker{color:var(--sea)}li,tr,.hero,.next{break-inside:avoid}.card{overflow:visible}.heading{break-after:avoid}}
`;
