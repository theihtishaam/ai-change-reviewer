import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync,
  realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

// Local convenience records only. The checksum catches corruption, not a writer
// who can replace the store and recompute it. Run only user-chosen commands in
// trusted checkouts. A zero exit code does not establish test coverage or isolate
// side effects. Two snapshots cannot detect edits reverted during the run.
const folder = '.ai-change-reviewer';
const digest = value => createHash('sha256').update(value).digest('hex');
const stat = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const unsafe = () => new Error('Unsafe or corrupt local check evidence. Inspect .ai-change-reviewer before retrying.');
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;

function validName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u.test(name)) {
    throw new TypeError('Check names must start with a letter or digit and use up to 64 letters, digits, dots, underscores or dashes.');
  }
  return name;
}

function fingerprintOf(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('A review fingerprint is required to record or compare checks.');
  return digest(value);
}

function readSmallFile(path) {
  const file = stat(path);
  if (!file?.isFile() || file.isSymbolicLink() || file.nlink !== 1n || file.size > 1024n) throw unsafe();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (!same(file, opened) || opened.nlink !== 1n || opened.size !== file.size) throw unsafe();
    const data = Buffer.alloc(Number(file.size) + 1);
    const count = readSync(fd, data, 0, data.length, 0);
    if (count !== Number(file.size)) throw unsafe();
    return data.toString('utf8', 0, count);
  } finally {
    closeSync(fd);
  }
}

function store(root, create = false) {
  const path = resolve(root);
  const parent = stat(path);
  if (!parent?.isDirectory() || parent.isSymbolicLink()) throw unsafe();
  const cwd = realpathSync.native(path);
  const dir = join(cwd, folder);
  if (!stat(dir)) {
    if (!create) return;
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const identity = stat(dir);
  if (!identity?.isDirectory() || identity.isSymbolicLink() || realpathSync.native(dir) !== dir) throw unsafe();
  const ignore = join(dir, '.gitignore');
  if (create && !stat(ignore)) {
    try {
      writeFileSync(ignore, '*\n', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  if (readSmallFile(ignore) !== '*\n') throw unsafe();
  return { cwd, dir, identity };
}

// Hash names so case variants and reserved Windows device names remain distinct.
const filename = name => digest(name) + '.json';
function encode(record) {
  return JSON.stringify({ ...record, checksum: digest(JSON.stringify(record)) }) + '\n';
}

function decode(dir, file) {
  const data = readSmallFile(join(dir, file));
  let parsed;
  try { parsed = JSON.parse(data); } catch { throw unsafe(); }
  const { name, before, after, durationMs, exitCode } = parsed ?? {};
  if (typeof name !== 'string' || filename(name) !== file ||
      ![before, after].every(value => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value)) ||
      !Number.isSafeInteger(durationMs) || durationMs < 0 ||
      !(exitCode === null || Number.isSafeInteger(exitCode))) throw unsafe();
  const record = { version: 1, name: validName(name), before, after, durationMs, exitCode };
  if (encode(record) !== data) throw unsafe();
  return record;
}

function save(storage, record) {
  // The command may have replaced paths while it ran. Refuse to follow them.
  if (!same(storage.identity, store(storage.cwd)?.identity)) throw unsafe();
  const { dir } = storage;
  const file = filename(record.name);
  const target = join(dir, file);
  if (stat(target)) decode(dir, file);
  const temporary = join(dir, '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, encode(record), { mode: 0o600, flag: 'wx' });
  try {
    renameSync(temporary, target);
  } catch (error) {
    if (same(storage.identity, stat(dir))) unlinkSync(temporary);
    throw error;
  }
}

function describe({ name, before, after, durationMs, exitCode }, current) {
  const status = before !== after || after !== current ? 'stale' : exitCode === 0 ? 'passed' : 'failed';
  return { name, status, durationMs, exitCode };
}

export function readChecks(root, fingerprint, required = []) {
  const current = fingerprintOf(fingerprint);
  const missing = new Set(required.map(validName));
  const storage = store(root);
  const results = [];
  if (storage) {
    for (const file of readdirSync(storage.dir)) {
      if (file === '.gitignore' || /^\.[0-9a-f-]{36}\.tmp$/u.test(file)) continue;
      if (!/^[0-9a-f]{64}\.json$/u.test(file)) throw unsafe();
      const record = decode(storage.dir, file);
      missing.delete(record.name);
      results.push(describe(record, current));
    }
  }
  for (const name of missing) results.push({ name, status: 'missing' });
  return results.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export async function runCheck(root, name, argv, snapshot) {
  validName(name);
  if (!Array.isArray(argv) || typeof argv[0] !== 'string' || !argv[0].trim() ||
      argv.some(part => typeof part !== 'string' || part.includes('\0'))) {
    throw new TypeError('Provide an executable and its arguments after --.');
  }
  const storage = store(root, true);
  const before = fingerprintOf(snapshot().fingerprint);
  // Invalidate an older pass before spawning. An interrupted run or a failed
  // final inspection must not leave that previous pass active.
  const record = { version: 1, name, before, after: before, durationMs: 0, exitCode: null };
  save(storage, record);
  const start = performance.now();
  record.exitCode = await new Promise(resolveExit => {
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd: storage.cwd, stdio: 'inherit', shell: false, windowsHide: true });
    } catch {
      resolveExit(null);
      return;
    }
    let failed = false;
    child.once('error', () => { failed = true; });
    child.once('close', code => resolveExit(failed ? null : code));
  });
  record.durationMs = Math.round(performance.now() - start);
  record.after = fingerprintOf(snapshot().fingerprint);
  save(storage, record);
  return describe(record, record.after);
}
