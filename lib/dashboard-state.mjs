// Embedded in the offline page with toString(). Keep all dependencies local.
export function reviewState(report) {
  const { files, fingerprint, base } = report;
  const format = 'acr-decisions/v1';
  const targets = new Map(), history = [];
  // The patch exporter reads hunk IDs when there are hunks, else the file ID.
  // Store only these leaf decisions. Derive the file verdict from them.
  for (const file of files) {
    targets.set(file.id, { file, changes: file.hunks.length ? file.hunks : [file] });
    for (const h of file.hunks) targets.set(h.id, { file, changes: [h] });
  }
  let decisions = new Map(), notes = new Map();
  function target(id) {
    if (!targets.has(id)) throw new Error('Unknown review item.');
    return targets.get(id);
  }
  function canAccept(id) {
    const { file } = target(id);
    return !file.unavailable && !file.binary;
  }
  function canSplit(id) {
    const { file } = target(id);
    return canAccept(id) && file.kind === 'modified' && file.oldMode === file.newMode && file.hunks.length > 0;
  }
  function status(id, source = decisions) {
    const { changes } = target(id);
    const first = source.get(changes[0].id);
    return changes.every(change => source.get(change.id) === first) ? first ?? 'pending' : 'mixed';
  }
  function hasPending(id) {
    return target(id).changes.some(change => !decisions.has(change.id));
  }
  function validateDecision(id, value) {
    if (!['accepted', 'rejected', 'pending'].includes(value)) throw new Error('Invalid review decision.');
    if (value === 'accepted' && !canAccept(id)) throw new Error('Cannot accept unavailable content.');
  }
  function validateNote(text) {
    if (typeof text !== 'string' || text.length > 4000) throw new Error('Notes must be text up to 4,000 characters.');
  }

  // Remember just the affected entries for individual edits. Replacing both
  // maps on import or reset keeps a whole review undoable in one step.
  function remember(restore) {
    if (history.length === 100) history.shift();
    history.push(restore);
    return true;
  }
  function assign(map, id, value) {
    if (value) map.set(id, value);
    else map.delete(id);
  }
  function edit(map, items, value) {
    const prior = [];
    for (const { id } of items) {
      if (map.get(id) === value) continue;
      prior.push([id, map.get(id)]);
      assign(map, id, value);
    }
    return prior.length > 0 && remember(() => {
      for (const [id, old] of prior) assign(map, id, old);
    });
  }
  function replace(next, nextNotes) {
    const same = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
    if (same(decisions, next) && same(notes, nextNotes)) return false;
    const previous = decisions, previousNotes = notes;
    decisions = next;
    notes = nextNotes;
    return remember(() => { decisions = previous; notes = previousNotes; });
  }
  function decide(id, value) {
    const { file, changes } = target(id);
    validateDecision(id, value);
    if (id !== file.id && !canSplit(id)) throw new Error('Review this change as a whole file.');
    return edit(decisions, changes, value === 'pending' ? undefined : value);
  }
  function setNote(id, text) {
    target(id);
    validateNote(text);
    return edit(notes, [{ id }], text || undefined);
  }
  function summary() {
    const result = { total: files.length, accepted: 0, rejected: 0, pending: 0, mixed: 0,
      remaining: 0, acceptedChanges: 0, notes: notes.size };
    for (const file of files) {
      result[status(file.id)]++;
      if (hasPending(file.id)) result.remaining++;
    }
    for (const value of decisions.values()) if (value === 'accepted') result.acceptedChanges++;
    return result;
  }

  const fileMeta = f => ({ id: f.id, path: f.path, previousPath: f.previousPath ?? null, kind: f.kind,
    oldMode: f.oldMode, newMode: f.newMode });
  const hunkMeta = h => ({ id: h.id, oldStart: h.oldStart, oldCount: h.oldCount, newStart: h.newStart, newCount: h.newCount });
  const note = id => notes.get(id) ?? '';
  function exportJSON() {
    const record = meta => ({ ...meta, status: status(meta.id), note: note(meta.id) });
    return JSON.stringify({ format, base, fingerprint, files: files.map(file => ({
      ...record(fileMeta(file)), hunks: file.hunks.map(h => record(hunkMeta(h))),
    })) }, null, 2) + '\n';
  }
  function importJSON(text) {
    const invalid = () => new Error('Invalid review file. Import the decision JSON from this dashboard.');
    if (typeof text !== 'string') throw invalid();
    let data;
    try { data = JSON.parse(text); } catch { throw invalid(); }
    if (data?.format !== format || Object.keys(data).length !== 4) throw invalid();
    if (data.fingerprint !== fingerprint || data.base !== base) throw new Error('These decisions belong to a different snapshot.');
    if (!Array.isArray(data.files) || data.files.length !== files.length) throw invalid();

    // Check the complete file and hunk layout too. A different diff grouping
    // can assign the same hunk ID to a different range of the same snapshot.
    const next = new Map(), nextNotes = new Map();
    function read(saved, meta, isFile) {
      if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
          Object.keys(saved).length !== Object.keys(meta).length + (isFile ? 3 : 2) ||
          Object.keys(meta).some(key => saved[key] !== meta[key])) throw invalid();
      validateNote(saved.note);
      if (saved.note) nextNotes.set(meta.id, saved.note);
      if (isFile && target(meta.id).file.hunks.length) return;
      validateDecision(meta.id, saved.status);
      if (saved.status !== 'pending') next.set(meta.id, saved.status);
    }
    files.forEach((file, i) => {
      const saved = data.files[i];
      read(saved, fileMeta(file), true);
      if (!Array.isArray(saved.hunks) || saved.hunks.length !== file.hunks.length) throw invalid();
      file.hunks.forEach((h, j) => read(saved.hunks[j], hunkMeta(h), false));
      const derived = status(file.id, next);
      if (saved.status !== derived || (derived === 'mixed' && !canSplit(file.id))) throw invalid();
    });
    return replace(next, nextNotes);
  }
  return {
    decide, setNote, note, status: id => status(id), canAccept, canSplit, hasPending, summary, exportJSON, importJSON,
    get decisions() { return Object.fromEntries(decisions); },
    get canUndo() { return history.length > 0; },
    undo() { const restore = history.pop(); if (!restore) return false; restore(); return true; },
    reset() { return replace(new Map(), new Map()); },
  };
}
