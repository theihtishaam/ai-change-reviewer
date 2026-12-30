import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, readdirSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const hex = /^[a-f0-9]{64}$/;
const MB = 1024 * 1024;
const stat = file => lstatSync(file, { bigint: true, throwIfNoEntry: false });
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const key = /^snapshot-([a-f0-9]{64})\.meta\.json$/;
const parentSafe = (root, path) => {
  const name = relative(root, path);
  return name === '..' || name.startsWith('..' + sep) || isAbsolute(name);
};

function privateDir(folder) {
  if (!stat(folder)) {
    try { mkdirSync(folder, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const info = stat(folder);
  if (!info?.isDirectory() || info.isSymbolicLink() || relative(folder, realpathSync.native(folder)) ||
      (process.getuid && (info.uid !== BigInt(process.getuid()) || (info.mode & 0o077n)))) {
    throw Error('Use a private, owner-only history folder without links.');
  }
  return folder;
}

// The root and its Git administrative entry bind records to the original worktree.
// Reusing a directory name for a new repository must not resurrect unrelated files.
export function timelineDirectory(root, { storage } = {}) {
  const dir = realpathSync.native(root);
  const info = stat(dir), git = stat(join(dir, '.git'));
  if (!info?.isDirectory() || !git || !(git.isFile() || git.isDirectory())) throw Error('Expected a local Git worktree.');
  if (storage !== undefined && !isAbsolute(storage)) throw Error('Use an absolute private storage directory.');
  const base = storage ? resolve(storage) : join(realpathSync.native(homedir()), '.ai-change-reviewer');
  if (!parentSafe(dir, base)) throw Error('Keep private history outside the repository.');
  // Check existing parents before creating anything, including a new storage directory.
  const parent = resolve(base, '..');
  if (relative(parent, realpathSync.native(parent))) throw Error('History parent must not be a link.');
  const namespace = privateDir(join(privateDir(base), 'history-v1'));
  const identity = [dir, info.dev, info.ino, git.dev, git.ino, git.birthtimeNs].map(String);
  return privateDir(join(namespace, digest(identity)));
}

export function checkedRead(file, limit, privateFile = false) {
  const meta = stat(file);
  if (!meta) return null;
  if (!meta.isFile() || meta.nlink !== 1n || meta.size > limit || relative(file, realpathSync.native(file)) ||
      (privateFile && process.getuid && (meta.uid !== BigInt(process.getuid()) || (meta.mode & 0o077n)))) {
    throw Error('Only complete, unlinked regular files within the size limit are supported.');
  }
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (opened.dev !== meta.dev || opened.ino !== meta.ino || opened.size !== meta.size || opened.ctimeNs !== meta.ctimeNs)
      throw Error('File changed while being opened.');
    const bytes = Buffer.alloc(Number(opened.size));
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset);
      if (!count) throw Error('Incomplete history or source file.');
      offset += count;
    }
    const end = fstatSync(fd, { bigint: true });
    if (end.ctimeNs !== opened.ctimeNs || end.mtimeNs !== opened.mtimeNs || BigInt(bytes.length) !== opened.size)
      throw Error('File changed while being read.');
    if (bytes.includes(0)) throw Error('Only UTF-8 text can be restored.');
    return { text: utf8.decode(bytes), mode: Number(meta.mode & 0o777n),
      identity: [meta.dev, meta.ino, meta.ctimeNs].map(String) };
  } finally { closeSync(fd); }
}

export function locked(dir, action) {
  const lock = join(dir, 'snapshot.lock');
  let fd;
  try { fd = openSync(lock, 'wx', 0o600); }
  catch { throw Error('Another process is updating history. Check snapshot.lock if the last session was interrupted.'); }
  try { return action(); }
  finally { closeSync(fd); unlinkSync(lock); }
}

function read(dir, name, max = 4 * MB) {
  const file = checkedRead(join(dir, name), max, true);
  return file && JSON.parse(file.text);
}

function atomic(dir, name, text) {
  const temp = join(dir, '.snapshot-' + randomBytes(12).toString('hex'));
  const fd = openSync(temp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, text); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(temp, join(dir, name));
  } catch (error) {
    if (stat(temp)) unlinkSync(temp);
    throw error;
  }
}

export function ignores(dir) {
  const value = read(dir, 'ignored.json') ?? [];
  if (!Array.isArray(value) || !value.every(k => typeof k === 'string' && hex.test(k))) throw Error('Invalid ignore history.');
  return new Set(value);
}

export function changeIgnore(dir, id, ignored) {
  const ids = ignores(dir);
  if (ignored) ids.add(id);
  else ids.delete(id);
  if (ids.size > 20000) throw Error('Ignore history is full. Clear or remove ignored versions first.');
  atomic(dir, 'ignored.json', JSON.stringify([...ids]));
}

export function snapshots(dir) {
  const list = [];
  for (const name of readdirSync(dir)) {
    const match = key.exec(name);
    if (!match) continue;
    const metadata = read(dir, name);
    if (metadata?.id !== match[1] || !Array.isArray(metadata.files) || !Number.isSafeInteger(metadata.bytes) ||
        metadata.bytes <= 0 || !Number.isSafeInteger(metadata.serial)) throw Error('Invalid snapshot metadata.');
    list.push(metadata);
  }
  return list.sort((a, b) => b.serial - a.serial);
}

export function load(dir, id) {
  if (typeof id !== 'string' || !hex.test(id)) throw Error('Invalid snapshot ID.');
  const data = read(dir, 'snapshot-' + id + '.json', 64 * MB);
  if (!data || data.scope !== digest(dir) || digest(data) !== id) throw Error('Snapshot missing, expired or damaged.');
  return data;
}

export function save(dir, report, files, raw) {
  const previous = snapshots(dir);
  const signature = digest([report, raw, files]);
  if (previous[0]?.signature === signature) {
    // Never trust metadata alone as a recoverable backup.
    const saved = load(dir, previous[0].id);
    if (digest([saved.report, saved.raw, saved.files]) !== signature) throw Error('Snapshot has changed.');
    return previous[0];
  }
  const serial = (previous[0]?.serial ?? 0) + 1;
  const at = new Date().toISOString();
  const data = { format: 'acr-timeline/v1', scope: digest(dir), serial, at, report, files, raw };
  const body = JSON.stringify(data), bytes = Buffer.byteLength(body);
  const id = digest(data);
  const meta = { id, serial, at, signature, bytes, base: report.base, fingerprint: report.fingerprint,
    verdict: report.verdict || 'review', files };
  const header = JSON.stringify(meta);
  if (bytes > 64 * MB || Buffer.byteLength(header) > 4 * MB) throw Error('Snapshot is too large to retain safely.');
  atomic(dir, 'snapshot-' + id + '.json', body);
  atomic(dir, 'snapshot-' + id + '.meta.json', header);
  let sum = bytes;
  for (const [index, old] of previous.entries()) {
    sum += old.bytes;
    if (index >= 19 || sum > 128 * MB) {
      for (const suffix of ['.meta.json', '.json']) {
        const file = join(dir, 'snapshot-' + old.id + suffix);
        if (stat(file)) unlinkSync(file);
      }
    }
  }
  return meta;
}

export function purge(dir) {
  let count = 0;
  for (const name of readdirSync(dir)) {
    if (name !== 'ignored.json' && !/^snapshot-[a-f0-9]{64}(\.meta)?\.json$/.test(name) && !/^\.snapshot-[a-f0-9]{24}$/.test(name)) continue;
    if (key.test(name)) count++;
    unlinkSync(join(dir, name));
  }
  return count;
}
