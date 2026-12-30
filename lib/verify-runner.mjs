import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { performance } from 'node:perf_hooks';

const git = process.platform === 'win32' ? 'git.exe' : 'git';
const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const identity = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const unresolved = reason => ({ status: 'unresolved', exitCode: null, reason });
const outside = (root, path) => {
  const rel = relative(root, path);
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
};

// Only rev-parse runs against the source repository. All other Git operations
// use a disposable bare repository with its own index, config and object writes.
function plumbing(cwd, env, args, input, output = 'pipe') {
  const result = spawnSync(git, ['--no-pager', '--no-replace-objects',
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never',
    '-c', 'core.autocrlf=false', '-c', 'submodule.recurse=false', ...args], {
    cwd, env, input, stdio: ['pipe', output, 'ignore'], shell: false, windowsHide: true,
    maxBuffer: 64 * 1024 * 1024, timeout: 60_000, killSignal: 'SIGKILL',
  });
  if (result.error || result.status !== 0) throw Error('Git operation failed');
  return result.stdout;
}

function parseTree(listing) {
  return decode.decode(listing).split('\0').filter(Boolean).map(record => {
    const tab = record.indexOf('\t'), name = record.slice(tab + 1);
    const [mode, type, id, size] = record.slice(0, tab).split(/ +/);
    if (tab < 0 || !['100644', '100755'].includes(mode) || type !== 'blob' ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id) || !/^\d+$/.test(size) || !Number.isSafeInteger(+size) ||
        name.split('/').some(part => !part || part === '.' || part === '..' || /^\.git$/i.test(part) ||
          (process.platform === 'win32' && (/[\\:]|[. ]$/.test(part) ||
            /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))))) {
      throw Error('Unsupported entry');
    }
    return { name, mode: mode === '100755' ? 0o755 : 0o644, id, size: +size };
  });
}

// Copy raw objects directly. Checkout and archive can alter line endings, run
// smudge filters, replace placeholders or silently omit export-ignore files.
function materialize(work, entries, runGit) {
  const limit = 12 * 1024 * 1024;
  for (let i = 0; i < entries.length;) {
    const first = i;
    let bytes = 0;
    while (i < entries.length && i - first < 1024 && bytes + entries[i].size <= limit) bytes += entries[i++].size;
    if (first === i) {
      // Send large blobs straight to a file descriptor to bound memory.
      const { name, mode, id, size } = entries[i++];
      const file = join(work, name);
      mkdirSync(dirname(file), { recursive: true });
      const fd = openSync(file, 'wx', mode);
      try {
        runGit(['cat-file', 'blob', id], undefined, fd);
        if (fstatSync(fd).size !== size) throw Error('Incomplete blob');
      } finally { closeSync(fd); }
      continue;
    }
    const batch = entries.slice(first, i);
    const data = runGit(['cat-file', '--batch'], batch.map(entry => entry.id).join('\n') + '\n');
    let offset = 0;
    for (const { name, mode, id, size } of batch) {
      const end = data.indexOf(10, offset);
      if (end < 0 || data.toString('ascii', offset, end) !== id + ' blob ' + size || data[end + 1 + size] !== 10) {
        throw Error('Incomplete batch');
      }
      const file = join(work, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data.subarray(end + 1, end + 1 + size), { flag: 'wx', mode });
      offset = end + 2 + size;
    }
  }
}

// This isolates the working directory only. A trusted command can still access
// the user's filesystem and network. The timeout applies to its direct process.
function execute(work, env, argv, timeoutMs) {
  return new Promise(resolve => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd: work, env, stdio: 'ignore', shell: false, windowsHide: true,
    });
    let expired = false, failed = false;
    const timer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      expired = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.once('error', () => { failed = true; });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (expired) return resolve(unresolved('The command timed out.'));
      if (failed || signal || exitCode === null) return resolve(unresolved('The command could not start or terminated abnormally.'));
      resolve({ status: exitCode === 0 ? 'passed' : 'failed', exitCode });
    });
  });
}

