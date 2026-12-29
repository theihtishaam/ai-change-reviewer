import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from '../lib/decision.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
function fixture(t) {
  const temp = realpathSync.native(tmpdir());
  const cwd = mkdtempSync(join(temp, 'acr-cli-'));
  t.after(() => {
    if (realpathSync.native(cwd) !== cwd || dirname(cwd) !== temp) throw new Error('Unexpected temp folder.');
    rmSync(cwd, {recursive:true, maxRetries:3});
  });
  const options = {cwd, windowsHide: true, encoding:'utf8',
    env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^git_/i.test(k)))};
  assert.equal(spawnSync('git', ['init','-q'], options).status, 0);
  return {cwd, run:(...args) => spawnSync(process.execPath, [cli,...args],options)};
}

test('a real green check goes stale after editing even with no commits', t => {
  const {cwd,run} = fixture(t);
  const file=join(cwd,'total.mjs');
  writeFileSync(file,'export const total = 1;\n');
  const review=() => run('review','--format','json','--strict','--require','unit','--allow','total.mjs');
  const first=review();
  assert.equal(first.status,1,first.stderr);
  assert.equal(JSON.parse(first.stdout).checks[0].status,'missing');
  const pass = run('check','unit','--',process.execPath,'--input-type=module','-e',
    'import { total } from "./total.mjs"; process.exitCode = total === 1 ? 0 : 1;');
  assert.equal(pass.status,0,pass.stderr);
  const current=review();
  assert.equal(current.status,0,current.stderr);
  assert.equal(JSON.parse(current.stdout).checks[0].status,'passed');
  writeFileSync(file,'export const total = 2;\n');
  const stale=review();
  assert.equal(stale.status,1,stale.stderr);
  assert.equal(JSON.parse(stale.stdout).checks[0].status,'stale');
  assert.equal(run('check','unit','--',process.execPath,'-e','process.exit(9)').status,1);
  assert.equal(JSON.parse(review().stdout).checks[0].status,'failed');
});

test('scope checks both sides of renames, including near-prefix collisions', () => {
  const value=decide({files:[{path:'src/new.js',previousPath:'src-old/other.js'}],findings:[]},[],['src/']);
  assert.equal(value.verdict,'blocked');
  assert.equal(value.findings[0].path,'src-old/other.js');
  assert.throws(()=>decide({files:[],findings:[]},[],['../src']));
});

test('reports never overwrite files and ordinary review never executes a command', t=>{
  const {cwd,run}=fixture(t);
  assert.equal(run('demo','--format','html','--out','sample.html').status,0);
  const content=readFileSync(join(cwd,'sample.html'),'utf8');
  assert.match(content,/AI Change Reviewer/);
  assert.equal(run('demo','--out','sample.html').status,2);
  assert.equal(readFileSync(join(cwd,'sample.html'),'utf8'),content);
  assert.equal(run('review','--','node','-e','process.exit(3)').status,2);
  assert.equal(run('review','--strict','--allow','src').status,1);
  assert.match(run('demo','--format','markdown').stdout,/checkout/);
});
