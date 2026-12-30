// Serialized into a self-contained document. Keep project text out of HTML,
// selectors and class names. No network, storage or disk access is required.
export function dashboardClient(report, reviewState, acceptedPatch, displayRows, verificationData, dashboardReplay, validateReplay,
  agentApi, dashboardAgents, studio = null) {
  const $ = id => document.getElementById(id);
  const state = reviewState(report);
  let desk;
  if (report.reviewJSON) state.importJSON(report.reviewJSON);
  const { files, findings, checks } = report;
  const mobile = matchMedia('(max-width: 760px)');
  let current = files[0], view = mobile.matches ? 'unified' : 'split', page = 0;
  let rows = [], dirty = false, timer, visible = files;
  let proof = null;
  const pageSize = 300;
  const icons = {
    agent: 'M3 4h14v11H8l-5 4zM7 8h6m-6 3h4M20 9h1v12l-4-3h-6',
    copy: 'M8 8h13v13H8zM4 16H3V3h13v1',
    replay: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M10 8l6 4-6 4z',
    check: 'M4 12l5 5L20 6', x: 'M6 6l12 12M6 18L18 6', plus: 'M5 12h14M12 5v14',
    file: 'M14 3H5v18h14V8zM14 3v6h5M9 13h6M9 17h4',
    add: 'M14 3H5v18h14V8zM14 3v6h5M9 15h6M12 12v6',
    del: 'M14 3H5v18h14V8zM14 3v6h5M9 15h6', move: 'M4 17v-4q0-5 5-5h10m-5-5 5 5-5 5',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    note: 'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2zM8 9h8m-8 4h5',
    undo: 'M4 11h10a6 6 0 0 1 6 6v2M9 6l-5 5 5 5',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    upload: 'M12 15V3M7 8l5-5 5 5M4 16v4h16v-4',
    warn: 'M12 3 2 20h20zM12 9v4m0 3v.1', test: 'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M7 12l3 3 6-6',
    split: 'M3 4h18v16H3zM12 4v16', unified: 'M3 4h18v16H3zM3 12h18',
    branch: 'M8 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M8 19a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M5.5 8v8M21 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18.5 8q0 7-11 8',
    right: 'M9 5l7 7-7 7', left: 'M15 5l-7 7 7 7', list: 'M4 6h16M4 12h16M4 18h16',
    help: 'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.2q-2 1-2 3M12 17v.1',
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', icons[name]);
    svg.append(path);
    return svg;
  }
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.filter(item => item != null));
    return node;
  }
  const span = (cls, ...items) => el('span', cls, ...items);
  const space = () => span('spacer');
  const row = (...children) => el('div', 'row', ...children);
  function button(label, fn, cls = '', symbol, hint = label) {
    const b = el('button', cls, symbol && icon(symbol), label && span('label', label));
    b.title = hint;
    if (!label || cls.includes('compact')) b.setAttribute('aria-label', hint);
    b.onclick = fn;
    return b;
  }
  function notify(message) {
    clearTimeout(timer);
    $('toast').textContent = message;
    $('toast').hidden = false;
    timer = setTimeout(() => { $('toast').hidden = true; }, 4000);
  }
  function showDialog(title, ...body) {
    $('dialogTitle').textContent = title;
    $('dialogBody').replaceChildren(...body.filter(Boolean));
    $('dialog').showModal();
    $('dialog').scrollTop = 0;
  }
  const close = () => $('dialog').close();
  const text = message => el('p', '', message);
  const lineStats = data => span('stats', span('green', '+' + data.added), span('red', '−' + data.removed));
  const status = value => span('badge ' + value, value);
  const issuesByPath = new Map();
  for (const item of findings) {
    if (!issuesByPath.has(item.path)) issuesByPath.set(item.path, []);
    issuesByPath.get(item.path).push(item);
  }
  const issues = file => [...(issuesByPath.get(file.path) ?? []), ...(file.previousPath ? issuesByPath.get(file.previousPath) ?? [] : [])];
  const hasNotes = file => !!state.note(file.id) || file.hunks.some(h => state.note(h.id));
  function matches(f) {
    const name = (f.path + ' ' + (f.previousPath ?? '')).toLowerCase();
    if (!name.includes($('search').value.trim().toLowerCase())) return false;
    switch ($('filter').value) {
      case 'all': return true;
      case 'ignored': return desk?.ignored(f.path);
      case 'remaining': return state.hasPending(f.id) && !desk?.ignored(f.path);
      case 'issues': return issues(f).length > 0;
      case 'hidden': return !!f.unavailable;
      case 'notes': return hasNotes(f);
      default: return state.status(f.id) === $('filter').value;
    }
  }
  function list() {
    visible = files.filter(matches);
    const buttons = visible.map(f => {
      const item = button('', () => select(f), 'entry', null, f.path + ' · ' + f.kind + ' · ' + state.status(f.id));
      const kind = { added: 'add', deleted: 'del', modified: 'file', renamed: 'move' }[f.kind];
      const folder = f.path.slice(0, f.path.lastIndexOf('/') + 1);
      const symbol = hasNotes(f) ? 'note' : kind;
      if (symbol === 'note') item.setAttribute('aria-label', item.title + ' · Has notes');
      item.append(span('kind ' + f.kind, icon(symbol)),
        span('pathname', el('b', '', f.path.slice(folder.length)), span('folder', folder || 'Project root')),
        issues(f).length ? span('flag', icon('warn')) : span(''),
        f.unavailable ? span('unavailable', 'Hidden') : lineStats(f),
        span('dot ' + state.status(f.id), { accepted: '✓', rejected: '×', mixed: '◐' }[state.status(f.id)] ?? ''));
      if (desk?.ignored(f.path)) { item.classList.add('deferred');item.querySelector('.folder').textContent='Ignored · '+(folder||'Project root'); }
      if (f === current) item.setAttribute('aria-current', 'true');
      return item;
    });
    $('files').replaceChildren(...buttons);
    if (!buttons.length) $('files').append(text(files.length ? 'No files match your filters.' : 'No changes.'));
    $('fileCount').textContent = visible.length === files.length ? files.length : visible.length + '/' + files.length;
  }
  function select(file, targetLine) {
    current = file;
    if (targetLine && view === 'result') view = mobile.matches ? 'unified' : 'split';
    page = 0;
    $('sidebar').classList.remove('open');
    refresh(true);
    $('files').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    if (targetLine) {
      const idx = rows.findIndex(r => (r.right || r.line)?.newNo === targetLine);
      if (idx >= 0) {
        page = Math.floor(idx / pageSize);
        renderRows(true);
        const line = $('line' + targetLine);
        line?.scrollIntoView({ block: 'center' });
        line?.classList.add('target');
      }
    }
  }
  function nextPending() {
    const idx = files.indexOf(current);
    const f = [...files.slice(idx + 1), ...files.slice(0, idx + 1)].find(file => state.hasPending(file.id) && !desk?.ignored(file.path));
    if (!f) return summaryDialog();
    $('filter').value = 'all';
    $('search').value = '';
    if (view === 'result') view = mobile.matches ? 'unified' : 'split';
    select(f);
    const i = rows.findIndex(r => r.hunk && state.status(r.hunk.id) === 'pending');
    if (i >= 0) {
      page = Math.floor(i / pageSize);
      renderRows(true);
      $(rows[i].hunk.id)?.scrollIntoView({ block: 'start' });
    }
  }
  function save(name, content, mime) {
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([content], { type: mime }));
    link.download = 'acr-' + report.fingerprint.slice(0, 10) + name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  function exportReview() {
    save('-review.json', state.exportJSON(), 'application/json');
    dirty = false;
    notify('Review download requested. Load the JSON here to resume.');
  }
  function patchDialog() {
    try {
      const patch = acceptedPatch(files, state.decisions);
      if (!patch) return notify('Accept a file or change first.');
      const preview = el('pre', 'patch', patch);
      showDialog('Export accepted patch',
        text('Only accepted edits are included. Rejected and pending edits stay out of the patch. Your files stay untouched.'),
        text('Base ' + report.base.slice(0, 12) + ' · ' + (proof ? 'Imported selection check ' + proof.status + '.' : 'Selection unverified. A passing check on the full working tree may differ.')),
        report.demo ? text('Demo patch for the sample files only.') : null,
        preview, button('Download patch', () => { save('.patch', patch, 'text/plain'); close(); }, 'primary', 'download'));
    } catch (error) { notify(error.message); }
  }
  function openNote(id, label) {
    const area = el('textarea');
    area.setAttribute('aria-label', 'Review note');
    area.maxLength = 4000;
    area.placeholder = 'Explain your decision or leave a question…';
    area.value = state.note(id);
    const saveNote = button('Save note', () => {
      if (state.setNote(id, area.value)) changed();
      close();
    }, 'primary', 'check');
    showDialog('Review note', text(label), area, row(button('Clear', () => { area.value = ''; area.focus(); }), space(), saveNote));
    area.focus();
  }
  function jumpToChange(file, part) {
    close();
    $('filter').value = 'all';
    $('search').value = '';
    view = mobile.matches ? 'unified' : 'split';
    select(file);
    const index = rows.findIndex(r => r.hunk === part);
    if (index < 0) return;
    page = Math.floor(index / pageSize);
    renderRows(true);
    const header = $(part.id);
    header.tabIndex = -1;
    header.focus({ preventScroll: true });
    header.scrollIntoView({ block: 'center' });
    header.classList.add('target');
  }
  function verifyDialog() {
    const intro = text('The checks above cover the full working tree. Run a separate command on the base with only accepted edits. This tab cannot run code.');
    if (report.demo) {
      showDialog('Verify selection', intro, text('This example uses fictional files. Run acr dashboard from the root of a trusted Git project to verify a real selection.'));
      return;
    }
    const guide = el('details', 'instructions', el('summary', '', 'How to check accepted changes'));
    guide.open = !proof;
    const id = report.fingerprint.slice(0, 10);
    const base = report.base === 'empty' ? '' : ' --base ' + report.base;
    const command = 'acr verify --review ../acr-' + id + '-review.json' + base + ' --out ../verified-' + id + '.json -- node --test';
    guide.append(text('1. Save the review JSON. Put it one folder above the repository, outside the reviewed tree.'),
      button('Save review', exportReview, '', 'download'),
      text('2. In the project root, replace node --test with your trusted check. Use a fresh output filename each time.'),
      el('pre', 'patch command', command),
      text('The command runs with your permissions in a temporary copy. Ignored files and installed dependencies are absent. Use only trusted code.'),
      text('Optional diagnosis runs rejected and pending code too. Only if you trust those edits, insert --diagnose before the standalone --. Repeat any --allow restrictions from this review.'),
      text('3. Load the output JSON below. Imported results describe a command exit status. They are not signed or independently authenticated.'));
    const body = [intro];
    if (proof) {
      body.push(row(status(proof.status), el('b', '', 'Imported selection check')), text(proof.detail));
      if (proof.suggestedIds.length) {
        body.push(el('h3', '', 'Changes to reconsider'), text('These additional edits passed together in the recorded trials. Your decisions have not changed.'));
        const suggested = new Set(proof.suggestedIds);
        for (const f of files) {
          for (const [i, part] of (f.hunks.length ? f.hunks : [f]).entries()) {
            if (!suggested.has(part.id)) continue;
            const title = f.path + (f.hunks.length ? ' · Change ' + (i + 1) : '');
            body.push(button(title, () => jumpToChange(f, part), 'jump', 'right'));
          }
        }
      }
      for (const [n, trial] of proof.trials.entries()) {
        const label = trial.kind + (trial.ids.length ? ' (+' + trial.ids.length + ')' : '');
        body.push(el('div', 'trial', row(span('trialName', (n + 1) + '. ' + label), space(), status(trial.status),
          span('muted', Math.round(trial.durationMs) + ' ms')), trial.reason ? text(trial.reason) : null));
      }
    }
    body.push(guide, button('Load verification', () => $('verification').click(), 'primary', 'upload'));
    showDialog('Verify selection', ...body);
  }
  function summaryDialog() {
    const s = state.summary();
    const items = files.map(f => {
      const link = button('', () => { close(); select(f); }, 'jump', null, f.path);
      link.append(span('path', f.path), space(), status(state.status(f.id)));
      const group = el('div', 'reviewItem', link);
      if (state.note(f.id)) group.append(el('p', 'note', state.note(f.id)));
      f.hunks.forEach((h, i) => {
        if (state.status(f.id) === 'mixed' || state.note(h.id)) {
          group.append(el('p', 'note', 'Change ' + (i + 1) + ' · ' + state.status(h.id) + '   ' + state.note(h.id)));
        }
      });
      return group;
    });
    showDialog('Review summary', text(s.accepted + ' accepted · ' + s.rejected + ' rejected · ' + s.mixed + ' mixed · ' + s.remaining + ' files need review'),
      text('Decisions are local to this tab. Save a JSON copy to resume later. It includes paths and your notes.'),
      row(button('Save review', exportReview, 'primary', 'download'), button('Load review', () => $('upload').click(), '', 'upload')),
      ...items, button('Reset review', () => { close(); if (state.reset()) changed(); }, 'negative'));
  }
  function showChecks() {
    const cards = checks.map(c => el('div', 'reviewItem', row(el('b', 'path', c.name), space(), status(c.status)),
      text(({ passed: 'Passed on this snapshot.', failed: 'The check failed.', stale: 'The snapshot changed. Run this check again.', missing: 'This required check has no recorded result.' })[c.status] +
        (Number.isFinite(c.durationMs) ? '  ' + c.durationMs + ' ms' : ''))));
    showDialog('Checks & findings', row(status(report.verdict), span('muted', 'Automated review of the entire snapshot')),
      el('h3', '', 'Checks'), ...(cards.length ? cards : [text('No checks recorded. Run acr check with a trusted command, then regenerate the dashboard.')]),
      el('h3', '', 'Findings'), ...findings.map(issue => {
        const f = files.find(file => [file.path, file.previousPath].includes(issue.path) && issue.path);
        const card = el('div', 'reviewItem', row(status(issue.severity), el('b', '', issue.title)), text(issue.detail));
        if (f) card.append(button(issue.path + (issue.line ? ' · L' + issue.line : ''), () => { close(); select(f, issue.line); }, 'jump', 'file'));
        return card;
      }), ...(findings.length ? [] : [text('No findings from the enabled rules.')]));
  }
  function help() {
    showDialog('About this review',
      text('Compare the selected base with the final working tree, including non-ignored untracked files. The index is not shown separately. Regenerate the file to see newer edits.'),
      text('Accept includes a change in the downloadable patch. Reject leaves it out. Neither action stages or discards files. File decisions replace all decisions within that file.'),
      text('Result compares the base to just the edits you accepted. The checks above still describe the entire working tree.'),
      text('Bug Replay compares two omitted changes. It shows whether a proposed test still catches the same wrong result after a fix.'),
      text('Press A for Agent review. Share a brief with an assistant and import its recommendations as notes. Use the With notes filter to find them.'),
      text('Save review downloads decisions and notes. Load review restores them for this snapshot. Keep the HTML and any patches private because they contain source code.'),
      text('Keyboard shortcuts     /  Search files      J / K  Next or previous file      N  Next pending      Ctrl or ⌘ + Z  Undo'),
      el('code', 'path', 'Snapshot ' + report.fingerprint), el('p', 'path', 'Base ' + report.base));
  }
  function controls(id, isFile, index) {
    const value = state.status(id);
    const title = isFile ? current.path : current.path + ' · Change ' + (index + 1);
    const actions = el('div', 'actions');
    actions.append(button(state.note(id) ? 'Edit note' : 'Note', () => openNote(id, title),
      (state.note(id) ? 'noted ' : 'ghost ') + (isFile ? 'compact' : 'iconOnly compact'), 'note', 'Note on ' + title));
    if (isFile || state.canSplit(id)) {
      const decide = next => {
        if (state.decide(id, next)) changed();
      };
      if (value !== 'pending') actions.append(button('', () => decide('pending'), 'ghost', 'undo', 'Mark pending'));
      for (const [choice, label, symbol, cls] of [['rejected', 'Reject', 'x', 'negative'], ['accepted', 'Accept', 'check', 'positive']]) {
        const b = button(label + (isFile ? ' file' : ''), () => decide(choice),
          cls + (isFile ? ' whole' : '') + (choice === value ? ' chosen' : ''), symbol);
        b.setAttribute('aria-pressed', choice === value);
        if (choice === 'accepted' && !state.canAccept(id)) {
          b.disabled = true;
          b.title = 'Content unavailable for export';
        }
        actions.append(b);
      }
    } else actions.append(span('muted', 'Decide at file level'));
    return actions;
  }
  function renderInspector() {
    const box = $('inspector');
    box.replaceChildren();
    if (!current) return;
    const f = current;
    const at = f.path.lastIndexOf('/') + 1;
    const name = el('h1', 'path', span('folderName', f.path.slice(0, at)), f.path.slice(at));
    const meta = row(status(f.kind), f.unavailable ? null : lineStats(f), status(state.status(f.id)));
    if(desk) desk.file(meta,f);
    if (f.previousPath) meta.append(span('path muted', 'From ' + f.previousPath));
    if (f.oldMode && f.newMode && f.oldMode !== f.newMode) meta.append(span('muted', f.oldMode + ' → ' + f.newMode));
    box.append(el('div', 'fileTop', el('div', 'titleBlock', name, meta), controls(f.id, true)));
    if (state.note(f.id)) box.append(el('p', 'note clipped', state.note(f.id)));
    const panel = el('div', 'toolbar');
    const tabs = el('div', 'tabs');
    for (const [key, label] of [['split', 'Split'], ['unified', 'Unified'], ['full', 'Full file'], ['result', 'Result']]) {
      const symbol = { full: 'file', result: 'check' }[key] ?? key;
      const b = button(label, () => { view = key; page = 0; refresh(true); }, view === key ? 'active' : '', symbol);
      b.disabled = !!f.unavailable;
      b.setAttribute('aria-pressed', view === key);
      tabs.append(b);
    }
    panel.append(tabs, space());
    const alerts = issues(f);
    if (view === 'result') {
      const included = state.status(f.id) === 'accepted';
      const path = !included && f.previousPath ? f.previousPath : f.path;
      const absent = (f.kind === 'deleted' && included) || (f.kind === 'added' && !included);
      const label = absent ? 'Absent from result' : 'Result · ' + path + ' · ' + (included ? f.newMode : f.oldMode);
      const result = span('resultLabel', label);
      result.title = label;
      panel.append(result);
    } else if (alerts.length) {
      const warning = alerts[0];
      const title = warning.title + (warning.line ? ' · L' + warning.line : '') + (alerts.length > 1 ? ' +' + (alerts.length - 1) : '');
      panel.append(button(title, showChecks, 'alert', 'warn', warning.detail));
    }
    box.append(panel);
  }
  // Highlight common tokens without interpreting code or building markup.
  function source(s) {
    const code = el('code');
    if (s.length > 1200) { code.textContent = s; return code; }
    const tokens = /(\/\/.*$|^\s*#.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\b(?:export|import|from|return|for|if|else|function|async|await|const|var|class|let|new|throw|def|in|try|catch|public|private|static|void)\b)|(\b(?:\d+|true|false|null|undefined)\b)|(\b[A-Za-z_$][\w$]*(?=\())/g;
    let i = 0;
    for (const m of s.matchAll(tokens)) {
      code.append(s.slice(i, m.index), span(m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'keyword' : m[4] ? 'literal' : 'call', m[0]));
      i = m.index + m[0].length;
    }
    code.append(s.slice(i));
    return code;
  }
  function cell(line, side) {
    if (!line) return el('div', 'cell blank');
    const { type, text, oldNo, newNo } = line;
    const block = el('div', 'cell ' + type);
    if (side !== 'right') block.append(span('num', oldNo));
    if (side !== 'left') block.append(span('num', newNo));
    block.append(span('op', type === 'add' ? '+' : type === 'remove' ? '−' : ''), source(text));
    if (line.noNewline) block.lastChild.append(span('ending', ' No final newline'));
    else if (line.crlf && type !== 'context') block.lastChild.append(span('ending', ' CRLF'));
    return block;
  }
  function hunkHeader(h, i, continued = false) {
    const label = 'Change ' + (i + 1) + ' of ' + current.hunks.length;
    const group = el('div', 'hunk', el('div', 'hunkTop', el('b', '', label + (continued ? ' · continued' : '')),
      span('range', '−' + h.oldStart + ',' + h.oldCount + '  +' + h.newStart + ',' + h.newCount),
      state.status(h.id) !== 'pending' ? status(state.status(h.id)) : null, space(), controls(h.id, false, i)));
    group.id = h.id;
    if (state.note(h.id)) group.append(el('div', 'note', state.note(h.id)));
    return group;
  }
  function renderRows(reset) {
    const canvas = $('canvas'), top = canvas.scrollTop;
    const fragment = document.createDocumentFragment();
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    const start = page * pageSize;
    if (!current) fragment.append(el('div', 'empty', icon('test'), el('h2', '', 'No working tree changes'), text('The selected base matches this snapshot.')));
    else if (current.unavailable) {
      fragment.append(el('div', 'empty', icon('file'), el('h2', '', 'Preview unavailable'), text(current.unavailable),
        text('Inspect the original locally. This file cannot be accepted or exported here.')));
    } else if (!rows.length && view === 'result') {
      fragment.append(el('div', 'empty', icon('file'), el('h2', '', 'No lines in this comparison'),
        text('Only accepted changes are included. The result above shows the file path and mode, or whether it is absent.')));
    } else if (!rows.length) {
      const message = current.kind === 'renamed' ? 'The file moved without text changes.' :
        current.kind === 'modified' ? 'Only the file mode changed.' : 'This file is empty.';
      const content = el('div', 'empty', icon('file'), el('h2', '', message));
      if (current.before.length) content.append(button('See full file', () => { view = 'full'; refresh(true); }));
      fragment.append(content);
    } else {
      const split = view !== 'unified';
      fragment.append(split ? el('div', 'columns', span('', 'Before', span('ref', report.base.slice(0, 8))),
        view === 'result' ? span('', 'Result', span('ref', 'Accepted only')) : span('', 'After', span('ref', 'Working tree'))) :
        el('div', 'columns single', span('', 'Before / After', span('ref', 'Unified changes'))));
      if (start && !rows[start].hunk) {
        for (let i = start - 1; i >= 0; i--) {
          const { hunk, index } = rows[i];
          if (hunk) {
            const row = rows[start].line ?? rows[start].left ?? rows[start].right;
            if ((row.oldNo && row.oldNo < hunk.oldStart + hunk.oldCount) ||
                (row.newNo && row.newNo < hunk.newStart + hunk.newCount)) fragment.append(hunkHeader(hunk, index, true));
            break;
          }
        }
      }
      const flagged = new Set(view === 'result' ? [] : issues(current).map(f => f.line).filter(Boolean));
      for (const { hunk, index, line, left, right } of rows.slice(start, start + pageSize)) {
        if (hunk) { fragment.append(hunkHeader(hunk, index)); continue; }
        const pair = line ? el('div', 'pair single', cell(line, 'both')) : el('div', 'pair', cell(left, 'left'), cell(right, 'right'));
        const no = (right || line)?.newNo;
        if (no) pair.id = 'line' + no;
        if (flagged.has(no)) pair.classList.add('flagged');
        fragment.append(pair);
      }
    }
    canvas.replaceChildren(fragment);
    canvas.scrollTop = reset ? 0 : top;
    const footer = $('footer');
    footer.replaceChildren();
    if (pages > 1) {
      const prev = button('', () => { page--; renderRows(true); }, '', 'left', 'Previous page');
      const next = button('', () => { page++; renderRows(true); }, '', 'right', 'Next page');
      prev.disabled = page === 0;
      next.disabled = page + 1 >= pages;
      footer.append(el('div', 'row pageNav', prev, span('muted', (page + 1) + ' / ' + pages), next));
    } else footer.append(span('muted tip', 'Decisions only affect the exported patch.'));
    const verify = button(proof ? 'Selection ' + proof.status : 'Verify selection', verifyDialog, proof ? 'badge ' + proof.status : 'verify',
      proof && proof.status !== 'passed' ? 'warn' : 'test');
    verify.classList.add('verifyAction');
    verify.setAttribute('aria-label', verify.title);
    verify.append(span('shortAction', proof ? proof.status : 'Verify'));
    footer.append(verify, replay.action());
    const undo = button('Undo', undoEdit, 'ghost compact', 'undo', 'Undo');
    undo.disabled = !state.canUndo;
    footer.append(space(), undo, button(state.summary().remaining ? 'Next pending' : 'Summary', nextPending, 'next', 'right'));
  }
  function refresh(reset = false) {
    replay.sync();
    if (proof) {
      const selection = state.decisions;
      if (proof.acceptedIds.length !== Object.keys(selection).filter(id => selection[id] === 'accepted').length ||
          proof.acceptedIds.some(id => selection[id] !== 'accepted')) {
        proof = null;
        notify('Accepted changes changed. Verify the new selection.');
      }
    }
    const s = state.summary();
    const completed = s.total - s.remaining;
    const progress = el('progress');
    progress.max = s.total || 1;
    progress.value = completed;
    progress.setAttribute('aria-label', 'Files reviewed');
    $('progress').replaceChildren(row(el('b', '', 'Review progress'), space(), span('muted', completed + ' / ' + s.total)), progress,
      row(span('green', s.accepted + ' accepted'), span('red', s.rejected + ' rejected'), span('muted', s.mixed + ' mixed')),
      button('Review summary' + (s.notes ? ' · ' + s.notes + (s.notes === 1 ? ' note' : ' notes') : ''), summaryDialog, 'overview', 'list'));
    const patch = button('Export patch', patchDialog, 'primary compact', 'download', 'Export patch');
    patch.disabled = !s.acceptedChanges;
    $('headerActions').replaceChildren(button('', help, 'ghost', 'help', 'Help and keyboard shortcuts'), agents.action(),
      button('Load review', () => $('upload').click(), 'ghost compact', 'upload', 'Load review'),
      button('Save review' + (dirty ? ' *' : ''), exportReview, 'save compact', 'download', 'Save review'), patch);
    const showFiles = () => { $('sidebar').classList.add('open'); $('search').focus(); };
    const summary = $('summary');
    summary.replaceChildren(button('Files', showFiles, 'mobile', 'list'), span('base', icon('branch'), report.base.slice(0, 8), ' → Working tree'),
      space(), button(findings.length + (findings.length === 1 ? ' finding' : ' findings'), showChecks, 'ghost' + (findings.length ? ' flag' : ''), 'warn'),
      button(checks.length ? checks.filter(c => c.status === 'passed').length + '/' + checks.length + (checks.length === 1 ? ' check' : ' checks') : 'No checks', showChecks, 'ghost', 'test'),
      button(report.verdict, showChecks, 'badge verdict ' + report.verdict));
    list();
    renderInspector();
    if (reset || view === 'result') rows = current ? displayRows(current, view, view === 'result' ? state.decisions : {}) : [];
    page = Math.max(0, Math.min(page, Math.ceil(rows.length / pageSize) - 1));
    renderRows(reset);
    desk?.sync();
  }
  function changed() { dirty = true; refresh(); }
  function undoEdit() {
    if (state.undo()) {
      changed();
      notify('Last review action undone.');
    }
  }
  $('upload').onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Review file exceeds 64 MiB.');
      state.importJSON(await file.text());
      close();
      dirty = false;
      refresh();
      notify('Review restored for this snapshot.');
    } catch (error) { close(); notify(error.message); }
  };
  $('closeDialog').onclick = close;
  $('verification').onchange = async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Verification exceeds 64 MiB.');
      const raw = await file.text();
      proof = verificationData(report, state.decisions, raw);
      close();
      refresh();
      verifyDialog();
    } catch (error) { close(); notify(error.message); }
  };
  $('closeList').onclick = () => $('sidebar').classList.remove('open');
  $('search').oninput = list;
  $('filter').onchange = list;
  $('searchIcon').append(icon('search'));
  $('totals').replaceChildren(lineStats(report.totals));
  document.addEventListener('keydown', event => {
    if ($('dialog').open || desk?.away()) return;
    if (event.key === 'Escape') $('closeList').click();
    if (event.target.matches('input, select, textarea') || event.altKey || event.shiftKey) return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key === 'z') { event.preventDefault(); undoEdit(); }
      return;
    }
    if (event.key === '/') {
      event.preventDefault();
      if (mobile.matches) $('sidebar').classList.add('open');
      $('search').focus();
    }
    if (event.key === 'n') nextPending();
    if (event.key === 'a') { event.preventDefault(); agents.open(); }
    if (visible.length && ['j', 'k'].includes(event.key)) {
      const i = visible.indexOf(current);
      select(visible[i < 0 ? 0 : (i + (event.key === 'j' ? 1 : -1) + visible.length) % visible.length]);
    }
  });
  window.addEventListener('beforeunload', event => {
    if (dirty) { event.preventDefault(); event.returnValue = ''; }
  });
  const replay = dashboardReplay({
    report, state, validateReplay, jumpToChange, refresh, showDialog, close, exportReview, save,
    upload: $('replayUpload'), el, button, icon, notify,
  });
  const agents = dashboardAgents({
    ...agentApi(reviewState), report, state, showDialog, summaryDialog, currentFile: () => current,
    changed: () => { changed(); $('agentReview').focus(); }, close, save, notify, el, button,
  });
  if(studio) desk=studio.install({report,state,el,span,row,notify,save,showDialog,close,select,refresh,
    changed,saved:()=>{dirty=false;const label=$('headerActions').querySelector('.save .label');if(label)label.textContent='Save review';},agents});
  refresh(true);
  if (report.replay) replay.open();
}
