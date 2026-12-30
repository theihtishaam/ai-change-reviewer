import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activity, attribution, recordChanges, serializeActivity, session, updateSession } from '../lib/activity.mjs';
import { inspectDashboard } from '../lib/review.mjs';
import { trialRepo } from './helpers/trial-repo.mjs';

function activityRepo(t) {
  const repo = trialRepo(t);
  const storage = repo.path('my-history');
  const track = (code, label, script) => repo.call(code, 'track', '--storage', storage,
    '--agent', label, '--', process.execPath, '-e', script);
  const events = (...filters) => JSON.parse(repo.call(0, 'activity', '--storage', storage,
    '--format', 'json', ...filters).stdout);
  const dated = (date, message, author = 'Independent Author') => {
    repo.git('add', '--all');
    const env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: repo.path('empty'),
      GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
    };
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false',
      '-c', 'user.name=' + author, '-c', 'user.email=fixture@example.invalid',
      'commit', '-qm', message], { cwd: repo.root, windowsHide: true, env });
    return repo.git('rev-parse', 'HEAD');
  };
  return { ...repo, storage, track, events, dated };
}

test('agent tracking records net edits, ignores preexisting changes and stores no source or command arguments', t => {
  const { storage, root, put, commit, track, events, git } = activityRepo(t);
  put('src/alpha.js', 'const number = 1;\n');
  put('docs.md', 'original\n');
  commit('start');
  put('docs.md', 'already here\n');
  const first = track(0, 'VS Code / Copilot', [
    "const fs=require('node:fs')",
    "fs.writeFileSync('src/alpha.js', 'const privateMarker = 3;\\n')",
    "fs.writeFileSync('second.txt','content-not-for-export')",
    "console.log('console-not-for-export')",
  ].join(';'));
  assert.match(first.stderr, /2 net file changes/);
  assert.match(first.stdout, /console-not-for-export/);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  const local = events('--scope', 'local');
  assert.equal(local.format, 'acr-activity/v1');
  assert.deepEqual(local.agents, [{ agent: 'VS Code / Copilot', files: 2, commits: 0, localEvents: 2,
    kinds: { added: 1, modified: 1 } }]);
  assert.equal(local.distinctFiles, 2);
  assert.equal(new Set(local.rows.map(r => r.id)).size, 1);
  assert.ok(local.rows.every(r => r.agent === 'VS Code / Copilot' && r.source === 'session'));
  assert.doesNotMatch(JSON.stringify(session(root, { storage })), /privateMarker|not-for-export|writeFileSync/);
  assert.match(track(0, 'Codex', "console.log('no edit')").stderr, /0 net file changes/);
  assert.equal(events('--scope', 'local').rows.length, 2);
  track(7, 'OpenCode', "require('node:fs').writeFileSync('src/alpha.js', 'const z = 4;\\n');process.exitCode=7");
  assert.equal(events('--scope', 'local', '--path', 'SRC/ALPHA', '--agent', 'OpenCode').rows.length, 1);
  track(0, 'Claude Code', "require('node:fs').writeFileSync('src/alpha.js', 'const number = 1;\\n')");
  assert.equal(events('--scope', 'local', '--agent', 'Claude Code').rows[0].kind, 'back to base');
});

test('manual labels follow one file version, survive background observations and expire on new content', t => {
  const { root, storage, events, put, commit } = activityRepo(t);
  put('z.txt', 'before\n');
  commit('base');
  put('z.txt', 'after\n');
  const a = inspectDashboard(root), options = { storage };
  const labels = view => attribution(view, session(root, options));
  assert.equal(labels(a)[0].source, 'unknown');
  recordChanges(root, options, null, a, 'Manual Reviewer', 'manual', 'z.txt');
  recordChanges(root, options, null, a, null, 'observed');
  assert.equal(events('--scope', 'local').rows.length, 1);
  put('a.txt', 'new\n');
  const b = inspectDashboard(root);
  assert.equal(labels(b).find(f => f.path === 'z.txt').agent, 'Manual Reviewer');
  assert.equal(labels(b).find(f => f.path === 'a.txt').source, 'unknown');
  put('z.txt', 'changed again\n');
  const c = inspectDashboard(root);
  assert.equal(labels(c).find(f => f.path === 'z.txt').agent, null);
  recordChanges(root, options, b, c, null, 'observed');
  assert.equal(labels(c).find(f => f.path === 'z.txt').source, 'observed');
  assert.equal(events('--scope', 'local', '--agent', '(unknown)').rows.length, 1);
  assert.equal(events('--scope', 'local', '--agent', 'Manual Reviewer').rows.length, 1);
});

