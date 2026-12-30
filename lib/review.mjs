import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, readSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { attachDashboardDiff, dashboardBudget, tooManyLines } from './dashboard-diff.mjs';

const TEXT_LIMIT = 4 * 1024 * 1024;
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const executable = process.platform === 'win32' ? 'git.exe' : 'git';

// Ask Git for names and committed objects only. A worktree diff can run a repository's
// clean filters, textconv, external diff or fsmonitor. Never pass paths to a shell.
function repository(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  Object.assign(env, { GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' });
  return (args, optional = false, input) => {
    const result = spawnSync(executable, ['--no-pager', '--no-replace-objects',
      '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false', ...args],
    { cwd: root, windowsHide: true, env, input, maxBuffer: 64 * 1024 * 1024 });
    if (optional && result.status === 1) return null;
    if (result.status !== 0 || result.error) throw new Error('Cannot inspect this Git checkout. Check repository access and local objects.');
    return result.stdout;
  };
}

function resolveBase(git, base) {
  if (typeof base !== 'string' || base.length > 512 || !/^[A-Za-z0-9_][A-Za-z0-9_./+-]*(?:[~^]\d*)*$/u.test(base) ||
      base.includes('..')) throw new Error('Use one local commit, branch, tag or HEAD revision as the base.');
  const commit = git(['rev-parse', '--verify', '--quiet', '--end-of-options', base + '^{commit}'], true);
  if (commit) return commit.toString('ascii').trim();
  if (base === 'HEAD') {
    const ref = git(['symbolic-ref', '--quiet', 'HEAD'], true)?.toString('utf8').trim();
    if (ref?.startsWith('refs/heads/') && !git(['show-ref', '--quiet', '--verify', '--', ref], true)) return 'empty';
  }
  throw new Error('The requested base does not resolve to a local commit.');
}

function records(buffer) {
  try { return decode.decode(buffer).split('\0').filter(Boolean); }
  catch { throw new Error('Git returned a path that is not valid UTF-8.'); }
}

function included(name, tracked = false) {
  const parts = name.split('/');
  // Project memory contains conversations and test history. Opening a client
  // can change it between review pages. Never treat it as working source.
  if (parts.some(part => part.toLowerCase() === '.shadow-brain')) {
    if (tracked) throw new Error('Tracked .shadow-brain project memory cannot be reviewed. Keep it out of version control.');
    return false;
  }
  if (parts[0].toLowerCase() === '.ai-change-reviewer') {
    if (tracked) throw new Error('Tracked .ai-change-reviewer evidence is unsafe. Remove it from version control before reviewing.');
    return false;
  }
  if (parts.some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part) ||
      (process.platform === 'win32' && (/[\\:]/.test(part) || /[. ]$/.test(part))))) {
    throw new Error('Unsupported Git path or nested repository. Review it separately.');
  }
  return true;
}

function inventory(git, base) {
  const before = new Map(), listed = new Map();
  if (base !== 'empty') {
    for (const record of records(git(['ls-tree', '-r', '-z', '-l', '--full-tree', base]))) {
      const tab = record.indexOf('\t'), name = record.slice(tab + 1);
      included(name, true);
      const [mode, kind, id, size] = record.slice(0, tab).split(/ +/u);
      if (kind !== 'blob') throw new Error('Review Git submodules separately.');
      before.set(name, { mode, id, size: Number(size) });
    }
  }
  for (const record of records(git(['ls-files', '-t', '--stage', '--cached', '-z']))) {
    const tab = record.indexOf('\t'), name = record.slice(tab + 1);
    included(name, true);
    const [tag, mode, , stage] = record.slice(0, tab).split(' ');
    if (tag === 'S') throw new Error('A sparse checkout or skip-worktree entry cannot be fully reviewed.');
    if (stage !== '0') throw new Error('Resolve Git index conflicts before reviewing.');
    if (mode === '160000') throw new Error('Review Git submodules separately.');
    listed.set(name, mode);
  }
  for (const name of records(git(['ls-files', '--others', '--exclude-standard', '-z']))) {
    if (included(name)) listed.set(name, undefined);
  }
  return { before, listed };
}

