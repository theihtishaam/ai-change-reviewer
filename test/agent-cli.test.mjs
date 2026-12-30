import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const clients = ['codex', 'claude-code', 'cursor', 'gemini-cli', 'vscode', 'vscode-legacy', 'windsurf',
  'cline', 'kilo-code', 'roo', 'opencode', 'opencode-v1', 'generic'];

function fixture(t) {
  const home = realpathSync.native(tmpdir());
  const dir = mkdtempSync(join(home, 'acr-offline-'));
  t.after(() => {
    assert.equal(realpathSync.native(dir), dir);
    assert.equal(dirname(dir), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const root = join(dir, 'sample project');
  mkdirSync(root);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: join(dir, 'no-config'), GIT_CONFIG_NOSYSTEM: '1',
  };
  function run(status, args) {
    const child = spawnSync(process.execPath, [cli, ...args],
      { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
    assert.ifError(child.error);
    assert.equal(child.status, status, args.join(' ') + '\n' + child.stderr);
    if (status) {
      assert.equal(child.stdout, '');
      assert.doesNotMatch(child.stderr, /private-sentinel|outside-sentinel|malformed-sentinel/);
      return child.stderr;
    }
    return child.stdout;
  }
  const git = (...args) => execFileSync('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd: root, env, encoding: 'utf8', windowsHide: true });
  return { dir, root, git, ok: (...args) => run(0, args), fail: (...args) => run(2, args) };
}

test('nested project memory stays out of briefs and cannot enter through the index or base', t => {
  const { root, git, ok, fail } = fixture(t);
  git('init', '-q');
  const dir = join(root, 'workspace', '.Shadow-Brain');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'project-memory.json'), 'private-sentinel\n');
  writeFileSync(join(root, 'public.mjs'), 'export const price = 4;\n');
  const args = ['handoff', '--root', root, '--include-diff'];
  const first = JSON.parse(ok(...args));
  assert.deepEqual(first.files.map(f => f.path), ['public.mjs']);
  assert.doesNotMatch(JSON.stringify(first), /private-sentinel|shadow-brain/i);
  git('add', '-f', '--', 'workspace');
  assert.match(fail(...args), /tracked .shadow-brain/i);
  git('commit', '-qm', 'memory accidentally committed');
  git('rm', '-qr', '--cached', 'workspace');
  assert.match(fail(...args), /tracked .shadow-brain/i);
});

function pending(path, proposal) {
  const html = readFileSync(path, 'utf8');
  const snapshot = JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
  const state = JSON.parse(snapshot.reviewJSON);
  assert.equal(state.fingerprint, proposal.fingerprint);
  assert.equal(state.base, proposal.base);
  assert.equal(snapshot.replay, undefined);
  const targets = state.files.flatMap(file => [file, ...file.hunks]);
  assert.ok(targets.every(target => target.status === 'pending'));
  assert.equal(targets.filter(target => target.note).length, proposal.items.length);
  for (const { id, decision, note } of proposal.items) {
    assert.equal(targets.find(target => target.id === id).note, '[Agent recommends ' + decision + '] ' + note);
  }
  return html;
}

test('all client profiles print literal launch arguments without changing settings or starting a server', t => {
  const { dir, root, ok } = fixture(t);
  const config = join(root, '.mcp.json');
  writeFileSync(config, '{"keep":true}');
  const shadow = join(dir, 'local agent', 'dist', 'cli.js');
  const base = 'release/review~1';
  const expected = {
    ai_change_reviewer: [process.execPath, cli, 'mcp', '--stdio', '--root', root, '--base', base, '--include-diff'],
    shadow_brain: [process.execPath, shadow, 'mcp', '--stdio', root, '--db', join(root, '.shadow-brain', 'project-memory.json')],
  };
  for (const client of clients) {
    const snippet = ok('config', '--client', client, '--root', 'sample project', '--base', base,
      '--include-diff', '--shadow', shadow);
    const commands = {};
    if (client === 'codex') {
      for (const block of snippet.trim().split('\n\n')) {
        const [, key, command, args] = block.match(/^\[mcp_servers\.(\w+)\]\ncommand = (".*")\nargs = (\[.*\])$/);
        commands[key] = [JSON.parse(command), ...JSON.parse(args)];
      }
    } else {
      const json = JSON.parse(snippet);
      const entries = client === 'opencode' ? json.mcp.servers : ['opencode-v1', 'kilo-code'].includes(client)
        ? json.mcp : client === 'vscode-legacy' ? json.servers : json.mcpServers;
      for (const [key, entry] of Object.entries(entries)) {
        commands[key] = Array.isArray(entry.command) ? entry.command : [entry.command, ...entry.args];
      }
    }
    assert.deepEqual(commands, expected, client);
  }
  const ordinary = JSON.parse(ok('config', '--root', root));
  assert.deepEqual(ordinary.mcpServers, { ai_change_reviewer: {
    command: process.execPath, args: [cli, 'mcp', '--stdio', '--root', root, '--base', 'HEAD'],
  } });
  assert.deepEqual(readdirSync(root), ['.mcp.json']);
  assert.equal(readFileSync(config, 'utf8'), '{"keep":true}');
});

test('the synthetic handoff imports accept and reject as pending notes without overwriting the dashboard', t => {
  const { dir, ok, fail } = fixture(t);
  const brief = JSON.parse(ok('handoff', '--demo'));
  assert.equal(brief.format, 'acr-agent-brief/v1');
  assert.equal(brief.includeDiff, false);
  assert.equal(brief.checks.stale, 1);
  assert.doesNotMatch(JSON.stringify(brief), /MAX_ATTEMPTS|"rows"/);
  const proposal = { ...brief.replyTemplate, items: [
    { id: 'f1h1', decision: 'accept', note: 'Keep this retry limit.' },
    { id: 'f3', decision: 'reject', note: 'Restore the test. </script><script>untrusted()</script>' },
  ] };
  const input = join(dir, 'agent reply.json'), out = join(dir, 'review notes.html');
  writeFileSync(input, JSON.stringify(proposal));
  const args = ['handoff', '--demo', '--proposal', input, '--out', out];
  assert.match(fail(...args, '--file', 'f1'), /outside the selected file/);
  assert.equal(existsSync(out), false);
  const message = ok(...args);
  assert.match(message, /private/i);
  assert.equal(message.trim().split('\n').at(-1), pathToFileURL(out).href);
  const original = pending(out, proposal);
  assert.doesNotMatch(original, /<script>untrusted/);
  assert.match(fail(...args), /EEXIST|exist/i);
  assert.equal(readFileSync(out, 'utf8'), original);
});

test('scoped Git briefs withhold private and excluded edits, page by ID and reject stale proposals', t => {
  const { dir, root, git, ok, fail } = fixture(t);
  const source = join(root, 'line items.mjs');
  const lines = Array.from({ length: 24 }, (_, i) => '// original ' + i + '\n');
  git('init', '-q', '--template=');
  git('config', 'core.autocrlf', 'false');
  writeFileSync(source, lines.join(''));
  git('add', '--all');
  git('commit', '-qm', 'base');
  lines[1] = '// first-edit\n';
  lines[22] = '// second-edit\n';
  writeFileSync(source, lines.join(''));
  writeFileSync(join(root, '.env'), 'EXAMPLE=private-sentinel\n');
  writeFileSync(join(root, 'unrelated.txt'), 'outside-sentinel\n');
  const args = ['handoff', '--root', root, '--allow', 'line items.mjs', '--allow', '.env',
    '--require', 'unit', '--require', 'integration'];
  const path = join(dir, 'review brief.json');
  assert.equal(ok(...args, '--include-diff', '--out', path).trim(), pathToFileURL(path).href);
  const raw = readFileSync(path, 'utf8');
  const brief = JSON.parse(raw);
  assert.equal(brief.checks.missing, 2);
  assert.equal(brief.verdict, 'blocked');
  assert.doesNotMatch(raw, /private-sentinel|outside-sentinel/);
  assert.match(raw, /first-edit/);
  const withheld = brief.files.filter(file => file.withheld);
  assert.deepEqual(withheld.map(file => file.path), ['.env', 'unrelated.txt']);
  for (const file of withheld) {
    assert.deepEqual(file.hunks, []);
    assert.deepEqual(file.targetIds, []);
  }
  const file = brief.files.find(file => file.path === 'line items.mjs');
  const page = [...args, '--file', file.id, '--limit', '1'];
  const first = JSON.parse(ok(...page));
  assert.equal(first.nextOffset, 1);
  assert.deepEqual(first.files[0].targetIds, [file.hunks[0].id]);
  assert.doesNotMatch(JSON.stringify(first), /first-edit|second-edit/);
  const next = [...page, '--offset', String(first.nextOffset), '--fingerprint', first.fingerprint];
  const second = JSON.parse(ok(...next, '--include-diff'));
  assert.equal(second.nextOffset, null);
  assert.deepEqual(second.files[0].targetIds, [file.hunks[1].id]);
  assert.doesNotMatch(JSON.stringify(second), /first-edit/);
  assert.match(JSON.stringify(second), /second-edit/);

  const input = join(dir, 'assistant.json'), out = join(dir, 'feedback.html');
  const item = { id: file.hunks[1].id, decision: 'discuss', note: 'Why did this line change?' };
  const proposal = { ...second.replyTemplate, items: [item] };
  const load = [...args, '--proposal', input, '--out', out];
  writeFileSync(input, JSON.stringify({ ...proposal, items: [{ ...item, id: withheld[1].id }] }));
  assert.match(fail(...load), /withheld/i);
  assert.equal(existsSync(out), false);
  writeFileSync(input, JSON.stringify(proposal));
  ok(...load, '--file', file.id);
  assert.doesNotMatch(pending(out, proposal), /private-sentinel/);
  assert.equal(readFileSync(source, 'utf8'), lines.join(''));
  assert.equal(git('diff', '--cached', '--name-only'), '');
  assert.match(fail(...args, '--out', path), /EEXIST|exist/i);
  assert.equal(readFileSync(path, 'utf8'), raw);
  const inside = join(root, 'brief.json');
  assert.match(fail(...args, '--out', inside), /outside/i);
  assert.equal(existsSync(inside), false);
  writeFileSync(source, '// changed again\n');
  assert.match(fail(...next), /snapshot/i);
  const stale = join(dir, 'stale.html');
  assert.match(fail(...args, '--proposal', input, '--out', stale), /snapshot/i);
  assert.equal(existsSync(stale), false);
});

test('invalid options, unknown IDs and malformed proposals leave no output', t => {
  const { dir, root, fail, ok } = fixture(t);
  const input = join(dir, 'bad.json'), out = join(dir, 'bad.html');
  const demo = ['handoff', '--demo'];
  const load = [...demo, '--proposal', input, '--out', out];
  const { replyTemplate } = JSON.parse(ok(...demo));
  writeFileSync(input, JSON.stringify({ ...replyTemplate, items: [{ id: 'f1', decision: 'accept', note: 'Valid' }] }));
  for (const args of [
    ['config', '--client', 'unknown'], ['config', '--shadow', 'relative.js'], ['config', '--base', 'HEAD..main'],
    [...demo, '--root', root], [...demo, '--unknown'], [...demo, '--file', 'f999'],
    [...demo, '--offset', '1'], [...demo, '--limit', '0'], [...demo, '--limit', '1.5'],
  ]) fail(...args);
  for (const args of [[...demo, '--proposal', input], [...load, '--include-diff'], [...load, '--limit', '1']]) {
    assert.match(fail(...args), /--proposal/);
    assert.equal(existsSync(out), false);
  }
  const badId = JSON.stringify({ ...replyTemplate, items: [{ id: 'f999', decision: 'accept', note: 'Unknown' }] });
  for (const [content, expected] of [
    ['{malformed-sentinel', /UTF-8 JSON/], [Buffer.from([34, 255, 34]), /UTF-8 JSON/],
    [Buffer.alloc(1024 * 1024 + 1), /1 MiB/], [badId, /target ID/i],
  ]) {
    writeFileSync(input, content);
    assert.match(fail(...load), expected);
    assert.equal(existsSync(out), false);
  }
});