export async function runTrial(root, base, patch, argv, timeoutMs, executor = execute) {
  const start = performance.now();
  let scratch, created, home, result;
  let reason = 'Invalid trial arguments.';
  try {
    if (typeof base !== 'string' || !/^(?:empty|[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
        typeof patch !== 'string' || patch.includes('\0') || !Array.isArray(argv) ||
        argv.some(item => typeof item !== 'string' || item.includes('\0')) || !argv[0]?.trim() ||
        !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw Error();
    reason = 'Cannot prepare a temporary directory outside the checkout and Git storage.';
    root = realpathSync.native(root);
    home = realpathSync.native(tmpdir());
    if (!outside(root, home)) throw Error();
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(?:GIT_|PWD$|OLDPWD$|INIT_CWD$|npm_config_local_prefix$|npm_package_json$)/i.test(key)));
    const gitEnv = {
      ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C',
    };
    const paths = decode.decode(plumbing(home, gitEnv, ['-C', root, 'rev-parse', '--show-toplevel',
      '--absolute-git-dir', '--path-format=absolute', '--git-common-dir', '--git-path', 'objects']))
      .replace(/\r?\n$/, '').split(/\r?\n/).map(path => realpathSync.native(path));
    if (paths.length !== 4 || relative(root, paths[0]) || paths.some(path => !outside(path, home))) throw Error();
    scratch = mkdtempSync(join(home, 'acr-verify-'));
    created = identity(scratch);
    const work = join(scratch, 'project'), db = join(scratch, 'objects.git');
    mkdirSync(work);
    const directory = identity(work);
    reason = 'Cannot read the local base commit or create a temporary Git index.';
    plumbing(scratch, gitEnv, ['init', '--bare', '--quiet', '--template=',
      '--object-format=' + (base.length === 64 ? 'sha256' : 'sha1'), db]);
    if (base !== 'empty') gitEnv.GIT_ALTERNATE_OBJECT_DIRECTORIES = JSON.stringify(paths[3]);
    const runGit = (args, input, output) => plumbing(db, gitEnv, args, input, output);
    const list = ref => runGit(['ls-tree', '-r', '-l', '-z', '--full-tree', ref]);
    const original = base === 'empty' ? Buffer.alloc(0) : list(base + '^{commit}');
    reason = 'Unsupported tree. Only regular files with valid paths are supported. Check for symlinks and submodules.';
    let entries = parseTree(original);
    if (patch) {
      reason = 'The patch could not be applied to the base or made no change.';
      runGit(['read-tree', base === 'empty' ? '--empty' : base]);
      runGit(['apply', '--cached', '--whitespace=nowarn', '-'], patch);
      const updated = list(runGit(['write-tree']).toString('ascii').trim());
      if (updated.equals(original)) throw Error();
      reason = 'The patch introduces an unsupported file type or path.';
      entries = parseTree(updated);
    }
    reason = 'Could not materialize the selected files in a clean directory.';
    materialize(work, entries, runGit);
    reason = 'The command could not be started.';
    result = await executor(work, { ...env, PWD: work, INIT_CWD: work, GIT_CEILING_DIRECTORIES: scratch }, argv, timeoutMs);
    reason = 'The command moved or replaced the trial directory.';
    const current = identity(work);
    if (!current?.isDirectory() || current.isSymbolicLink() || current.dev !== directory.dev || current.ino !== directory.ino) throw Error();
  } catch {
    result = unresolved(reason);
  } finally {
    if (scratch) {
      try {
        const current = identity(scratch);
        if (dirname(scratch) !== home || !created || !current?.isDirectory() || current.isSymbolicLink() ||
            created.dev !== current.dev || created.ino !== current.ino || realpathSync.native(scratch) !== scratch) throw Error();
        rmSync(scratch, { recursive: true, maxRetries: 3 });
      } catch {
        result = unresolved('The temporary directory changed or could not be removed. Check temporary storage.');
      }
    }
  }
  return { ...result, durationMs: Math.round(performance.now() - start) };
}
