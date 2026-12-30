// Embedded in the offline page. Project paths and imported diagnostics are
// text only. The command template uses generated IDs and fixed placeholders.
export function dashboardReplay({
  report, state, validateReplay, jumpToChange, refresh, showDialog, close, exportReview, save,
  upload, el, button, icon, notify,
}) {
  const labels = { 'protection-lost': 'Protection lost', 'no-loss-shown': 'No loss shown', inconclusive: 'Inconclusive' };
  const titles = { base: 'Base', selection: 'Accepted only', code: '+ Source edit', test: '+ Test edit', both: '+ Both edits' };
  const source = id => {
    const file = report.files.find(f => f.hunks.some(h => h.id === id));
    return [file, file.hunks.find(h => h.id === id)];
  };
  let evidence, previous, errorBox;
  let kind = 'json', codeId = '', testId = '';
  function load(data) {
    const decisions = state.decisions;
    const validated = validateReplay(report, decisions, data);
    evidence = validated;
    previous = decisions;
    kind = evidence.kind;
    codeId = evidence.code.id;
    testId = evidence.test.id;
  }
  if (report.replay) load(report.replay);
  function sync() {
    if (!evidence) return;
    const decisions = state.decisions;
    if (Object.keys(decisions).length !== Object.keys(previous).length ||
        Object.keys(previous).some(id => previous[id] !== decisions[id])) {
      evidence = previous = null;
      notify('Review decisions changed. Load a matching replay for the new selection.');
    }
  }
  function action() {
    const title = 'Bug Replay' + (evidence ? ' · ' + labels[evidence.verdict] : '');
    const b = button('Bug Replay', open, 'replayAction' + (evidence ? ' ' + evidence.verdict : ''), 'replay', title);
    b.setAttribute('aria-label', title);
    b.setAttribute('aria-haspopup', 'dialog');
    return b;
  }
  function jump(entry, label) {
    const [file, hunk] = source(entry.id);
    const path = entry.path + ' · ' + entry.side + ' line ' + entry.line;
    const b = button('', () => jumpToChange(file, hunk), 'replayJump', 'right', 'Review ' + label + ' in ' + path);
    b.append(el('span', '', el('strong', '', label), el('span', 'path', path)));
    return b;
  }

  // Keep inconsistent repeats visible instead of summarizing the first run.
  function trialCell(variant, mode) {
    const cell = el('td');
    const runs = evidence.trials.filter(r => r.variant === variant && r.mode === mode);
    if (!runs.length) return el('td', 'muted', 'No run');
    const grouped = new Map();
    for (const run of runs) {
      const key = run.stored + '/' + run.exitCode;
      if (!grouped.has(key)) grouped.set(key, { ...run, count: 0 });
      grouped.get(key).count++;
    }
    for (const { exitCode, stored, count } of grouped.values()) {
      const wrong = stored === 'observed-error';
      const value = wrong ? 'Observed error' : stored === 'expected' ? 'Expected value' : 'Unverified value';
      const pass = exitCode === 0;
      const result = wrong && pass ? 'Missed' : wrong && exitCode === 1 ? 'Caught' :
        pass ? 'Pass' : exitCode === 1 ? 'Fail' : exitCode == null ? 'Unresolved' : 'Exit ' + exitCode;
      const correct = (wrong && exitCode === 1) || (pass && stored === 'expected');
      const tone = wrong && pass ? 'failed' : correct ? 'passed' : 'unresolved';
      cell.append(el('div', 'replayRun', el('span', 'badge ' + tone, result + ' ×' + count), el('span', 'muted', value)));
    }
    return cell;
  }
  function results() {
    const { verdict, detail, code, test, trials } = evidence;
    const block = el('section', 'replayResult');
    const type = evidence.kind === 'sqlite' ? 'SQLite' : 'JSON';
    block.append(el('div', 'replayOutcome ' + verdict,
      el('div', 'row', icon(verdict === 'protection-lost' ? 'warn' : 'replay'),
        el('strong', '', labels[verdict]), el('span', 'spacer'), el('span', '', type + ' · ' + trials.length + ' runs')),
      el('p', '', report.demo && report.exampleSummary && verdict === 'protection-lost' ? report.exampleSummary : detail)));
    block.append(el('div', 'replayLinks', jump(code, 'Source edit'), jump(test, 'Test edit')));
    const heading = (label, scope) => {
      const th = el('th', '', label);
      th.scope = scope;
      return th;
    };
    const body = el('tbody');
    for (const [key, label] of Object.entries(titles)) {
      body.append(el('tr', '', heading(label, 'row'), trialCell(key, 'normal'), trialCell(key, 'replay')));
    }
    const table = el('table', 'replayTable', el('thead', '', el('tr', '',
      heading('Changes', 'col'), heading('Normal run', 'col'), heading('Replayed error', 'col'))), body);
    table.setAttribute('aria-label', 'Test results and recorded values by version');
    block.append(table, el('p', 'muted', 'Each + row adds the named edit to your accepted changes. A test that fails on the replayed error caught it. Counts show repeated runs.'),
      el('p', 'muted', 'This evidence is unsigned. It applies only to this case. Your decisions are unchanged.'));
    return block;
  }

  function setup() {
    const panel = el('details', 'instructions replaySetup', el('summary', '', evidence ? 'Set up another replay' : 'Set up a replay'));
    panel.open = !evidence;
    if (report.demo) {
      panel.append(el('p', '', 'Run a local example with synthetic data, then open the generated dashboard. Choose invoice, permissions, api or sqlite.'),
        el('pre', 'patch command', 'acr replay --demo invoice --dashboard ../invoice.html'));
      return panel;
    }
    const choices = { code: [], test: [] };
    for (const f of report.files) {
      if (!state.canSplit(f.id)) continue;
      for (const [index, h] of f.hunks.entries()) {
        const verdict = state.status(h.id);
        if (verdict === 'accepted') continue;
        const first = h.rows.find(r => r.type !== 'context');
        const where = first.newNo == null ? 'before line ' + first.oldNo : 'after line ' + first.newNo;
        const label = f.path + ' · Change ' + (index + 1) + ' · ' + where + ' · ' + verdict;
        choices[f.test ? 'test' : 'code'].push([h.id, label]);
      }
    }
    const selected = state.summary().acceptedChanges;
    const constraint = report.findings.some(f => f.severity === 'high') ? 'Resolve high-priority findings and regenerate the dashboard before replaying changes.' :
      !selected ? 'Accept the changes you want to test first. Leave one source edit and one test edit pending or rejected.' :
      !choices.code.length || !choices.test.length ? 'Keep one source edit and one test edit pending or rejected in modified files. Both need a visible diff and an unchanged file mode.' : '';
    if (constraint) {
      panel.append(el('p', 'replayNotice', constraint));
      return panel;
    }
    const pick = (label, options, initial, placeholder) => {
      const select = el('select');
      select.setAttribute('aria-label', label);
      for (const [id, text] of (placeholder ? [['', placeholder], ...options] : options)) {
        const option = el('option', '', text);
        option.value = id;
        select.append(option);
      }
      select.value = options.some(([id]) => id === initial) ? initial : '';
      panel.append(el('label', 'replayPick', el('span', '', label), select));
      return select;
    };
    panel.append(el('p', '', 'Choose two omitted changes to try alongside your accepted edits. Replay checks if the edited test catches the same error as the original.'));
    const code = pick('Source edit', choices.code, codeId, 'Choose a source change');
    const test = pick('Test edit', choices.test, testId, 'Choose a test change');
    const format = pick('Case type', [['json', 'JSON file'], ['sqlite', 'SQLite insert']], kind);
    const steps = el('div', 'replaySteps');
    panel.append(steps);
    function update() {
      codeId = code.value;
      testId = test.value;
      kind = format.value;
      steps.replaceChildren();
      if (!codeId || !testId) return;
      const db = kind === 'sqlite';
      const example = db ? {
        kind, schema: 'CREATE TABLE progress (player TEXT PRIMARY KEY, level TEXT NOT NULL);',
        table: 'progress', key: 'player', field: 'level', expectedKey: 'player-1', expectedValue: '12',
      } : { kind, expected: { status: 200, body: { items: ['A12'] } } };
      const prefix = '../acr-' + report.fingerprint.slice(0, 10);
      const base = report.base === 'empty' ? '' : ' --base ' + report.base;
      const args = db ? 'node check.test.mjs "{db}"' : 'node output.mjs "{record}" --check node check.test.mjs "{record}"';
      const command = 'acr replay --review ' + prefix + '-review.json --case ' + prefix + '-case.json' + base +
        ' --code ' + codeId + ' --test ' + testId + ' --out ../replay.json --trust-edits -- ' + args;
      const template = button('Case template', () => save('-case.json', JSON.stringify(example, null, 2) + '\n', 'application/json'), '', 'download');
      steps.append(el('h3', '', '1. Prepare your case'),
        el('p', '', 'Save both files one folder above the project. Edit the example case to match your expected result.'),
        el('div', 'row', button('Save review', exportReview, '', 'download'), template),
        el('h3', '', '2. Run in the project root'),
        el('p', '', db ? 'Replace check.test.mjs with a check that inserts one row into {db} and verifies the saved value.' :
          'Replace output.mjs with your JSON writer and check.test.mjs with a separate check. Both receive {record} as a file path.'),
        el('p', 'replayNotice', 'Only run trusted code. This runs the chosen pending or rejected edits with your permissions. The review does not store --allow restrictions. Repeat them before --trust-edits.'),
        el('pre', 'patch command', command),
        el('p', 'muted', 'Use a new output name for each run. The dashboard cannot execute commands.'),
        el('h3', '', '3. Load replay.json below'));
    }
    code.onchange = test.onchange = format.onchange = update;
    update();
    return panel;
  }
  function open() {
    const panel = el('div', 'replayPanel');
    if (evidence) panel.append(results());
    else panel.append(el('p', '', 'Would the revised test still catch the bug? Compare the same wrong result before and after a proposed test change.'));
    errorBox = el('p', 'replayNotice');
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;
    panel.append(setup(), el('div', 'row replayImport', button('Load replay', () => upload.click(), 'primary', 'upload'),
      el('span', 'muted', 'Use a replay JSON file for these exact accepted changes.')), errorBox);
    showDialog('Bug Replay', panel);
  }
  upload.onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Replay file exceeds 64 MiB.');
      const raw = await file.text();
      let data;
      try { data = JSON.parse(raw); } catch { throw new Error('Choose the JSON output from acr replay.'); }
      load(data);
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      return;
    }
    close();
    refresh();
    open();
  };
  return { action, open, sync };
}
