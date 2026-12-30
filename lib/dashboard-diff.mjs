// Text budgets cover both sides together. Check line counts before splitting
// newline-heavy input into arrays. Inspection still lists withheld files.
const maxLines = 100_000;
export function dashboardBudget() {
  return { bytes: 8 * 1024 * 1024, lines: maxLines };
}

export function tooManyLines(...versions) {
  let count = 0;
  for (const data of versions) {
    if (!data?.length) continue;
    for (let i = 0; i < data.length;) {
      if (++count > maxLines) return true;
      const br = data.indexOf(10, i);
      if (br < 0) break;
      i = br + 1;
    }
  }
  return false;
}

// Conservative local preview filtering, in addition to ordinary review rules.
// Apply to BOTH full versions, including unchanged lines outside all hunks.
const sensitiveName = /(?:^|\/)(?:\.aws|\.ssh|\.gnupg|\.secrets?|secrets?|credentials|\.envrc|\.git-credentials|\.docker\/config\.json|\.yarnrc(?:\.yml)?|id_(?:dsa|ecdsa)|[^/]*\.(?:keystore|jks|ppk)|tokens?(?=\/)|service[-_]?account(?:\.[^/]+)?)(?:$|\/)/iu;
const tokenFile = /(?:^|\/)tokens?(?:\.[^/]+)?$/iu;
const sourceFile = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|c|cpp|h|hpp|php|rb|swift|scala|dart|lua|vue|svelte)$/iu;
const assignment = /(?:^|[^\w])(?:[\w-]{1,64}[_-])?(?:password|passwd|passphrase|api[_-]?key|(?:client[_-]?)?secret(?:[_-]?key)?|(?:auth|access|refresh|private|id)?[_-]?token|private[_-]?key|authorization)["']?\s*[:=](?!=|>)\s*(?=["'`][^"'`\r\n]|[^\s,;{}'"`]{6,})/giu;
const recognizable = /(?:-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|npm_(?!(?:config|package)_)|sk-|xox[baprs]-)[\w-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{24,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]+|\b(?:Bearer|Basic)[ \t]+[\w.+/=-]{8,}|:\/\/[^\s/:@]+:[^\s/@]+@)/iu;

