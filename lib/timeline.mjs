import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdtempSync, openSync, readdirSync, realpathSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { review } from './decision.mjs';
import { inspectDashboard } from './review.mjs';
import { changeIgnore, checkedRead, digest, ignores, load, locked, purge, save, snapshots, timelineDirectory } from './timeline-store.mjs';

export { timelineDirectory };
const previews = new Map();
const cap = 4 * 1024 * 1024;
const stale = () => { throw Error('The working copy changed. Refresh the dashboard and preview again.'); };
const content = file => file && { text: file.text, mode: file.mode };
const lines = text => (text.match(/[^\n]*\n|[^\n]+$/gu) ?? []).map(line => line.replace(/\r?\n$/, ''));

function pathFor(root, path, directoryNames = new Map()) {
  if (typeof path !== 'string' || !path || path.length > 4096 || /[\p{Cc}\p{Cf}\\:*?"<>|]/u.test(path)) throw Error('Unsupported path.');
  const names = path.split('/');
  let parent = root;
  for (const [i, part] of names.entries()) {
    if (!part || /[. ]$|^(?:\.git|\.ai-change-reviewer|\.shadow-brain|git~\d+)$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part))
      throw Error('Unsupported path.');
    const next = join(parent, part);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink() || (stat && relative(next, realpathSync.native(next)))) throw Error('Never restore through a link.');
    if (stat && !directoryNames.has(parent)) directoryNames.set(parent, new Set(readdirSync(parent)));
    if (stat && !directoryNames.get(parent).has(part)) throw Error('Use the exact path spelling.');
    if (i < names.length - 1 && !stat?.isDirectory()) throw Error('Restore parent directories first.');
    parent = next;
  }
  return parent;
}

function version(root, file, directoryNames) {
  if (file.unavailable || file.binary || file.previousPath || !['added', 'modified', 'deleted'].includes(file.kind) ||
      !Array.isArray(file.before) || !Array.isArray(file.after)) throw Error('This entry is review-only.');
  const actual = checkedRead(pathFor(root, file.path, directoryNames), cap);
  if ((actual === null) !== (file.kind === 'deleted') || (actual && digest(lines(actual.text)) !== digest(file.after))) stale();
  return actual;
}

function collect(root, report) {
  if (report.demo || !report.fingerprint || !report.base) throw Error('Capture a real dashboard review.');
  const raw = [], directoryNames = new Map();
  const files = report.files.map(file => {
    let reason = '', key = digest([report.base, file.path, report.fingerprint]);
    try {
      const data = content(version(root, file, directoryNames));
      raw.push({ path: file.path, data });
      key = digest([report.base, file.path, file.kind, data]);
    } catch (err) {
      reason = file.unavailable || (file.previousPath ? 'Review moves in Git.' : err.message);
    }
    return { path: file.path, kind: file.kind, canRestore: !reason, reason, key };
  });
  return { raw, files };
}

function display(entry, ignored) {
  const { id, at, base, fingerprint, verdict } = entry;
  return { id, at, base, fingerprint, verdict, files: entry.files.map(({ key, ...f }) => ({ ...f, ignored: ignored.has(key) })) };
}

export function describe(root, report, options = {}) {
  const dir = timelineDirectory(root, options);
  return display({ ...report, files: collect(realpathSync.native(root), report).files }, ignores(dir));
}

export function capture(root, report, options = {}) {
  const dir = timelineDirectory(root, options);
  return locked(dir, () => {
    const { files, raw } = collect(realpathSync.native(root), report);
    return display(save(dir, report, files, raw), ignores(dir));
  });
}

export function history(root, options = {}) {
  const dir = timelineDirectory(root, options), ignored = ignores(dir);
  return snapshots(dir).map(entry => display(entry, ignored));
}

export function readSnapshot(root, id, options = {}) {
  return load(timelineDirectory(root, options), id).report;
}

export function clearHistory(root, options = {}) {
  const dir = timelineDirectory(root, options);
  return locked(dir, () => {
    for (const [key, item] of previews) if (item.dir === dir) previews.delete(key);
    return purge(dir);
  });
}

function fresh(root, fingerprint, options) {
  const current = review(root, options, inspectDashboard);
  if (current.fingerprint !== fingerprint) stale();
  return current;
}

export function setIgnored(root, { path, fingerprint, ignored }, options = {}) {
  if (typeof ignored !== 'boolean') throw Error('Specify whether to ignore this file version.');
  root = realpathSync.native(root);
  const dir = timelineDirectory(root, options);
  return locked(dir, () => {
    const report = fresh(root, fingerprint, options);
    const file = collect(root, report).files.find(f => f.path === path);
    if (!file) throw Error('No matching changed file.');
    changeIgnore(dir, file.key, ignored);
    return ignored;
  });
}

function baseValue(root, path, base) {
  if (base === 'empty') return null;
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) throw Error('Expected a pinned base.');
  const git = (...args) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    const result = spawnSync(process.platform === 'win32' ? 'git.exe' : 'git',
      ['--no-pager', '--no-replace-objects', '--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args],
      { cwd: root, windowsHide: true, timeout: 10000, maxBuffer: cap + 1024,
        env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } });
    if (result.status !== 0 || result.error) throw Error('Could not read the committed file.');
    return result.stdout;
  };
  const tree = git('ls-tree', '--full-tree', '-z', base, '--', path).toString('utf8');
  if (!tree) return null;
  const match = /^(100644|100755) blob ([a-f0-9]{40,64})\t([^\0]+)\0$/.exec(tree);
  if (match?.[3] !== path) throw Error('Cannot restore this Git entry.');
  const bytes = git('cat-file', 'blob', match[2]);
  if (bytes.length > cap || bytes.includes(0)) throw Error('Unsupported committed file.');
  return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
    mode: match[1] === '100755' ? 0o755 : 0o644 };
}

