import { reviewState } from './dashboard-state.mjs';

const same = (a, b, match) => a.length === b.length && a.every((value, i) => match(value, b[i]));
const sameText = (a, b) => same(a, b, (left, right) => left === right);
const sameRow = (a, b) => a.type === b.type && a.text === b.text && a.oldNo === b.oldNo &&
  a.newNo === b.newNo && a.noNewline === b.noNewline && a.crlf === b.crlf;
const sameHunk = (a, b) => a.oldStart === b.oldStart && a.newStart === b.newStart &&
  a.oldCount === b.oldCount && a.newCount === b.newCount && same(a.rows, b.rows, sameRow);

function index(report) {
  const paths = new Map(), ids = new Set();
  for (const file of report.files) {
    if (paths.has(file.path)) throw Error('Ambiguous review path.');
    paths.set(file.path, file);
    for (const item of [file, ...file.hunks]) {
      if (!item.id || ids.has(item.id)) throw Error('Ambiguous review item.');
      ids.add(item.id);
    }
  }
  return paths;
}

function blocked(a, b) {
  if (!b) return 'Path left the review.';
  if ([a, b].some(f => f.unavailable || f.binary || !Array.isArray(f.before) || !Array.isArray(f.after)))
    return 'Text unavailable or withheld.';
  const regular = mode => mode === '100644' || mode === '100755';
  if (a.previousPath || b.previousPath || !['modified', 'added', 'deleted'].includes(a.kind) || a.kind !== b.kind ||
      a.oldMode !== b.oldMode || a.newMode !== b.newMode ||
      (a.kind === 'modified' && a.oldMode !== a.newMode) ||
      (a.kind === 'added' ? a.oldMode !== null : !regular(a.oldMode)) ||
      (a.kind === 'deleted' ? a.newMode !== null : !regular(a.newMode)))
    return 'Move, file type or mode change.';
  if (!sameText(a.before, b.before)) return 'Different original text.';
}

// Keep candidate lookup and ambiguity checks linear in the dashboard text.
// A unique line on each side pins the block even in a file with repeated edits.
// For a change at the boundary the matching start or end anchors that side.
function positions(lines) {
  const map = new Map();
  lines.forEach((line, i) => map.set(line, map.has(line) ? null : i + 1));
  return map;
}

function partialMatches(a, b) {
  const base = positions(a.before), previous = positions(a.after), current = positions(b.after);
  const unique = row => row.text.trim() && base.get(row.text) === row.oldNo &&
    previous.get(row.text) === row.newNo && current.get(row.text) === row.newNo;
  function byStart(file) {
    const result = new Map();
    for (const h of file.hunks) result.set(h.oldStart, result.has(h.oldStart) ? null : h);
    return result;
  }
  const source = byStart(a), target = byStart(b);
  return h => {
    const next = target.get(h.oldStart);
    if (!next || source.get(h.oldStart) !== h || !sameHunk(h, next)) return;
    if (!h.rows.every(row =>
      (row.type === 'add' || a.before[row.oldNo - 1] === row.text) &&
      (row.type === 'remove' || (a.after[row.newNo - 1] === row.text && b.after[row.newNo - 1] === row.text)))) return;
    const first = h.rows.findIndex(row => row.type !== 'context');
    const last = h.rows.findLastIndex(row => row.type !== 'context');
    if (first < 0) return;
    const left = h.rows.slice(0, first), right = h.rows.slice(last + 1);
    const start = h.oldStart === 1 && h.newStart === 1;
    const end = h.oldStart + h.oldCount === a.before.length + 1 &&
      h.newStart + h.newCount === a.after.length + 1 && a.after.length === b.after.length;
    if ((left.some(unique) || (!left.length && start)) && (right.some(unique) || (!right.length && end)) &&
        (left.length || right.length)) return next;
  };
}

// Both reports come from inspectDashboard or local timeline storage. Import the
// source draft against its own layout. Never parse its IDs as current targets.
export function carryReview(previousReport, previousDecisionsText, currentReport) {
  if (!previousReport.base || previousReport.base !== currentReport.base)
    throw Error('Select a review from the same base commit.');
  const previous = index(previousReport), current = index(currentReport);
  const from = reviewState(previousReport), to = reviewState(currentReport);
  from.importJSON(previousDecisionsText);
  const kept = [], reset = [];
  const summary = { files: 0, hunks: 0, notes: 0, reset: 0 };
  const touched = item => from.status(item.id) !== 'pending' || !!from.note(item.id);

  for (const [path, a] of previous) {
    if (!touched(a) && !a.hunks.some(touched)) continue;
    const b = current.get(path);
    const reason = blocked(a, b);
    if (reason) { reset.push({ path, reason }); continue; }
    const exact = sameText(a.after, b.after) && same(a.hunks, b.hunks, sameHunk);
    if (!exact && (a.kind !== 'modified' || !a.hunks.length || !b.hunks.length)) {
      reset.push({ path, reason: 'Whole-file change needs review.' });
      continue;
    }
    let notes = 0, hunks = 0, dropped = false, whole = false;
    function note(source, target) {
      const value = from.note(source.id);
      if (value) { to.setNote(target.id, value); notes++; }
    }
    if (exact) {
      note(a, b);
      if (!from.canSplit(a.id) && from.status(a.id) !== 'pending') {
        to.decide(b.id, from.status(a.id));
        whole = true;
        hunks = b.hunks.length;
      }
    } else if (from.note(a.id)) dropped = true;
    const match = exact ? (_, i) => b.hunks[i] : partialMatches(a, b);
    a.hunks.forEach((h, i) => {
      if (!touched(h)) return;
      const next = match(h, i);
      if (!next) { dropped = true; return; }
      note(h, next);
      if (!whole && from.status(h.id) !== 'pending') {
        to.decide(next.id, from.status(h.id));
        hunks++;
      }
    });
    if (whole || hunks || notes) {
      kept.push({ path, hunks, notes, exact });
      summary.hunks += hunks;
      summary.notes += notes;
    }
    if (dropped) reset.push({ path, reason: 'File note or changed, moved or ambiguous hunk needs review.' });
  }
  summary.files = kept.length;
  summary.reset = reset.length;
  return { text: to.exportJSON(), summary, kept, reset };
}
