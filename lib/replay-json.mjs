import {
  closeSync, fstatSync, lstatSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runTrial } from './verify-runner.mjs';

const limit = 256 * 1024;
const maxDepth = 64;
const invalid = () => new Error('Use unambiguous UTF-8 JSON up to 256 KiB and 64 levels, with unique keys and lossless numbers.');
const unreadable = () => ({ exitCode: null, reason: 'The private JSON record could not be verified or cleaned up.' });
const numberOK = n => Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n));

// Compare decimal significands and exponents without first rounding to binary.
// This permits equivalent spellings (1.20 and 12e-1) but rejects a silent
// change such as 1.00000000000000001 becoming 1, or 1e-500 becoming 0.
function decimal(text) {
  const [mantissa, exponent = '0'] = text.split(/e/i);
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return digits.slice(0, end) + 'e' + (Number(exponent) - fraction.length + digits.length - end);
}

export function parseRecord(text) {
  try {
    if (typeof text !== 'string' || Buffer.byteLength(text) > limit) throw invalid();
    const value = JSON.parse(text);
    // JSON.parse validates syntax, but discards duplicate keys and number
    // spellings. Inspect those tokens in the original text before using it.
    const containers = [];
    const tokens = /"(?:[^"\\]|\\.)*"(?:\s*:)?|-?\d[\d.eE+-]*|[{}[\]]/g;
    for (const [token] of text.matchAll(tokens)) {
      if (token === '{' || token === '[') {
        if (containers.length === maxDepth) throw invalid();
        containers.push(token === '{' ? new Set() : null);
      } else if (token === '}' || token === ']') {
        containers.pop();
      } else if (token[0] === '"') {
        const key = token.endsWith(':');
        const decoded = JSON.parse(key ? token.slice(0, -1) : token);
        if (!decoded.isWellFormed()) throw invalid();
        if (key) {
          const keys = containers.at(-1);
          if (keys.has(decoded)) throw invalid();
          keys.add(decoded);
        }
      } else {
        const magnitude = token.startsWith('-') ? token.slice(1) : token;
        const n = Number(magnitude);
        if (!numberOK(n) || decimal(magnitude) !== decimal(String(n))) throw invalid();
      }
    }
    return value;
  } catch {
    // Native syntax errors can include the offending record.
    throw invalid();
  }
}

function canonical(value) {
  let remaining = limit;
  const parts = [];
  function add(text) {
    remaining -= Buffer.byteLength(text);
    if (remaining < 0) throw invalid();
    parts.push(text);
  }
  function quote(text) {
    if (text.length > limit || !text.isWellFormed()) throw invalid();
    add(JSON.stringify(text));
  }
  function visit(item, depth) {
    if (typeof item === 'string') return quote(item);
    if (item === null || typeof item === 'boolean') return add(String(item));
    if (typeof item === 'number' && numberOK(item)) return add(Object.is(item, -0) ? '-0' : String(item));
    if (typeof item !== 'object' || depth === maxDepth) throw invalid();
    const array = Array.isArray(item);
    if (!array && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw invalid();
    const keys = Object.keys(item);
    if (Reflect.ownKeys(item).length !== keys.length + (array ? 1 : 0) ||
        (array && keys.length !== item.length)) throw invalid();
    if (!array) keys.sort();
    add(array ? '[' : '{');
    keys.forEach((key, i) => {
      if (i) add(',');
      if (array) {
        if (key !== String(i)) throw invalid();
      } else {
        quote(key);
        add(':');
      }
      visit(Object.getOwnPropertyDescriptor(item, key).value, depth + 1);
    });
    add(array ? ']' : '}');
  }
  visit(value, 0);
  return parts.join('');
}

function command(argv) {
  if (!Array.isArray(argv) || argv.some(arg => typeof arg !== 'string' || arg.includes('\0')) ||
      !argv[0]?.trim() || argv[0] === '{record}' || argv.filter(arg => arg === '{record}').length !== 1) {
    throw new Error('Supply producer and checker commands, each with one separate {record} argument.');
  }
  const args = [...argv];
  return path => args.map(arg => arg === '{record}' ? path : arg);
}

const identity = path => lstatSync(path, { bigint: true, throwIfNoEntry: false });
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const unchanged = (a, b) => same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

// Keep the original handle open so an unlink and recreation cannot reuse its
// inode. Never follow a new path to read the result. These checks detect drift
// in a trusted command's output. They do not sandbox the command.
async function phase(root, base, patch, timeoutMs, args, input) {
  const checking = input !== undefined;
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-record-'));
  const created = identity(dir);
  const owned = () => dirname(dir) === home && same(created, identity(dir)) && realpathSync.native(dir) === dir;
  const file = join(dir, 'record.json');
  let fd;
  try {
    fd = openSync(file, 'wx+', 0o600);
    if (checking) writeFileSync(fd, input);
    const original = fstatSync(fd, { bigint: true });
    const result = await runTrial(root, base, patch, args(file), timeoutMs);
    if (result.status === 'unresolved') return { exitCode: null, reason: result.reason };
    if (!checking && result.exitCode !== 0) return { exitCode: null, reason: 'The JSON producer did not exit successfully.' };
    if (checking && ![0, 1].includes(result.exitCode)) return { exitCode: null, reason: 'The JSON checker must exit with 0 or 1.' };
    if (!owned()) return unreadable();
    const current = identity(file);
    if (!same(original, current) || !current.isFile() || current.nlink !== 1n ||
        current.size < 1n || current.size > BigInt(limit) || (checking && !unchanged(original, current))) return unreadable();
    const bytes = Buffer.alloc(Number(current.size) + 1);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    if (count !== bytes.length - 1 || !unchanged(current, identity(file))) return unreadable();
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, count));
    if (checking && text !== input) return unreadable();
    return { exitCode: result.exitCode, text };
  } finally {
    try {
      if (fd !== undefined) closeSync(fd);
    } finally {
      if (!owned()) throw invalid();
      rmSync(dir, { recursive: true, maxRetries: 3 });
    }
  }
}

export function jsonFixture({ root, argv, checkArgv, timeoutMs, expected }) {
  const produce = command(argv), check = command(checkArgv);
  const expectedValue = canonical(expected);
  async function measure(base, patch, replacement = null) {
    try {
      const output = await phase(root, base, patch, timeoutMs, produce);
      if (output.reason) return output;
      const raw = canonical(parseRecord(output.text));
      const saved = replacement ?? raw;
      if (replacement !== null && canonical(parseRecord(replacement)) !== replacement) return unreadable();
      const verdict = await phase(root, base, patch, timeoutMs, check, saved);
      if (verdict.reason) return verdict;
      return { raw, saved, exitCode: verdict.exitCode };
    } catch {
      return unreadable();
    }
  }
  return { expectedValue, measure };
}