// Amortize process startup across a large patch. Only object IDs go to stdin,
// never working paths. Bound each batch so committed text can stay in memory.
function* withBaselines(git, changes) {
  let pending = [], size = 0;
  function* drain() {
    const ids = pending.filter(entry => entry.read).map(entry => entry.change.old.id);
    const payload = ids.length ? git(['cat-file', '--batch'], false, ids.join('\n') + '\n') : null;
    let offset = 0;
    for (const { name, change, read } of pending) {
      let data;
      if (read) {
        const end = payload.indexOf(10, offset);
        const { id, size } = change.old;
        if (end < 0 || payload.toString('ascii', offset, end) !== id + ' blob ' + size || payload[end + 1 + size] !== 10) {
          throw new Error('Cannot read a complete baseline object. Check the local Git store.');
        }
        data = payload.subarray(end + 1, end + 1 + size);
        offset = end + 2 + size;
      }
      yield [name, change, data];
    }
    pending = [];
    size = 0;
  }
  for (const [name, change] of changes) {
    const { old, current, from } = change;
    const read = old && !from && old.mode !== '120000' && current?.mode !== '120000' &&
      old.size <= TEXT_LIMIT && (!current || current.size <= TEXT_LIMIT);
    pending.push({ name, change, read });
    if (read) size += old.size;
    if (size >= 12 * 1024 * 1024 || pending.length >= 1024) yield* drain();
  }
  if (pending.length) yield* drain();
}

function objectId(algorithm, bytes) {
  return createHash(algorithm).update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}

// Inspect the link text, never the linked file. Recheck the opened descriptor to
// catch a path change between lstat and open, including on Windows without O_NOFOLLOW.
function readWorking(root, name, indexMode, options) {
  let path = root;
  const parts = name.split('/');
  for (const parent of parts.slice(0, -1)) {
    path = join(path, parent);
    const dir = lstatSync(path, { throwIfNoEntry: false });
    if (!dir || !dir.isDirectory() || dir.isSymbolicLink()) return;
  }
  path = join(path, parts.at(-1));
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat || stat.isDirectory()) return;
  if (stat.isSymbolicLink()) {
    const bytes = readlinkSync(path, { encoding: 'buffer' });
    return { mode: '120000', id: objectId(options.algorithm, bytes), size: bytes.length };
  }
  if (!stat.isFile() || relative(path, realpathSync.native(path))) throw new Error('Cannot safely read a working file.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) throw new Error('A working file changed. Retry the review.');
    const size = Number(opened.size);
    const digest = createHash(options.algorithm).update('blob ' + size + '\0');
    const bytes = Buffer.allocUnsafe(Math.min(size, TEXT_LIMIT));
    for (let offset = 0; offset < size;) {
      const at = size <= TEXT_LIMIT ? offset : 0;
      const count = readSync(fd, bytes, at, Math.min(bytes.length - at, size - offset));
      if (!count) throw new Error('A working file changed. Retry the review.');
      digest.update(bytes.subarray(at, at + count));
      offset += count;
    }
    const end = fstatSync(fd, { bigint: true });
    if (end.size !== opened.size || end.mtimeNs !== opened.mtimeNs || end.ctimeNs !== opened.ctimeNs) {
      throw new Error('A working file changed. Retry the review.');
    }
    const mode = indexMode === '120000' && !options.symlinks ? '120000' :
      (options.fileMode ? (opened.mode & 0o100n) !== 0n : indexMode === '100755') ? '100755' : '100644';
    const id = digest.digest('hex');
    const data = size <= TEXT_LIMIT ? bytes : undefined;
    let equivalent = id;
    if (options.autoCrlf && mode !== '120000' && data?.includes('\r\n') && !data.includes(0)) {
      equivalent = objectId(options.algorithm, Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'));
    }
    return { mode, id, equivalent, size, data };
  } finally { closeSync(fd); }
}

function lines(data, preserveCrlf = false) {
  if (!data) return [];
  if (data.includes(0)) return null;
  try {
    const text = decode.decode(data);
    return (preserveCrlf ? text : text.replace(/\r\n/g, '\n')).match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  }
  catch { return null; }
}

// Bounded Myers edit script. For large rewrites report the replaced span and
// explicitly mark its counts as an upper bound instead of doing quadratic work.
function edits(a, b) {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - start, m = endB - start;
  const added = [], removed = [];
  if (n && m) {
    const trace = [];
    const v = new Int32Array(1027);
    const center = 513;
    for (let d = 0; d <= Math.min(n + m, 512); d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        const idx = center + k;
        let x = k === -d || (k !== d && v[idx - 1] < v[idx + 1]) ? v[idx + 1] : v[idx - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[start + x] === b[start + y]) { x++; y++; }
        v[idx] = x;
        if (x < n || y < m) continue;
        for (let step = d; step > 0; step--) {
          const prior = trace[step], diag = x - y, i = center + diag;
          const prev = diag === -step || (diag !== step && prior[i - 1] < prior[i + 1]) ? diag + 1 : diag - 1;
          const px = prior[center + prev], py = px - prev;
          if (prev > diag) added.push(start + py);
          else removed.push(start + px);
          x = px; y = py;
        }
        return { added: added.reverse(), removed: removed.reverse() };
      }
    }
  }
  for (let i = start; i < endB; i++) added.push(i);
  for (let i = start; i < endA; i++) removed.push(i);
  return { added, removed, approximate: !!(n && m) };
}