function prepare(root, dir, { path, fingerprint, id }, options) {
  const report = fresh(root, fingerprint, options);
  const file = report.files.find(f => f.path === path);
  const dest = pathFor(root, path);
  const current = file ? version(root, file) : checkedRead(dest, cap);
  let target;
  if (id === 'base') {
    if (!file) throw Error('Choose a changed file.');
    target = baseValue(root, path, report.base);
    if (target && digest(lines(target.text)) !== digest(file.before)) stale();
  } else {
    const snapshot = load(dir, id);
    if (snapshot.report.base !== report.base) throw Error('Select a snapshot from the current base commit.');
    const saved = snapshot.raw.find(x => x.path === path);
    if (!saved) throw Error('This file was not recoverable in that snapshot.');
    target = saved.data;
    // A clean version is absent from the diff. Verify the actual bytes against
    // Git rather than assuming an ignored or otherwise hidden path is empty.
    if (!file) {
      const base = baseValue(root, path, report.base);
      if (report.files.some(f => f.previousPath === path) ||
          (current === null) !== (base === null) ||
          (base && current.text !== base.text && current.text.replaceAll('\r\n', '\n') !== base.text)) stale();
    }
  }
  if (target) {
    // Never expand another user's permissions. Git only records the executable flag.
    const mode = process.platform === 'win32' ? (current?.mode ?? 0o666) :
      ((current?.mode ?? 0o600) & 0o666) | ((target.mode & 0o100) ? 0o100 : 0);
    target = { text: target.text, mode };
  }
  if (digest(content(current)) === digest(target)) throw Error('This file already matches the requested version.');
  const preview = { path, fingerprint, id, action: !target ? 'remove' : !current ? 'create' : 'replace',
    before: current?.text ?? null, after: target?.text ?? null, beforeMode: current?.mode ?? null, afterMode: target?.mode ?? null };
  return { preview, report, dest, current, target, signature: digest([dir, current, preview]) };
}

export function previewRestore(root, request, options = {}) {
  root = realpathSync.native(root);
  const dir = timelineDirectory(root, options);
  const { preview, signature } = prepare(root, dir, request, options);
  const token = randomBytes(24).toString('hex');
  while (previews.size >= 256) previews.delete(previews.keys().next().value);
  previews.set(token, { dir, signature, expires: Date.now() + 300000 });
  return { ...preview, token };
}

// Move the original aside first, then exclusively create the replacement.
// A file concurrently created in its place must never be overwritten.
function apply(root, { preview, dest, current, target }) {
  if (pathFor(root, preview.path) !== dest || digest(checkedRead(dest, cap)) !== digest(current)) stale();
  const stage = mkdtempSync(join(dirname(dest), '.acr-recover-'));
  const held = join(stage, 'previous');
  try {
    if (current) {
      renameSync(dest, held);
      const actual = checkedRead(held, cap);
      if (digest(content(actual)) !== digest(content(current)) ||
          actual.identity[0] !== current.identity[0] || actual.identity[1] !== current.identity[1]) stale();
    }
    if (target) {
      const fd = openSync(dest, 'wx', 0o600);
      try {
        writeFileSync(fd, target.text, 'utf8');
        if (process.platform !== 'win32') fchmodSync(fd, target.mode);
        fsyncSync(fd);
      } finally { closeSync(fd); }
    }
    if (current) {
      if (digest(content(checkedRead(held, cap))) !== digest(content(current))) stale();
      unlinkSync(held);
    }
  } catch (error) {
    if (lstatSync(held, { throwIfNoEntry: false })) {
      throw Error('Restore interrupted. Original file retained at ' + relative(root, held) + '. Check the working copy before continuing.');
    }
    throw error;
  } finally {
    if (!lstatSync(held, { throwIfNoEntry: false })) rmdirSync(stage);
  }
}

export function restore(root, request, options = {}) {
  root = realpathSync.native(root);
  const dir = timelineDirectory(root, options);
  const permit = previews.get(request.token);
  previews.delete(request.token);
  if (!permit || permit.dir !== dir || permit.expires < Date.now()) throw Error('Preview this restore again before confirming.');
  return locked(dir, () => {
    const plan = prepare(root, dir, request, options);
    if (permit.signature !== plan.signature) stale();
    const { files, raw } = collect(root, plan.report);
    if (!raw.some(f => f.path === request.path)) {
      if (files.some(f => f.path === request.path)) stale();
      // The file was clean, so retain its exact bytes for the inverse operation.
      const data = content(plan.current);
      raw.push({ path: request.path, data });
      files.push({ path: request.path, kind: 'unchanged', canRestore: true, reason: '', key: digest([request.path, data]) });
    }
    const backup = save(dir, plan.report, files, raw);
    const retained = load(dir, backup.id).raw.find(f => f.path === request.path);
    if (!retained || digest(retained.data) !== digest(content(plan.current))) stale();
    fresh(root, request.fingerprint, options);
    apply(root, plan);
    const after = inspectDashboard(root, options.base);
    return { path: request.path, backupId: backup.id, fingerprint: after.fingerprint };
  });
}
