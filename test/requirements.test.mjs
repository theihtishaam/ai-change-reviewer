import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { trialRepo } from './helpers/trial-repo.mjs';
import { checkoutSpec } from '../lib/arena-cli.mjs';
import { readData, validatedJson, expandCases, shadowSummary, summarize } from '../lib/arena.mjs';
import { parseTicket, allowedPaths, requirements } from '../lib/requirements.mjs';

const example=f=>fileURLToPath(new URL('../examples/arena/'+f,import.meta.url));
const read=f=>readFileSync(example(f),'utf8');

test('checkout benchmark and published examples stay aligned, numeric ranges include the boundaries',()=>{
  assert.deepEqual(JSON.parse(read('checkout.json')),checkoutSpec());
  const suite=JSON.parse(read('holdout.json'));
  assert.deepEqual(expandCases(suite).map(c=>c.input.price),[250,0,1,249,498,499,251]);
  suite.cases[0].vary.price={from:3,to:1};
  assert.throws(()=>expandCases(suite),/range/);
  assert.throws(()=>parseTicket('- [ ] [a] same\n- [x] [a] again'),/unique/);
  assert.throws(()=>allowedPaths(['src/../other']),/paths/);
  assert.throws(()=>allowedPaths(['./']),/paths/);
  const report={status:'passed',candidates:[{rows:[{id:'a',status:'passed'},{id:'a.2',status:'failed'}]}]};
  requirements(report,parseTicket('- [x] [a] sample\n- [ ] manual review'),[],[]);
  assert.deepEqual(report.candidates[0].requirements.map(x=>x.status),['failed','unverified']);
});

test('public adapter measures a real revision, records reviewer result, tracks unknown items and enforces scope',t=>{
  const {put,commit,save,path,call,read:load}=trialRepo(t);
  put('checkout.mjs',read('checkout.mjs'));
  const base=commit('base');
  put('lib2/notes.txt','additional change');
  commit('target');
  const opts=['benchmark','--base',base,'--agent','fix=HEAD','--ticket',example('ticket.md'),
    '--holdout',example('holdout.json'),'--claims',example('claims.json'),'--format','json','--trust-edits'];
  const cmd=['--',process.execPath,example('adapter.mjs')];
  const good=JSON.parse(call(0,...opts,'--allow','lib2','--html',path('trial.html'),...cmd).stdout);
  assert.equal(good.candidates[0].passed,20);
  assert.equal(good.candidates[0].requirements.length,4);
  assert.equal(good.claims[0].verdict,'confirmed');
  assert.match(load(path('trial.html')),/acr-arena\/v1/);
  const bad=JSON.parse(call(1,...opts,'--allow','lib',...cmd).stdout);
  assert.deepEqual(bad.candidates[0].outside,['lib2/notes.txt']);
  const custom=opts.slice();
  custom[custom.indexOf('--ticket')+1]=save('more.md','- [x] [refund] unknown');
  const unknown=JSON.parse(call(2,...custom,...cmd).stdout);
  assert.equal(unknown.candidates[0].requirements[0].status,'unverified');
  call(2,...opts,'--base',base,...cmd);
});

test('a prediction is tied to both the candidate and the runner when a run ID is supplied',()=>{
  const args=[expandCases(checkoutSpec()),[{name:'A',commit:'abc'}],[[{},{}]]];
  const {runId}=summarize(...args,[],'adapter-1');
  const claims=[{reviewer:'R',case:'coupon',candidate:'A',prediction:'passed',runId}];
  assert.throws(()=>summarize(...args,claims,'adapter-2'),/Stale/);
  assert.equal(summarize(...args,claims,'adapter-1').claims[0].verdict,'inconclusive');
  assert.deepEqual(shadowSummary({task:'fix',attempts:[{secret:'s'}],cycle:true,status:'known-failure'}),
    {task:'fix',previousRuns:1,cycle:true,status:'known-failure'});
  assert.throws(()=>shadowSummary({status:'passed'}));
});

test('invalid text and inexact integers cannot become a passing measurement',t=>{
  const {save,put,commit,call}=trialRepo(t);
  const invalid=save('bad.json','');
  writeFileSync(invalid,Buffer.from([0xff,0xfe]));
  assert.throws(()=>readData(invalid));
  for(const text of ['[-0]','[1e309]','[9007199254740993]']) assert.throws(()=>validatedJson(text),/safe integers/);
  put('source.txt','input');
  commit('original');
  const spec=save('one.json',{format:'acr-cases/v1',cases:[{id:'n',requirement:'Protocol check',input:1,expected:1}]});
  for(const command of ['console.log("[9007199254740993]")','process.stdout.write(Buffer.from([91,34,255,34,93]))']) {
    const observed=JSON.parse(call(2,'arena','--agent','A=HEAD','--format','json','--spec',spec,'--trust-edits','--',process.execPath,'-e',command).stdout);
    assert.equal(observed.candidates[0].rows[0].status,'inconclusive');
  }
});

test('reduction requires report destinations outside the changing checkout',t=>{
  const {put,commit,call}=trialRepo(t);
  put('note.txt','base');commit('base');
  put('note.txt','working copy');
  const p=call(2,'reduce','--review','absent.json','--out','inside.json','--trust-edits','--',process.execPath,'-v');
  assert.match(p.stderr,/outside/);
});
