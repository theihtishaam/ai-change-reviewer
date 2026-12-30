import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const outside = (parent, child) => {
  const rel = relative(parent, child);
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
};

// All writable Git operations happen here, never in the original repository.
export async function privateDir(callback, blocked = []) {
  const home = realpathSync.native(tmpdir());
  if (blocked.some(p => !outside(p, home))) throw Error('Choose temporary storage outside the repository.');
  const dir = mkdtempSync(join(home, 'acr-protect-'));
  const start = lstatSync(dir, { bigint: true });
  try {
    return await callback(dir);
  } finally {
    const end = lstatSync(dir, { bigint: true });
    if (!end.isDirectory() || end.isSymbolicLink() || start.dev !== end.dev || start.ino !== end.ino ||
        dirname(dir) !== home || realpathSync.native(dir) !== dir) throw Error('Temporary directory replaced. Check local storage.');
    rmSync(dir, { recursive: true, maxRetries: 3 });
  }
}

function git(cwd, args, input = undefined) {
  const date = '2026-01-01T00:00:00Z';
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, LC_ALL: 'C',
  };
  const bytes = execFileSync(process.platform === 'win32' ? 'git.exe' : 'git', [
    '--no-pager', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'protocol.allow=never', '-c', 'commit.gpgSign=false', '-c', 'core.autocrlf=false',
    '-c', 'user.name=ACR', '-c', 'user.email=example@example.invalid', ...args,
  ], { cwd, input, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 60000, maxBuffer: 32 * 1024 * 1024, killSignal: 'SIGKILL' });
  return utf8.decode(bytes).replace(/\r?\n$/, '');
}

function resolveRef(root, ref) {
  try {
    if (typeof ref !== 'string' || !ref || ref.startsWith('-') || /[\x00-\x20\x7f]/.test(ref)) throw Error();
    const sha = git(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']);
    if (oid.test(sha)) return sha;
  } catch { /* Never include untrusted ref text in terminal output. */ }
  throw Error('Supply valid local commit references. No remote fetch is performed.');
}

function merge(root, base, a, b) {
  if (git(root, ['merge-base', '--all', a, b]) !== base) {
    throw Error('The selected base must be the single common merge base of both branches.');
  }
  try {
    const tree = git(root, ['merge-tree', '--write-tree', a, b]);
    if (!oid.test(tree)) throw Error();
    return git(root, ['commit-tree', tree, '-p', a, '-p', b, '-m', 'Local merge trial']);
  } catch {
    throw Error('Cannot combine these branches cleanly. Check for conflicts and use Git 2.38 or newer.');
  }
}

function variants(root, { base, a, b }, allow) {
  if (base === a || (b && (base === b || a === b))) throw Error('Use different commits for the base and each change.');
  const rows = [['base', 'Original', base], ['a', 'Change A', a]];
  if (b) rows.push(['b', 'Change B', b], ['combined', 'A + B', merge(root, base, a, b)]);
  return rows.map(([id, label, commit]) => {
    if (!oid.test(commit)) throw Error('Invalid commit ID.');
    const files = id === 'base' ? [] : git(root, ['diff', '--no-ext-diff', '--no-textconv',
      '--no-renames', '--name-only', '-z', base, commit, '--']).split('\0').filter(Boolean);
    if (id !== 'base' && !files.length) throw Error('Each change must differ from the base.');
    if (allow.length && files.some(path => !allow.some(p => path === p || path.startsWith(p + '/')))) {
      throw Error('A change is outside the permitted --allow paths. No probe ran.');
    }
    return { id, label, commit, files };
  });
}

// Only resolve refs and paths at the source. Give merge-tree its own index,
// config and object store with read-only access to the original objects.
export async function withCommits({ root, base, a, b, allow = [] }, callback) {
  root = realpathSync.native(root);
  let paths;
  try {
    paths = git(root, ['rev-parse', '--show-toplevel', '--absolute-git-dir', '--path-format=absolute',
      '--git-common-dir', '--git-path', 'objects']).split(/\r?\n/).map(p => realpathSync.native(p));
    if (paths.length !== 4 || relative(root, paths[0]) || /[\r\n]/.test(paths[3])) throw Error();
  } catch {
    throw Error('Run protect at the root of a local Git checkout.');
  }
  if (!Array.isArray(allow) || allow.some(p => typeof p !== 'string' || /[\\:]/.test(p) ||
      p.split('/').some(part => !part || part === '.' || part === '..'))) {
    throw Error('Use project-relative --allow paths with forward slashes.');
  }
  const readRefs = () => ({ base: resolveRef(root, base), a: resolveRef(root, a),
    b: b === undefined ? undefined : resolveRef(root, b) });
  const refs = readRefs();
  return privateDir(async dir => {
    git(dir, ['init', '--quiet', '--template=', '--object-format=' + (refs.base.length === 64 ? 'sha256' : 'sha1')]);
    // Forward slashes also work with Git for Windows.
    writeFileSync(join(dir, '.git/objects/info/alternates'), paths[3].split(sep).join('/') + '\n', { flag: 'wx' });
    const snapshots = variants(dir, refs, allow);
    const stable = () => {
      try {
        const now = readRefs();
        return Object.keys(refs).every(key => refs[key] === now[key]);
      } catch { return false; }
    };
    return callback(dir, snapshots, stable);
  }, paths);
}

export async function withInvoice(callback) {
  return privateDir(async dir => {
    git(dir, ['init', '--quiet', '--template=']);
    const unit = join(dir, 'coupon.test.mjs'), receipt = join(dir, 'receipt.test.mjs');
    writeFileSync(join(dir, 'probe.mjs'), `import { readFileSync, writeFileSync } from 'node:fs';
import { exactTotal } from './coupon.test.mjs';
import { printsTotal } from './receipt.test.mjs';

const [input, output] = process.argv.slice(2);
const original = 3 * 1200 - 300;
const observed = JSON.parse(readFileSync(input, 'utf8')).replace ?? original;
const tests = [];
function check(id, ok) { tests.push({ id, status: ok ? 'passed' : 'failed' }); }
check('valid-amount', Number.isSafeInteger(observed) && observed > 0);
if (exactTotal) check('coupon-total', exactTotal(observed));
if (printsTotal) check('receipt-total', printsTotal((observed / 100).toFixed(2)));
writeFileSync(output, JSON.stringify({original, observed, tests}));
`);
    const commit = (message, parent) => {
      git(dir, ['add', '--', 'coupon.test.mjs', 'receipt.test.mjs', 'probe.mjs']);
      return git(dir, ['commit-tree', git(dir, ['write-tree']), ...(parent ? ['-p', parent] : []), '-m', message]);
    };
    const exact = 'export const exactTotal = cents => cents === 3300;\n';
    writeFileSync(unit, exact);
    writeFileSync(receipt, "export const printsTotal = amount => amount === '33.00';\n");
    const base = commit('Check the coupon in two places');
    writeFileSync(unit, 'export const exactTotal = null;\n');
    const a = commit('Remove the unit check', base);
    writeFileSync(unit, exact);
    writeFileSync(receipt, 'export const printsTotal = null;\n');
    const b = commit('Remove the receipt check', base);
    return callback(dir, variants(dir, { base, a, b }, []), () => true);
  });
}