test('Git activity respects calendar dates in UTC, separates authors and uses only explicit unambiguous agent trailers', t => {
  const { put, dated, events, storage } = activityRepo(t);
  put('src/app.js', 'alpha\n');
  dated('2026-07-01T03:59:59+04:00', 'earlier', 'Codex');
  put('src/app.js', 'beta\n');
  put('docs.md', 'new\n');
  const id = dated('2026-07-01T04:00:00+04:00', 'boundary\n\nAI-Agent: Claude Code');
  put('docs.md', 'edited\n');
  dated('2026-07-02T03:59:59+04:00', 'end', 'OpenCode');
  put('binary.dat', Buffer.from([0, 255, 1]));
  dated('2026-07-02T04:00:00+04:00', 'next\n\nAI-Agent: Codex\nAI-Agent: OpenCode');
  const day = events('--scope', 'git', '--from', '2026-07-01', '--to', '2026-07-01');
  assert.equal(existsSync(storage), false);
  assert.equal(day.rows.length, 3, JSON.stringify(day));
  assert.equal(day.rows[0].at, '2026-07-01T23:59:59.000Z');
  assert.equal(day.rows[0].author, 'OpenCode');
  assert.equal(day.rows[0].agent, null);
  assert.equal(day.rows[1].at, '2026-07-01T00:00:00.000Z');
  assert.equal(day.rows[1].source, 'commit trailer');
  assert.equal(day.rows[1].author, 'Independent Author');
  assert.equal(day.rows[1].id, id);
  const agent = day.agents.find(a => a.agent === 'Claude Code');
  assert.equal(agent.files, 2);
  assert.equal(agent.commits, 1);
  assert.equal(agent.kinds.modified, 1);
  assert.equal(agent.kinds.added, 1);
  const list = events('--scope', 'git', '--agent', '(unknown)');
  assert.equal(list.rows.length, 3);
  assert.equal(list.rows[0].path, 'binary.dat');
  assert.equal(list.rows[0].added, null);
  assert.equal(list.rows[0].removed, null);
  assert.equal(events('--scope', 'git', '--agent', 'Codex').rows.length, 0);
  const filtered = events('--scope', 'git', '--agent', 'Claude Code', '--path', 'APP.JS');
  assert.equal(filtered.rows.length, 1);
  assert.equal(filtered.rows[0].removed, 1);
});

test('reports escape spreadsheet formulas, table breaks and control characters and never overwrite exports', t => {
  const { put, dated, root, call, storage, path } = activityRepo(t);
  put('=danger.csv', 'nothing executable\n');
  dated('2026-03-01T18:31:55+00:00', 'file');
  const output = path('activity.csv');
  call(0, 'activity', '--storage', storage, '--scope', 'git', '--format', 'csv', '--out', output);
  const csv = readFileSync(output, 'utf8');
  assert.ok(csv.includes("\"'=danger.csv\""));
  call(2, 'activity', '--storage', storage, '--scope', 'git', '--format', 'csv', '--out', output);
  assert.equal(readFileSync(output, 'utf8'), csv);
  const report = activity(root, { scope: 'git' });
  Object.assign(report.rows[0], { author: '@example', path: ' +a"b\nnext|row', previousPath: '\t-test' });
  const safe = serializeActivity(report, 'csv');
  assert.equal(safe.trimEnd().split('\r\n').length, 2);
  assert.ok(safe.includes("\"'@example\"") && safe.includes("\"' +a\"\"b next|row\"") && safe.includes("\"' -test\""));
  const markdown = serializeActivity(report, 'markdown');
  assert.match(markdown, /next\\\|row/);
  assert.doesNotMatch(markdown, /b\nnext/);
});

test('invalid filter, command or private directory is rejected before running the supplied command', t => {
  const { put, commit, call, root, storage, path } = activityRepo(t);
  put('file', 'fixture');
  commit('base');
  const args = ['activity', '--storage', storage];
  for (const bad of [['--from', '2026-02-30'], ['--to', '2026-01'], ['--from', '2026-03-10', '--to', '2026-03-09'],
    ['--agent', '=not-valid'], ['--scope', 'remote'], ['--format', 'html'], ['--from', '2026-01-01', '--from', '2026-01-02']]) {
    call(2, ...args, ...bad);
  }
  const marker = path('ran');
  const command = ['--', process.execPath, '-e', "require('node:fs').writeFileSync(process.argv[1], 'never')", marker];
  call(2, 'track', '--agent', 'bad\nagent', '--storage', storage, ...command);
  call(2, 'track', '--agent', 'valid', '--storage', join(root, 'local-store'), ...command);
  call(2, 'track', '--agent', 'valid', '--storage', 'relative', ...command);
  assert.equal(existsSync(marker), false);
});

test('local UTC bounds are inclusive and truncation counts remain visible', t => {
  const { put, commit, root, storage } = activityRepo(t);
  put('test.txt', 'init');
  commit('base');
  updateSession(root, { storage }, data => {
    data.events = ['2026-11-25T00:00:00.000Z', '2026-11-25T23:59:59.999Z', '2026-11-26T00:00:00.000Z']
      .map((at, id) => ({ at, id: String(id), path: 'one.txt', agent: 'Human', source: 'manual', kind: 'modified' }));
    data.dropped = 3;
  });
  const result = activity(root, { storage, scope: 'local', from: '2026-11-25', to: '2026-11-25' });
  assert.equal(result.rows.length, 2);
  assert.equal(result.distinctFiles, 1);
  assert.equal(result.omittedOlderLocal, 3);
  assert.match(serializeActivity(result, 'markdown'), /History is limited/);
});
