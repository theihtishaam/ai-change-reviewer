// Reports are derived only from the completed trials. Never open the fixture here.
const scenarios = {
  control: 'Normal save', drop: 'Dropped write', 'wrong-key': 'Wrong key', 'wrong-value': 'Wrong value',
};
const titles = {
  demonstrated: 'A successful response can hide a faulty save',
  missed: 'The test passed with a faulty save',
  rejected: 'The command failed on the faulty saves',
  inconclusive: 'The trials did not establish a reliable result',
};
const meanings = {
  missed: 'Missed means the command exited 0 twice and an independent read verified the fault both times.',
  rejected: 'Rejected means the command failed in both trials. Inspect the failure to confirm its cause.',
  inconclusive: 'Inconclusive means the evidence was incomplete or inconsistent. Resolve the issue and rerun.',
};
const checks = {
  drop: 'Dropped write — Count the rows. The initially empty table must contain one row after the save.',
  'wrong-key': 'Wrong key — Match the requested key. A row count alone can pass.',
  'wrong-value': 'Wrong value — Check the stored value for that key against the original input.',
};
const columns = ['Scenario', 'Exit', 'Rows', 'Key', 'Exact', 'Result'];
const legend = 'Read each pair as trial 1, then trial 2. Compare the exit codes with the number of rows, matching keys and exact key–value matches.';
const guidance = 'Open a fresh connection to the disposable database after the save. Bind :expected_key and :expected_value as text from the original request. Assert that all three counts equal 1.';
const scope = 'These results describe test behavior under simulated faults. They do not establish a production defect.';
const label = value => Object.hasOwn(titles, value) || value === 'passed'
  ? value[0].toUpperCase() + value.slice(1) : 'Unknown';
const plain = value => String(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
  c => '\\u{' + c.codePointAt(0).toString(16).toUpperCase() + '}');
