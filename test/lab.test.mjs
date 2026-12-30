import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { labHtml } from '../lib/lab.mjs';
import { arenaDemo } from '../lib/arena-cli.mjs';
import { trialRepo } from './helpers/trial-repo.mjs';

function verify(html) {
  for(const tag of ['script','style']) {
    const parts=html.split('<'+tag+'>');
    assert.equal(parts.length,2);
    const code=parts[1].split('</'+tag+'>')[0].replaceAll('\r\n','\n');
    const hash=createHash('sha256').update(code).digest('base64');
    assert.ok(html.includes(tag+"-src 'sha256-"+hash+"'"));
  }
  assert.ok(html.includes("connect-src 'none'"));
  assert.doesNotMatch(html,/unsafe-inline|\.innerHTML\s*=/);
}

test('published exercise has self-contained scripts, stable controls and measured results',()=>{
  const html=readFileSync(new URL('../docs/merge-lab.html',import.meta.url),'utf8');
  verify(html);
  assert.match(html,/"verdict":"combined-loss"/);
  assert.match(html,/"publicDemo":true/);
  assert.deepEqual(arenaDemo().candidates.map(c=>c.passed),[9,9,13]);
});

test('imported report data cannot close embedded scripts or turn on public export',()=>{
  const a=arenaDemo();
  a.cases[0].requirement='</script><script>alert(1)</script>&';
  const html=labHtml({arena:a});
  verify(html);
  assert.match(html,/"publicDemo":false/);
  assert.doesNotMatch(html,/<script>alert/);
  assert.throws(()=>labHtml({arena:{...a,candidates:[]}}),/Invalid/);
  assert.throws(()=>labHtml({protect:{}}),/Invalid/);
});

test('lab CLI only writes a new file, separates demo and private input and validates before export',t=>{
  const {save,path,call,read}=trialRepo(t);
  const src=save('r.json',arenaDemo()),dest=path('report.html');
  call(0,'lab','--arena',src,'--out',dest);
  const html=read(dest);
  verify(html);
  assert.match(html,/"publicDemo":false/);
  call(2,'lab','--arena',src,'--out',dest);
  call(2,'lab','--demo','--arena',src);
  call(2,'lab','--protect',src);
  assert.equal(read(dest),html);
});
