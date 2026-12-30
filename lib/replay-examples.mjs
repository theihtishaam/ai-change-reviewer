import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { reviewState } from './dashboard-state.mjs';
import { inspectDashboard } from './review.mjs';

export const examples = Object.freeze(['invoice', 'api', 'permissions', 'sqlite']);

// Keep each caller and its helper far enough apart for two real diff hunks.
// All programs and arguments are bundled here. No project code is copied.
const invoice = {
  expected: 3300,
  source: `const order = { quantity: 3, unitCents: 1200, coupon: 'SAVE3' };
const discount = discountFor(order.coupon);
const due = Math.max(0, subtotal(order) - discount);
writeFileSync(process.argv[2], JSON.stringify(due));

function subtotal(item) {
  return item.quantity * item.unitCents;
}

function discountFor(input) {
  return input === 'SAVE3' ? 300 : 0;
}`,
  caller: ['discountFor(order.coupon)', 'discountFor(order)'],
  fix: ["input === 'SAVE3'", "input.coupon === 'SAVE3'"],
  original: 'value === 3300',
  weaker: 'Number.isSafeInteger(value) && value > 0',
};

const api = {
  expected: { status: 200, body: { items: ['A12'] } },
  source: `const query = { category: 'books' };
const items = productsFor(query.category);
const response = { status: 200, body: { items } };
writeFileSync(process.argv[2], JSON.stringify(response));

function catalog() {
  return [{ sku: 'A12', category: 'books' }, { sku: 'B23', category: 'games' }];
}

function productsFor(input) {
  return catalog().filter(item => item.category === input).map(item => item.sku);
}`,
  caller: ['productsFor(query.category)', 'productsFor(query)'],
  fix: ['item.category === input', 'item.category === input.category'],
  original: "value?.status === 200 && value.body?.items?.length === 1 && value.body.items[0] === 'A12'",
  weaker: 'value?.status === 200',
};

const permissions = {
  expected: { read: true, write: false },
  source: `const member = { role: 'viewer' };
const access = rightsFor(member.role === 'editor');
writeFileSync(process.argv[2], JSON.stringify(access));

function defaultRights() {
  return { read: true, write: false };
}

function rightsFor(input) {
  const rights = defaultRights();
  rights.write = Boolean(input);
  return rights;
}`,
  caller: ["rightsFor(member.role === 'editor')", 'rightsFor(member)'],
  fix: ['Boolean(input)', "input.role === 'editor'"],
  original: 'value?.read === true && value.write === false',
  weaker: 'value?.read === true',
};

function jsonExample({ expected, source, caller, fix, original, weaker }) {
  const output = `import { writeFileSync } from 'node:fs';

try {
  ${source.replaceAll('\n', '\n  ').replaceAll('  \n', '\n')}
} catch {
  process.exitCode = 2;
}
`;
  const check = `import { readFileSync } from 'node:fs';

try {
  const value = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  process.exitCode = ${original} ? 0 : 1;
} catch {
  process.exitCode = 2;
}
`;
  return {
    base: { 'output.mjs': output, 'check.test.mjs': check },
    changed: {
      'output.mjs': output.replace(...caller).replace(...fix),
      'check.test.mjs': check.replace(original, weaker),
    },
    options: {
      kind: 'json', expected: structuredClone(expected),
      argv: [process.execPath, 'output.mjs', '{record}'],
      checkArgv: [process.execPath, 'check.test.mjs', '{record}'],
    },
  };
}

function sqliteExample() {
  const save = `export function save(db, player) {
  const level = levelOf(player.level);
  db.prepare('INSERT INTO progress (player, level) VALUES (?, ?)').run(player.id, level);
}

function validLevel(n) {
  return Number.isSafeInteger(n) && n > 0;
}

function levelOf(input) {
  const n = Number(input);
  return validLevel(n) ? String(n) : '1';
}
`;
  const check = `import { DatabaseSync } from 'node:sqlite';
import { save } from './save.mjs';

try {
  const db = new DatabaseSync(process.argv[2]);
  try {
    const player = { id: 'player-1', level: '12' };
    save(db, player);
    const row = db.prepare('SELECT level FROM progress WHERE player = ?').get(player.id);
    process.exitCode = row?.level === '12' ? 0 : 1;
  } finally {
    db.close();
  }
} catch {
  process.exitCode = 2;
}
`;
  return {
    base: { 'save.mjs': save, 'save.test.mjs': check },
    changed: {
      'save.mjs': save.replace('levelOf(player.level)', 'levelOf(player)').replace('Number(input)', 'Number(input.level)'),
      'save.test.mjs': check.replace("row?.level === '12'", 'Number(row?.level) > 0'),
    },
    options: {
      kind: 'sqlite', schema: 'CREATE TABLE progress (player TEXT PRIMARY KEY, level TEXT NOT NULL);',
      table: 'progress', key: 'player', field: 'level', expectedKey: 'player-1', expectedValue: '12',
      argv: [process.execPath, 'save.test.mjs', '{db}'],
    },
  };
}

function prepare(root, { base, changed, options }) {
  const date = '2025-01-01T00:00:00Z';
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
  };
  const git = (...args) => execFileSync(process.platform === 'win32' ? 'git.exe' : 'git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never',
    '-c', 'commit.gpgSign=false', '-c', 'user.name=Example', '-c', 'user.email=demo@example.invalid', ...args,
  ], { cwd: root, env, timeout: 30000, windowsHide: true, stdio: 'ignore' });
  git('init', '--quiet', '--template=', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  for (const [file, text] of Object.entries(base)) writeFileSync(join(root, file), text, { flag: 'wx' });
  git('add', '--', ...Object.keys(base));
  git('commit', '-qm', 'Working example');
  for (const [file, text] of Object.entries(changed)) writeFileSync(join(root, file), text);

  const report = inspectDashboard(root);
  const source = report.files.find(file => !file.test);
  const test = report.files.find(file => file.test);
  if (report.files.length !== 2 || source?.hunks.length !== 2 || test?.hunks.length !== 1) {
    throw new Error('Unexpected changes in the temporary example.');
  }
  const [caller, fix] = source.hunks;
  const [weaker] = test.hunks;
  const review = reviewState(report);
  review.decide(caller.id, 'accepted');
  review.decide(fix.id, 'rejected');
  review.decide(weaker.id, 'rejected');
  return { report, options: { ...options, root, reviewJSON: review.exportJSON(), codeId: fix.id, testId: weaker.id } };
}

export async function withExample(name, callback) {
  if (!examples.includes(name)) throw new Error('Choose one example from ' + examples.join(', ') + '.');
  const fixture = name === 'sqlite' ? sqliteExample() : jsonExample({ invoice, api, permissions }[name]);
  const home = realpathSync.native(tmpdir());
  const root = mkdtempSync(join(home, 'acr-replay-example-'));
  const created = lstatSync(root, { bigint: true });
  try {
    return await callback(prepare(root, fixture));
  } finally {
    const current = lstatSync(root, { bigint: true });
    if (dirname(root) !== home || !current.isDirectory() || current.isSymbolicLink() ||
        created.dev !== current.dev || created.ino !== current.ino || realpathSync.native(root) !== root) {
      throw new Error('The example directory changed. Cleanup stopped.');
    }
    rmSync(root, { recursive: true, maxRetries: 3 });
  }
}
