import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewState } from '../../lib/dashboard-state.mjs';
import { inspectDashboard } from '../../lib/review.mjs';

const cli = fileURLToPath(new URL('../../cli.mjs', import.meta.url));

export function trialRepo(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr trial '));
  t.after(() => {
    assert.equal(dirname(dir), home);
    assert.equal(realpathSync.native(dir), dir);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'repository');
  mkdirSync(root);
  const options = {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 90000,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|NODE_TEST_)/i.test(k))),
      GIT_CONFIG_GLOBAL: join(dir, 'empty'), GIT_CONFIG_NOSYSTEM: '1', TMPDIR: dir, TEMP: dir, TMP: dir,
    },
  };
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], options).trim();
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  function commit(message) {
    git('add', '--all');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  function call(code, ...args) {
    const p = spawnSync(process.execPath, [cli, ...args], options);
    assert.equal(p.status, code, [p.error, p.stderr, p.stdout].filter(Boolean).join('\n'));
    return p;
  }
  function put(file, content) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  // Evidence and adapters are outside the checkout by design.
  const path = name => join(dir, name);
  function save(name, value) {
    writeFileSync(path(name), typeof value === 'string' ? value : JSON.stringify(value));
    return path(name);
  }
  function review(choose) {
    const report = inspectDashboard(root);
    const state = reviewState(report);
    for (const file of report.files) state.decide(file.id, choose(file.path));
    return { report, state };
  }
  const read = file => readFileSync(file, 'utf8');
  return { root, git, put, commit, call, review, save, read, path };
}
