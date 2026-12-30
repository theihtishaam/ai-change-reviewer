import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
function fixture(t) {
  const home = realpathSync.native(tmpdir()), dir = mkdtempSync(join(home, 'acr-clients-'));
  t.after(() => {
    assert.equal(dirname(realpathSync.native(dir)), home);
    rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|NODE_)/i.test(key))),
    GIT_CONFIG_GLOBAL: join(dir, 'none'), GIT_CONFIG_NOSYSTEM: '1', ACR_CLIENT_SENTINEL: 'private key',
  };
  function run(status, ...args) {
    const child = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 45000, maxBuffer: 2 * 1024 * 1024,
    });
    assert.ifError(child.error);
    assert.equal(child.status, status, child.stderr);
    return status ? child.stderr : child.stdout;
  }
  return { dir, env, run };
}

test('clients runs the launcher probe, describes scope, saves exclusively and distinguishes untested models', t => {
  const { dir, run } = fixture(t), out = join(dir, 'report.json');
  const args = ['clients', '--client', 'generic', '--format', 'json', '--out', out];
  const matrix = JSON.parse(run(0, ...args));
  assert.deepEqual(matrix, JSON.parse(readFileSync(out, 'utf8')));
  assert.equal(matrix.format, 'acr-clients/v1');
  assert.equal(matrix.ok, true);
  assert.deepEqual(matrix.clients, [{
    client: 'generic', command: null, onPath: null, launcher: true, review: true, propose: true,
    modelTested: false, config: 'acr config --client generic', errors: [],
  }]);
  assert.match(run(2, ...args), /already exists/);
  assert.match(run(2, 'clients', '--client', 'made-up'), /Choose codex/);
});

test('ask demo round-trips through handoff with all decisions pending', t => {
  const { dir, run } = fixture(t), out = join(dir, 'notes.json'), html = join(dir, 'notes.html');
  run(0, 'ask', '--demo', '--out', out);
  const proposed = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(proposed, JSON.parse(run(0, 'ask', '--demo')));
  assert.equal(proposed.format, 'acr-agent-proposal/v1');
  run(0, 'handoff', '--demo', '--proposal', out, '--out', html);
  const snapshot = JSON.parse(readFileSync(html, 'utf8').match(/<script id="snapshot" type="application\/json">([^<]+)</)[1]);
  const targets = JSON.parse(snapshot.reviewJSON).files.flatMap(f => [f, ...f.hunks]);
  assert.ok(targets.every(item => item.status === 'pending'));
  assert.match(targets.find(item => item.id === proposed.items[0].id).note, /Agent recommends discuss/);
});

test('ask uses explicit trust, sends only metadata, enforces scope and catches edits during adapter execution', t => {
  const { dir, env, run } = fixture(t), root = join(dir, 'sample project'), out = join(dir, 'proposal.json');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args], { cwd: root, env, windowsHide: true });
  git('init', '-q', '--template=');
  const input = join(root, 'a.mjs');
  writeFileSync(input, 'export const oldValue = 1;\n');
  git('add', 'a.mjs');
  git('commit', '-qm', 'fixture');
  writeFileSync(input, 'export const codeSentinel = 2;\n');
  writeFileSync(join(root, 'b.mjs'), 'export const other = 3;\n');
  const script = join(dir, 'local adapter.mjs');
  writeFileSync(script, [
    "import { readFileSync, writeFileSync } from 'node:fs';",
    "const raw = readFileSync(0, 'utf8'), brief = JSON.parse(raw);",
    "if (brief.includeDiff || /codeSentinel|rows|b\\.mjs/.test(raw) || process.env.ACR_CLIENT_SENTINEL) process.exit(3);",
    "if (process.argv[2] !== 'literal & $value') process.exit(4);",
    "if (process.argv[3]) writeFileSync(process.argv[3], 'changed');",
    "const id = brief.files[0].targetIds[0];",
    "console.log(JSON.stringify({ ...brief.replyTemplate, items: [{id, decision:'accept', note:'Check the new requirement.'}] }));",
  ].join('\n'));
  const args = ['ask', '--base', 'HEAD', '--root', root, '--file', 'f1'];
  const adapter = ['--', 'node', script, 'literal & $value'];
  assert.match(run(2, ...args, ...adapter), /trust-client/);
  assert.match(run(2, ...args, '--trust-client', '--out', join(root, 'result.json'), ...adapter), /outside/);
  run(0, ...args, '--trust-client', '--out', out, ...adapter);
  assert.equal(JSON.parse(readFileSync(out)).items[0].id, 'f1');
  assert.match(run(2, ...args, '--trust-client', '--out', out, ...adapter), /already exists/);
  const stale = join(dir, 'stale.json');
  assert.match(run(2, ...args, '--trust-client', '--out', stale, ...adapter, input), /different snapshot/);
  assert.equal(existsSync(stale), false);
});

test('ask rejects wrong targets, executable suggestions, malformed data, excessive output, timeout and nonzero exits', t => {
  const { dir, run } = fixture(t), out = join(dir, 'invalid.json');
  const fail = (source, ...args) => run(2, 'ask', '--demo', '--file', 'f1', '--out', out, '--trust-client', ...args,
    '--', 'node', '-e', source);
  const reply = "const b=JSON.parse(require('node:fs').readFileSync(0));console.log(JSON.stringify({...b.replyTemplate," +
    "items:[{id:'f2',decision:'accept',note:'ok'}]}))";
  assert.match(fail(reply), /outside the supplied brief/);
  assert.match(fail(reply.replace('items:', 'command:"run",items:')), /additional fields/);
  assert.match(fail("console.log('invalid reply')"), /UTF-8 JSON/);
  assert.match(fail("console.log('a'.repeat(1024*1024))"), /exceeds/);
  assert.match(fail('setInterval(()=>{},100)', '--timeout-ms', '25'), /timed out/);
  assert.match(fail("console.error('sensitive');process.exit(1)"), /exited unsuccessfully/);
  assert.equal(existsSync(out), false);
});