// A type declaration or a lookup is common in auth code. Only exempt bare
// expressions in source files, never quoted literals or configuration values.
const reference = /^(?:(?:string|number|boolean|unknown|undefined|String)\??|(?:process\.env|import\.meta\.env|os\.environ)(?:\.\w+|\[["']\w+["']\])|(?:os\.getenv|Deno\.env\.get|System\.getenv)\(["']\w+["']\)|[\w$]+\(\)|(?:req|request|this|config|options)(?:\??\.[\w$]+)+)\s*(?=$|[,;)}]|\/\/)/u;
function possibleCredential(line, source, credential) {
  if (credential.test(line) || recognizable.test(line)) return true;
  for (const match of line.matchAll(assignment)) {
    if (!source || !reference.test(line.slice(match.index + match[0].length))) return true;
  }
  return false;
}

function withoutBreak(line) {
  return line.endsWith('\r\n') ? line.slice(0, -2) : line.endsWith('\n') ? line.slice(0, -1) : line;
}

// Walk both versions once. Changes separated by at most six common lines
// share a hunk so their three-line contexts cannot overlap.
function buildHunks(id, a, b, { added, removed }) {
  const hunks = [], rows = [];
  let first = -1, last = -1, i = 0, j = 0, del = 0, add = 0;
  function finish() {
    const part = rows.slice(Math.max(0, first - 3), last + 4);
    const oldCount = part.reduce((n, row) => n + (row.type !== 'add'), 0);
    const newCount = part.reduce((n, row) => n + (row.type !== 'remove'), 0);
    hunks.push({
      id: id + 'h' + (hunks.length + 1),
      oldStart: part.find(row => row.oldNo !== null)?.oldNo ?? 0,
      newStart: part.find(row => row.newNo !== null)?.newNo ?? 0,
      oldCount, newCount, rows: part,
    });
  }
  while (i < a.length || j < b.length) {
    const type = removed[del] === i ? 'remove' : added[add] === j ? 'add' : 'context';
    const line = type === 'add' ? b[j] : a[i];
    if (type !== 'context') {
      if (last !== -1 && rows.length - last > 7) { finish(); first = -1; }
      if (first === -1) first = rows.length;
      last = rows.length;
    }
    if (type === 'remove') del++;
    if (type === 'add') add++;
    rows.push({
      type, oldNo: type === 'add' ? null : ++i, newNo: type === 'remove' ? null : ++j,
      text: withoutBreak(line), noNewline: !line.endsWith('\n'),
      ...(line.endsWith('\r\n') ? { crlf: true } : {}),
    });
  }
  if (last !== -1) finish();
  return hunks;
}

export function attachDashboardDiff(file, index, old, current, a, b, change, budget, unavailable, sensitive, credential) {
  const bytes = (old?.size ?? 0) + (current?.size ?? 0);
  const names = [file.path, file.previousPath].filter(Boolean);
  const source = names.every(name => sourceFile.test(name));
  const secret = line => possibleCredential(line, source, credential);
  if (sensitive || names.some(name => sensitiveName.test(name) || (!source && tokenFile.test(name)))) {
    unavailable = 'Sensitive file name. Contents withheld.';
  } else if (!unavailable) {
    if (!a || !b) unavailable = 'Binary or non-UTF-8 file.';
    else if (bytes > budget.bytes || a.length + b.length > budget.lines) {
      unavailable = 'Dashboard limit reached (8 MiB or 100,000 lines across both versions).';
    } else if (a.some(secret) || (a !== b && b.some(secret))) {
      unavailable = 'Possible credential in one of the versions. Contents withheld.';
    }
  }
  Object.assign(file, {
    id: 'f' + index, oldMode: old?.mode ?? null, newMode: current?.mode ?? null,
    unavailable, hunks: [], before: null, after: null,
  });
  if (unavailable) return;
  budget.bytes -= bytes;
  budget.lines -= a.length + b.length;
  file.before = a.map(withoutBreak);
  file.after = b.map(withoutBreak);
  if (change.added.length || change.removed.length) file.hunks = buildHunks(file.id, a, b, change);
}

// Embedded verbatim in the local dashboard. Keep this function self-contained
// and browser-safe. Never consult the repository or apply the patch here.
export function acceptedPatch(files, decisions) {
  const lines = [];
  const accepted = id => decisions?.[id] === 'accepted';
  const quote = name => {
    if (/^[A-Za-z0-9._/-]+$/.test(name)) return name;
    // Git's double-quoted path format uses octal escapes for UTF-8 bytes.
    let out = '"';
    for (const byte of new TextEncoder().encode(name)) {
      out += byte >= 32 && byte < 127 && byte !== 34 && byte !== 92
        ? String.fromCharCode(byte) : '\\' + byte.toString(8).padStart(3, '0');
    }
    return out + '"';
  };
  const validPath = s => typeof s === 'string' && !/^[A-Za-z]:|\0/.test(s) &&
    !s.split(/[\\/]/).some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part));
  const mode = s => s === '100644' || s === '100755';
  for (const file of files) {
    const all = file.hunks ?? [];
    const chosen = all.filter(h => accepted(h.id));
    if (all.length ? chosen.length === 0 : !accepted(file.id)) continue;
    const { path, previousPath, kind, oldMode, newMode } = file;
    const fail = reason => { throw new Error('Cannot export ' + path + '. ' + reason); };
    if (file.unavailable || file.binary) fail('Content unavailable. Review it separately.');
    if (!validPath(path) || (kind === 'renamed' && !validPath(previousPath))) fail('Unsupported file path.');
    if (!['added', 'deleted', 'modified', 'renamed'].includes(kind) ||
        (kind === 'added' ? oldMode != null : !mode(oldMode)) ||
        (kind === 'deleted' ? newMode != null : !mode(newMode))) fail('Unsupported file type or mode.');
    if ((kind !== 'modified' || oldMode !== newMode) && chosen.length !== all.length) {
      fail('Accept the entire file to include its creation, removal, rename or mode change.');
    }
    if (kind === 'renamed' && all.length) fail('Edited renames require separate review.');
    if (!all.length && ((kind === 'modified' && oldMode === newMode) || file.added || file.removed)) {
      fail('No exportable change was recorded.');
    }
    const left = quote('a/' + (kind === 'renamed' ? previousPath : path));
    const right = quote('b/' + path);
    lines.push('diff --git ' + left + ' ' + right);
    if (kind === 'added') lines.push('new file mode ' + newMode);
    else if (kind === 'deleted') lines.push('deleted file mode ' + oldMode);
    else if (oldMode !== newMode) lines.push('old mode ' + oldMode, 'new mode ' + newMode);
    if (kind === 'renamed') {
      lines.push('similarity index 100%', 'rename from ' + quote(previousPath), 'rename to ' + quote(path));
    }
    if (!chosen.length) continue;
    lines.push('--- ' + (kind === 'added' ? '/dev/null' : left), '+++ ' + (kind === 'deleted' ? '/dev/null' : right));
    let delta = 0;
    for (const h of chosen) {
      // Hunk coordinates refer to the entire working tree. Adjust the new
      // range using ONLY preceding accepted edits, including empty sides.
      const start = h.oldStart - Number(h.oldCount > 0) + delta + Number(h.newCount > 0);
      lines.push('@@ -' + h.oldStart + ',' + h.oldCount + ' +' + start + ',' + h.newCount + ' @@');
      let before = 0, after = 0;
      for (const row of h.rows) {
        if (!['add', 'remove', 'context'].includes(row.type) || typeof row.text !== 'string' || /[\n\0]/.test(row.text)) {
          fail('Invalid hunk content.');
        }
        before += Number(row.type !== 'add');
        after += Number(row.type !== 'remove');
        lines.push((row.type === 'context' ? ' ' : row.type === 'add' ? '+' : '-') + row.text + (row.crlf ? '\r' : ''));
        if (row.noNewline) lines.push('\\ No newline at end of file');
      }
      if (before !== h.oldCount || after !== h.newCount) fail('Incomplete hunk.');
      delta += after - before;
    }
  }
  return lines.length ? lines.join('\n') + '\n' : '';
}