const escape = value => plain(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const md = value => plain(value).replace(/[&<>\\\x60[\]!*_|~#@:=]/gu, c => '&#' + c.codePointAt(0) + ';')
  .replace(/\bwww\./giu, prefix => prefix.slice(0, -1) + '&#46;');

function query({ table, key, field }) {
  // Keep the example safe to copy, even when rendering an invalid external snapshot.
  const name = (s, fallback) => '"' + (typeof s === 'string' && /^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/u.test(s) ? s : fallback) + '"';
  const match = name(key, 'key_column') + ' COLLATE BINARY = :expected_key';
  return [
    'SELECT COUNT(*) AS total_rows,',
    '       COUNT(*) FILTER (WHERE ' + match + ') AS key_matches,',
    '       COUNT(*) FILTER (WHERE ' + match,
    '                         AND ' + name(field, 'value_column') + ' COLLATE BINARY = :expected_value) AS exact_matches',
    'FROM ' + name(table, 'your_table') + ';',
  ].join('\n');
}

function compare({ newlyMissed = [], newlyRejected = [], uncertain = [] }) {
  const faults = { drop: 'a dropped write', 'wrong-key': 'a wrong key', 'wrong-value': 'a wrong value' };
  const changes = [];
  for (const [key, event] of Object.entries(faults)) {
    if (newlyMissed.includes(key)) changes.push('Now passes despite ' + event + '. The original command failed.');
    if (newlyRejected.includes(key)) changes.push('Now returns a failure for ' + event + '. The original command passed.');
    if (uncertain.includes(key)) changes.push('The comparison is inconclusive for ' + event + '.');
  }
  if (!changes.length) changes.push('Both commands had the same outcome for each verified fault.');
  changes.push('The comparison shows changes in exit status. It cannot identify the cause of a failure.');
  return changes;
}

function summarize(report) {
  const cases = report.runs.flatMap(run => run.cases);
  const changes = report.comparison ? compare(report.comparison) : [];
  const actionable = report.comparison ? report.runs.at(-1).cases : cases;
  const missed = Object.keys(checks).filter(key => actionable.some(c => c.fault === key && c.status === 'missed'));
  const notes = Object.keys(meanings).filter(key => cases.some(c => c.status === key)).map(key => meanings[key]);
  const runs = report.runs.map(run => {
    const issues = [];
    const rows = run.cases.map(({ fault, status, trials }) => {
      const name = Object.hasOwn(scenarios, fault) ? scenarios[fault] : 'Unknown scenario';
      trials.forEach((trial, i) => {
        if (trial.reason || !trial.verified) issues.push(name + ' · trial ' + (i + 1) + ' — ' +
          (trial.reason || 'The independent read did not verify the expected state.'));
      });
      const pair = key => trials.map(t => Number.isSafeInteger(t[key]) ? t[key] : '–').join(', ') || '–';
      return [name, pair('exitCode'), pair('rows'), pair('keyMatches'), pair('exactMatches'), status];
    });
    return { label: run.label, verdict: run.verdict, rows, issues };
  });
  const title = Object.hasOwn(titles, report.verdict) ? titles[report.verdict] : titles.inconclusive;
  const changed = report.comparison?.newlyMissed;
  const headline = report.verdict === 'missed' && changed?.length === 1 && !report.comparison.newlyRejected.length
    ? { 'wrong-value': 'The edited test accepted the wrong saved value',
        'wrong-key': 'The edited test accepted a save under the wrong key',
        drop: 'The edited test passed when the saved row disappeared' }[changed[0]]
    : null;
  if (headline) {
    changes[0] = 'Both tests passed on normal saves. With this fault, the original failed twice and the edited test passed twice.';
  }
  return { title: report.comparison ? headline || 'How the proposed test compares' : title,
    verdict: report.verdict, demo: report.demo, notes, runs, changes,
    steps: missed.map(key => checks[key]), sql: missed.length ? query(report.target) : null };
}

function textReport(summary, markdown) {
  const { title, demo, verdict, notes, runs, steps, sql, changes } = summary;
  const encode = markdown ? md : plain;
  const heading = markdown ? '## ' : '';
  const brand = 'AI Change Reviewer  /  Save challenge' + (demo ? '  /  Synthetic example' : '');
  const lines = [(markdown ? '# ' : '') + brand, '', heading + label(verdict) + ' · ' + title, ''];
  if (changes.length) lines.push(...changes.map(change => '- ' + change), '');
  lines.push(legend);
  function row(cells) {
    if (markdown) return '| ' + cells.join(' | ') + ' |';
    return cells.map((cell, i) => i === 5 ? cell : cell.padEnd(i === 0 ? 15 : 7)).join('  ');
  }
  for (const run of runs) {
    lines.push('', heading + encode(run.label) + ' · ' + label(run.verdict), '', row(columns));
    if (markdown) lines.push('| --- | ---: | ---: | ---: | ---: | --- |');
    for (const cells of run.rows) lines.push(row([...cells.slice(0, 5), label(cells[5])]));
    if (run.issues.length) lines.push('', ...run.issues.map(issue => '- ' + encode(issue)));
  }
  lines.push('', ...notes.map(note => '- ' + note));
  if (sql) {
    lines.push('', heading + 'What to check after saving', '', ...steps.map(step => '- ' + step), '',
      guidance, '', markdown ? '```sql\n' + sql + '\n```' : sql);
  }
  return [...lines, '', scope, ''].join('\n');
}

function badge(status) {
  const tone = status === 'missed' ? 'danger' : status === 'inconclusive' ? 'warn' : status === 'passed' ? 'good' : 'neutral';
  return `<span class="tag ${tone}">${escape(label(status))}</span>`;
}

function runCard(run, i) {
  const rows = run.rows.map(([name, ...cells]) => {
    const status = cells.pop();
    const values = cells.map((value, j) =>
      `<td><span aria-hidden="true">${columns[j + 1]}</span>${escape(value)}</td>`).join('');
    return `<tr${status === 'missed' ? ' class="miss"' : ''}><th scope="row">${escape(name)}</th>${values}<td>${badge(status)}</td></tr>`;
  }).join('');
  return `<section><div class="row"><h2 id="test-${i}"><bdi>${escape(run.label)}</bdi></h2>${badge(run.verdict)}</div>
<table aria-labelledby="test-${i}"><thead><tr>${columns.map(c => '<th scope="col">' + c + '</th>').join('')}</tr></thead>
<tbody>${rows}</tbody></table>
${run.issues.length ? '<ul>' + run.issues.map(note => '<li>' + escape(note) + '</li>').join('') + '</ul>' : ''}</section>`;
}

function htmlReport({ title, verdict, demo, notes, runs, steps, sql, changes }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(label(verdict))} · Save challenge · AI Change Reviewer</title>
<style>${styles}</style></head><body><main>
<header><div class="brand">
<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="10" fill="#0b6158"/>
<path d="M9 10v6a6 6 0 0 0 6 6h3m-9-6a6 6 0 0 0 6-6V8" stroke="#b5f1df" stroke-width="2.4" fill="none" stroke-linecap="round"/>
<path d="m15 21 5 5 9-12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
AI Change Reviewer</div><span>Save challenge${demo ? ' · Synthetic example' : ''}</span></header>
<section class="hero ${verdict === 'missed' ? 'regression' : ''}">${badge(verdict)}<h1>${escape(title)}</h1>
${changes.length ? '<ul>' + changes.map(change => '<li>' + change + '</li>').join('') + '</ul>' : ''}
<p>${legend}</p></section>
${runs.map(runCard).join('\n')}
<section class="notes"><h2>Reading the results</h2>${notes.map(note => '<p>' + note + '</p>').join('')}</section>
${sql ? `<section class="next"><h2>What to check after saving</h2>
<ul>${steps.map(step => '<li>' + step + '</li>').join('')}</ul><p>${guidance}</p>
<pre><code>${sql.split('\n').map(escape).join('\n')}</code></pre></section>` : ''}
<footer>${scope}</footer>
</main></body></html>
`;
}

const styles = `
:root{color-scheme:light;--ink:#162f38;--muted:#51676e;--rule:#d9e1df;--sea:#086c61}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:#f4f6f4;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
main{max-width:990px;padding:0 28px 24px;margin:auto}
header,.brand,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
header{padding:22px 0}.brand{color:var(--ink);font-size:1.08rem;font-weight:700;letter-spacing:-.025em}
svg{width:33px;height:33px}header,footer{font-size:.86rem;color:var(--muted);font-weight:500}
section{margin-bottom:16px;border-radius:15px;background:white;border:1px solid var(--rule);overflow:hidden}
.hero,.notes,.next{padding:21px 24px}.hero{border-top:4px solid var(--sea);box-shadow:0 4px 16px #182d3310}
.hero.regression{border-color:var(--rule);border-top-color:#bc4631}.miss{background:#fff6f1}.miss th{color:#9a2b1b}
h1,h2,p,ul,pre{margin:0}h1,h2{line-height:1.2;text-wrap:balance}
h1{font-size:clamp(1.8rem,3.8vw,2.45rem);letter-spacing:-.04em;margin:10px 0}
h2{font-size:1.12rem;letter-spacing:-.025em}.row{padding:15px 24px}p,ul{color:var(--muted);margin-top:8px}
.hero ul{padding-left:18px;margin:14px 0;color:var(--ink);font-weight:600}.hero li:last-child{font-weight:400}
.tag{display:inline-flex;align-items:center;gap:7px;font-size:.77rem;font-weight:650;border-radius:6px;padding:4px 9px}
.tag:before{content:"";background:currentColor;width:7px;height:7px;border-radius:50%}
.danger{background:#fbe8e5;color:#ae3731}.warn{background:#fff0d5;color:#935400}
.good{background:#dff3e8;color:#167458}.neutral{background:#e8eef1;color:#425a61}
table{width:100%;border-collapse:collapse;text-align:left;font-size:.91rem;table-layout:fixed}
th,td{padding:9px 12px;border-top:1px solid var(--rule)}th{font-weight:620}td span[aria-hidden]{display:none}
thead th{color:var(--muted);font-size:.8rem;background:#f7f9f8}
th:first-child{width:24%;padding-left:24px}th:last-child,td:last-child{width:155px;text-align:right;padding-right:24px}
table+ul{padding:14px 24px 14px 40px;margin:0;border-top:1px solid var(--rule);font-size:.9rem}
.next{background:#103e40;border-color:#103e40;color:white}.next h2{color:#b6f1dc}
.next p,.next ul{color:inherit}.next ul{padding-left:18px;margin-bottom:16px}li+li{margin-top:6px}
pre{white-space:pre-wrap;background:#092f31;color:#d8fff1;border-radius:8px;padding:16px;margin-top:16px}
code{font:.84rem/1.5 ui-monospace,"Cascadia Mono",Consolas,monospace}
@media(max-width:640px){
 main{padding:0 12px 20px}body{font-size:14px}header{padding:15px 0}
 .hero,.row,.notes,.next{padding:15px}section{margin-bottom:12px}
 table,tbody{display:block}thead{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
 tbody tr{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:12px 15px;align-items:center;border-top:1px solid var(--rule)}
 tbody th:first-child,td:last-child{grid-column:span 2;width:auto;padding:0}td:last-child{grid-area:1 / 3 / 2 / 5}
 th,td{padding:0;border:0}td span[aria-hidden]{display:block;color:var(--muted);font-size:.76rem}
 pre{padding:10px}code{font-size:.77rem}
}
@media print{body{background:white}main{padding:0}section,tr{break-inside:avoid}.next,pre,.next h2{background:white;color:var(--ink)}}
`;

export function renderChallenge(report, format = 'text') {
  switch (format) {
    case 'text': return textReport(summarize(report), false);
    case 'markdown': return textReport(summarize(report), true);
    case 'html': return htmlReport(summarize(report));
    case 'json': return JSON.stringify(report, null, 2) + '\n';
    default: throw new Error('Use --format text, markdown, html or json.');
  }
}
