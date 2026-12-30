// Keep the line mapping independent of the DOM. A split row may contain
// two different versions of a line, or an empty cell on either side.
export function displayRows(file, view, decisions = {}) {
  const out = [];
  const selected = view === 'result';
  let old = 0, next = 0;
  function unchanged(end) {
    if (view !== 'full' && !selected) return;
    while (old < end) {
      const line = { type: 'context', oldNo: old + 1, newNo: ++next, text: file.before[old++] };
      out.push({ left: line, right: line });
    }
  }
  if (!file.unavailable) {
    for (const [index, hunk] of file.hunks.entries()) {
      // The result is a base-to-selection comparison. Leaving a change
      // out of the patch means the original lines survive, even on delete.
      if (selected && decisions[hunk.id] !== 'accepted') continue;
      unchanged(hunk.oldStart - 1);
      if (!selected) out.push({ hunk, index });
      let removed = [], added = [];
      function align() {
        for (let n = 0; n < Math.max(removed.length, added.length); n++) {
          out.push({ left: removed[n], right: added[n] });
        }
        removed = [];
        added = [];
      }
      for (const original of hunk.rows) {
        const line = selected && original.newNo !== null ? { ...original, newNo: next + 1 } : original;
        if (view === 'unified') out.push({ line });
        else if (line.type === 'context') {
          align();
          out.push({ left: line, right: line });
        } else if (line.type === 'remove') removed.push(line);
        else added.push(line);
        if (line.oldNo !== null) old = line.oldNo;
        if (line.newNo !== null) next = line.newNo;
      }
      align();
    }
    unchanged(file.before.length);
  }
  return out;
}