const isTest = name => /(?:^|\/)(?:__tests__|tests?|specs?|testing)\/|(?:^|\/)(?:test_|spec_)[^/]+|(?:^|[\/._-])(?:test|spec)s?\.[^/]+$|(?:^|\/)conftest\.py$/iu.test(name) ||
  /(?:Tests?|Specs?)\.[^/]+$/u.test(name);
const code = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|c|cpp|cxx|h|hpp|php|rb|swift|scala|dart|lua|ex|exs|vue|svelte|sql|sh|ps1)$/i;
const dependencies = /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|requirements[^/]*\.txt|pyproject\.toml|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock|Cargo\.(?:lock|toml)|go\.(?:mod|sum)|composer\.(?:lock|json)|Gemfile(?:\.lock)?|pom\.xml|build\.gradle(?:\.kts)?|[^/]+\.(?:csproj|fsproj))$/iu;
const privatePath = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ed25519)|[^/]*\.(?:pem|key|pfx|p12)|(?:secrets?|credentials)(?:\.[^/]+)?)$/iu;
const checks = /\b(?:assert\w*|expect|should|verify|fail|require\.\w+)\s*\(|\bassert\s+|\.(?:toBe|toEqual|toHave|toThrow)\w*\s*\(/u;
const credential = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:^|[;{,])\s*(?:export\s+)?(?:(?:const|let|var)\s+)?["']?(?:password|api[_-]?key|secret|access[_-]?token)\s*["']?\s*[:=]\s*["'][^"']{6,}/iu;
const rules = [
  ['high', 'Unresolved merge marker', 'Resolve the conflict before accepting these changes.', /^(?:<{7} |>{7} |={7}$)/u],
  ['high', 'Possible credential in added text', 'Check locally and remove any real credential before sharing.', credential],
  ['medium', 'Debug code added', 'Remove temporary output and breakpoints before release.', /(?:^|[;{}]|=>)\s*(?:(?:console\.(?:log|debug)|pdb\.set_trace|breakpoint|\w+\.printStackTrace)\s*\(|debugger\b)/u],
  ['high', 'Skipped or isolated test', 'Confirm the full test suite still runs.', /(?:^|[;{}])\s*(?:(?:it|describe|test|suite)\.(?:skip|only|todo|fixme)\b|(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|@(?:Disabled|Ignore|pytest\.mark\.(?:skip|xfail)|unittest\.skip)|(?:pytest|t)\.skip\s*\(|#\[ignore\])|\bSkip\s*=/u, true],
  ['high', 'Potentially weakened assertion', 'Replace a constant check with an assertion about the behavior.', /\b(?:assert(?:True)?\s*\(?\s*(?:true|True)\b|expect\(\s*true\s*\)\.toBe\(\s*true\s*\))/u, true],
];

export function analyze(file, a, b, findings) {
  const note = (severity, title, detail, line) => findings.push({ severity, title, detail, path: file.path, ...(line ? { line } : {}) });
  if ([file.path, file.previousPath].some(path => path && privatePath.test(path) && !/\.(?:example|template|sample)$/i.test(path))) {
    note('high', 'Sensitive file changed', 'Verify that credentials and personal settings stay out of source control.');
  }
  if (dependencies.test(file.path)) note('medium', 'Dependencies changed', 'Review dependency versions, install scripts and matching lockfiles.');
  if (file.test && file.kind === 'deleted') note('high', 'Test file deleted', 'Confirm the removed coverage exists elsewhere.');
  if (file.previousPath && isTest(file.previousPath) && !file.test) note('high', 'Test moved out of discovery', 'Confirm the test runner still finds this file.');
  if (file.binary) return;
  const change = edits(a, b);
  file.added = change.added.length;
  file.removed = change.removed.length;
  if (change.approximate) note('low', 'Large rewrite', 'Line counts are upper bounds for the replaced span. Inspect the full change locally.');
  if (file.test && file.kind === 'modified' &&
      change.removed.filter(i => checks.test(a[i])).length > change.added.filter(i => checks.test(b[i])).length) {
    note('high', 'Fewer test assertions', 'Check whether this change weakens regression coverage.');
  }
  for (const [severity, title, detail, pattern, testOnly] of rules) {
    if (testOnly && !file.test) continue;
    const i = change.added.find(index => pattern.test(b[index].trimEnd()));
    if (i !== undefined) note(severity, title, detail, i + 1);
  }
  return change;
}

export function inspect(root = process.cwd(), base = 'HEAD') {
  return collect(root, base);
}

// Only the explicit local dashboard opts into source. Standard reviews and
// check evidence never retain snippets, hunks, or either file version.
export function inspectDashboard(root = process.cwd(), base = 'HEAD') {
  return collect(root, base, dashboardBudget());
}

function collect(root, base, budget) {
  root = realpathSync.native(root);
  const git = repository(root);
  const top = git(['rev-parse', '--show-toplevel']).toString('utf8').replace(/\r?\n$/, '');
  if (relative(root, realpathSync.native(top))) throw new Error('Run the review at the Git working tree root.');
  const commit = resolveBase(git, base);
  const { before, listed } = inventory(git, commit);
  const config = key => git(['config', '--get', key], true)?.toString().trim().toLowerCase();
  const options = {
    algorithm: git(['rev-parse', '--show-object-format']).toString().trim(),
    fileMode: config('core.filemode') !== 'false', symlinks: config('core.symlinks') !== 'false',
    autoCrlf: ['true', 'input'].includes(config('core.autocrlf')),
  };
  const changes = new Map(), missing = new Map();
  for (const name of [...new Set([...before.keys(), ...listed.keys()])].sort()) {
    const old = before.get(name);
    const current = listed.has(name) && readWorking(root, name, listed.get(name), options);
    if (!current && !old) continue;
    if (current && old && old.mode === current.mode && (old.id === current.id || old.id === current.equivalent)) continue;
    if (!current) {
      const candidates = missing.get(old.id) ?? [];
      candidates.push(name);
      missing.set(old.id, candidates);
    }
    changes.set(name, { old, current: current ? { id: current.id, mode: current.mode, size: current.size, equivalent: current.equivalent } : undefined });
  }
  // Match moves by complete blob identity, including unstaged moves to untracked paths.
  for (const change of changes.values()) {
    if (change.old) continue;
    const from = missing.get(change.current.id)?.shift() ?? missing.get(change.current.equivalent)?.shift();
    if (from) {
      change.from = from;
      change.old = changes.get(from).old;
      changes.delete(from);
    }
  }
  const files = [], findings = [], totals = { added: 0, removed: 0 };
  const fingerprint = createHash('sha256').update(JSON.stringify(['review-v1', commit]));
  for (const [name, { old, current, from }, baseline] of withBaselines(git, changes)) {
    const kind = from ? 'renamed' : !current ? 'deleted' : !old ? 'added' : 'modified';
    const file = { path: name, kind, ...(from ? { previousPath: from } : {}), added: 0, removed: 0, binary: false, test: isTest(name) };
    fingerprint.update(JSON.stringify([name, from, current?.mode, current?.id]));
    const link = old?.mode === '120000' || current?.mode === '120000';
    const large = old?.size > TEXT_LIMIT || current?.size > TEXT_LIMIT;
    let a = [], b = [], unavailable = null;
    if (link || large) {
      unavailable = link ? 'Symbolic link. Target not read.' : 'File exceeds 4 MiB.';
      findings.push({ severity: 'medium', title: link ? 'Symbolic link changed' : 'Large file changed', path: name,
        detail: link ? 'Verify the target locally. The reviewer did not follow it.' : 'The file exceeds 4 MiB. Content and line counts were skipped.' });
    } else {
      const work = current ? readWorking(root, name, listed.get(name), options) : undefined;
      if (current && (current.id !== work?.id || current.mode !== work?.mode)) throw new Error('A working file changed. Retry the review.');
      if (budget && tooManyLines(from ? work?.data : baseline, work?.data)) {
        unavailable = 'More than 100,000 lines across both versions. Text analysis skipped.';
        findings.push({ severity: 'medium', title: 'Large line count', path: name, detail: unavailable });
        a = b = null;
      } else {
        // Keep exact line endings for patch export, except for Git's normal
        // conversion to LF when the index uses LF and core.autocrlf is on.
        const raw = budget && (!options.autoCrlf || old?.id === current?.id || baseline?.includes('\r\n'));
        b = lines(work?.data, raw);
        a = from ? b : lines(baseline, !!budget);
      }
    }
    file.binary = link || large || !a || !b;
    const change = analyze(file, a, b, findings);
    if (budget) {
      const sensitive = [name, from].some(path => path && privatePath.test(path));
      attachDashboardDiff(file, files.length + 1, old, current, a, b, change, budget, unavailable, sensitive, credential);
    }
    files.push(file);
    totals.added += file.added;
    totals.removed += file.removed;
  }
  if (files.some(file => !file.test && code.test(file.path) && file.kind !== 'renamed') &&
      !files.some(file => file.test && file.added > 0)) {
    findings.push({ severity: 'medium', title: 'Code changed without new test lines',
      detail: 'Check the affected behavior against existing tests or add a regression case.' });
  }
  return { base: commit, fingerprint: fingerprint.digest('hex'), files, findings, totals };
}
