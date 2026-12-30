import { parseStrict as parseArgs } from './parse-strict.mjs';
import { writeFileSync, lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseTicket, changedFiles, allowedPaths, requirements } from './requirements.mjs';
import { inspectDashboard } from './review.mjs';
import { reviewState } from './dashboard-state.mjs';
import { acceptedPatch } from './dashboard-diff.mjs';
import { validatedJson, expandCases, mergeCases, readJson, readData, pin, measure, summarize, readShadowCLI, shadowSummary, digest } from './arena.mjs';

const usage = [
  'acr arena --demo [--format json] [--html report.html]',
  'acr arena --spec cases.json --agent alpha=ref --agent beta=ref --trust-edits -- node adapter.mjs',
  'acr arena --spec cases.json --base main --pick mix=review.json --trust-edits -- node adapter.mjs',
  'acr benchmark --demo | --init checkout.json | --agent name=ref --trust-edits -- node adapter.mjs',
  '',
  'Runners read one JSON array of inputs on stdin and print one JSON array of outputs.',
  'Use an ABSOLUTE path for trusted adapters outside the repository. Two fresh copies per candidate.',
  '--ticket FILE    Map Markdown checkboxes to case IDs, missing evidence stays unverified',
  '--allow PATH     Enforce allowed paths relative to --base, repeat for multiple files or folders',
  '--holdout FILE   Additional cases withheld from the authors until review',
  '--claims FILE    Reviewer predictions (JSON array), checked against measured behavior',
  '--remember FILE  Save reproduced failures as a portable regression suite',
  '--history FILE   Re-test previously saved cases alongside the new suite',
  '--shadow FILE    Include an asb project retry --json report as separate context',
  '--shadow-cli JS --task ID   Query your trusted local Shadow Brain CLI directly',
  '--out FILE       Write private JSON evidence     --html FILE   Write private interactive report',
  '--timeout MS     100–120000 per process         --format      text or json',
  'Only run trusted code. Temporary checkouts share your account and network. Reports include actual values.',
].join('\n');
const one = {type:'string'}, many = {type:'string',multiple:true}, yes = {type:'boolean'};
const create = (file, data) => writeFileSync(file, data, {flag:'wx',mode:0o600});
const json = x=>JSON.stringify(x,null,2)+'\n';
const printable = s=>s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '?');

export function checkoutSpec() {
  return {format:'acr-cases/v1',cases:[
    {id:'coupon',requirement:'Subtract one valid coupon, in cents, regardless of locale.',
      input:{price:3600,coupon:300,eligible:true,locale:'en-US'},expected:3300,vary:{locale:['ar-AE','de-DE']}},
    {id:'floor',requirement:'A coupon must never create a negative charge.',
      input:{price:25,coupon:300,eligible:true},expected:0,vary:{price:[0,1,299,300]}},
    {id:'ineligible',requirement:'Ignore a coupon on an ineligible order.',
      input:{price:1200,coupon:200,eligible:false},expected:1200,vary:{coupon:[1,1200,9999]}},
    {id:'zero',requirement:'A zero coupon leaves the price unchanged.',
      input:{price:99,coupon:0,eligible:true},expected:99},
  ]};
}
export function arenaDemo() {
  // These small independent implementations are public exercises, not model runs.
  const cases = expandCases(checkoutSpec());
  const solutions = [
    ['Always subtract',x=>Math.max(0,x.price-x.coupon)],
    ['No minimum',x=>x.price-(x.eligible?x.coupon:0)],
    ['Both checks',x=>Math.max(0,x.price-(x.eligible?x.coupon:0))],
  ];
  const observations = solutions.map(([,f])=>[0,1].map(()=>cases.map(c=>f(c.input))));
  const result = summarize(cases,solutions.map(([n],i)=>({name:['discount-only','eligibility-only','combined'][i],commit:digest(n)})),observations,[
    {reviewer:'sample-review-1',candidate:'discount-only',case:'ineligible',prediction:'failed'},
    {reviewer:'sample-review-2',candidate:'eligibility-only',case:'floor',prediction:'passed'},
  ]);
  return {...result,demo:true,benchmark:'checkout-v1'};
}

function pair(value) {
  const pos=value.indexOf('=');
  if (pos<1 || pos===value.length-1) throw Error('Use --agent LABEL=REF or --pick LABEL=DECISIONS.');
  return [value.slice(0,pos),value.slice(pos+1)];
}
function parseCandidates(v,root) {
  const labels = new Set(), list=[];
  function add(name) {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(name) || labels.has(name.toLowerCase()))
      throw Error('Use distinct short labels for candidates.');
    labels.add(name.toLowerCase());
  }
  for (const arg of v.agent||[]) {
    const [name,ref]=pair(arg);
    add(name);
    list.push({name,commit:pin(root,ref),ref});
  }
  let view;
  for (const arg of v.pick||[]) {
    const [name,file]=pair(arg);
    add(name);
    view ??= inspectDashboard(root,v.base||'HEAD');
    const state = reviewState(view);
    state.importJSON(readData(file,64*1024*1024));
    const patch = acceptedPatch(view.files,state.decisions);
    if (!patch) throw Error('Each --pick must contain at least one accepted edit.');
    const files=new Set();
    for(const file of view.files) {
      const accepted=(file.hunks.length?file.hunks:[file]).some(h=>state.status(h.id)==='accepted');
      if (accepted) for(const p of [file.path,file.previousPath]) if(p) files.add(p);
    }
    list.push({name,commit:view.base,patch,fingerprint:view.fingerprint,files:[...files]});
  }
  if (!list.length || list.length>8) throw Error('Supply 1–8 candidates with --agent or --pick.');
  return list;
}

async function evaluate(v,command,benchmark) {
  const root=process.cwd();
  if (!v['trust-edits'] || !command[0]?.trim()) throw Error('Only with trusted inputs, specify --trust-edits -- COMMAND.');
  if (benchmark && v.spec) throw Error('Benchmark always uses checkout-v1. Use arena for a custom suite.');
  if (!benchmark && !v.spec) throw Error('Supply --spec or try --demo.');
  if (v.shadow && v['shadow-cli'] || Boolean(v.task)!==Boolean(v['shadow-cli'])) throw Error('Choose --shadow FILE or --shadow-cli JS --task ID.');
  const timeout=Number(v.timeout??15000);
  if (!Number.isInteger(timeout)||timeout<100||timeout>120000) throw Error('Invalid timeout.');
  const candidates=parseCandidates(v,root);
  const ticket=v.ticket?parseTicket(readData(v.ticket)):[];
  const allow=allowedPaths(v.allow||[]);
  if(allow.length&&!v.base) throw Error('Set --base explicitly when using --allow.');
  const base=allow.length?pin(root,v.base):undefined;
  const files=allow.length?candidates.map(c=>c.files||changedFiles(root,base,c.commit)):[];
  if(allow.length&&candidates.some(c=>c.patch&&c.commit!==base)) throw Error('The review base changed. Run again.');
  let cases=expandCases(benchmark?checkoutSpec():readJson(v.spec));
  const primaryIds = cases.map(c=>c.id);
  const history=v.history?expandCases(validatedJson(readData(v.history,8*1024*1024))):[];
  if (v.holdout) {
    const extra=expandCases(readJson(v.holdout));
    if (extra.some(c=>primaryIds.includes(c.id))) throw Error('Holdout IDs must be distinct.');
    cases=mergeCases(cases,extra);
  }
  cases=mergeCases(cases,history);
  if(Buffer.byteLength(JSON.stringify({format:'acr-cases/v1',cases}))>1048576) throw Error('Combined inputs exceed 1 MiB. Reduce the case count or size.');
  const claims=v.claims?readJson(v.claims):[];
  const shadow=v.shadow?shadowSummary(readJson(v.shadow)):v['shadow-cli']?readShadowCLI(resolve(v['shadow-cli']),v.task,root):null;
  const runnerDigest=digest(command);
  // Check claim references before executing user code.
  summarize(cases,candidates,candidates.map(()=>[{},{}]),claims,runnerDigest);
  const inputs=cases.map(c=>c.input),observations=[];
  console.error('Trusted commands run twice per candidate in temporary folders with your account and environment. No sandbox.');
  for (const candidate of candidates) {
    const runs=[];
    for (let i=0;i<2;i++) runs.push(await measure(root,candidate,inputs,command,timeout));
    observations.push(runs);
  }
  for (const c of candidates) {
    if (c.ref ? pin(root,c.ref)!==c.commit : inspectDashboard(root,v.base||'HEAD').fingerprint!==c.fingerprint)
      throw Error('The reviewed reference or working tree changed during the trial. Rerun with fresh inputs.');
  }
  if (base&&pin(root,v.base)!==base) throw Error('The scope base changed. Run again.');
  const report=requirements(summarize(cases,candidates,observations,claims,runnerDigest),ticket,allow,files);
  if (base) Object.assign(report,{base,allow});
  return {...report,demo:false,benchmark:benchmark?'checkout-v1':null,shadow,primaryIds,historyIds:history.map(c=>c.id),
    runnerDigest};
}

function textReport(r) {
  const lines=[r.demo?'CHECKOUT V1   /   synthetic implementations':'REQUIREMENTS   /   '+r.runId.slice(0,12)];
  for (const c of r.candidates) {
    lines.push(c.name+'    '+c.passed+'/'+r.cases.length+' pass    '+c.failed+' failed    '+c.inconclusive+' inconclusive');
    for (const req of c.requirements||[]) lines.push('  '+req.status+'   '+req.text);
    for (const f of c.outside||[]) lines.push('  outside scope   '+f);
    for (const row of c.rows.filter(row=>row.status!=='passed'))
      lines.push('  '+row.id+'   '+row.status+'   '+(row.reason || 'expected '+JSON.stringify(r.cases.find(x=>x.id===row.id).expected)+'   got '+JSON.stringify(row.actual)).slice(0,200));
  }
  for (const c of r.claims) lines.push(c.reviewer+'   '+c.candidate+' / '+c.case+'   '+c.verdict);
  if (r.smallestObserved) lines.push('Smallest observed failing input   '+r.smallestObserved);
  if (r.shadow) lines.push('Shadow Brain   '+r.shadow.task+'   '+r.shadow.status+' (historical context only)');
  return lines.map(printable).join('\n')+'\n';
}

async function run(args,benchmark) {
  const sep=args.indexOf('--');
  const {values:v}=parseArgs({args:sep<0?args:args.slice(0,sep),options:{help:{type:'boolean',short:'h'},
    demo:yes,spec:one,agent:many,pick:many,base:one,history:one,remember:one,claims:one,shadow:one,'shadow-cli':one,
    task:one,ticket:one,allow:many,holdout:one,'trust-edits':yes,timeout:one,format:one,out:one,html:one,init:one}});
  if (v.help) { console.log(usage);return 0; }
  if (v.init!==undefined) {
    if (Object.keys(v).length!==1 || sep!==-1) throw Error('Use --init FILE on its own.');
    create(v.init,json(checkoutSpec()));return 0;
  }
  if (v.demo && (sep!==-1 || Object.keys(v).some(k=>!['demo','format','out','html','remember'].includes(k))))
    throw Error('The demo uses only bundled examples.');
  if (!['json','text'].includes(v.format??'text')) throw Error('Choose text or json.');
  const files=[v.out,v.html,v.remember].filter(x=>x!==undefined).map(x=>resolve(x));
  if (new Set(files).size!==files.length || files.some(p=>lstatSync(p,{throwIfNoEntry:false})))
    throw Error('Choose distinct, new report paths.');
  const r=v.demo?arenaDemo():await evaluate(v,sep<0?[]:args.slice(sep+1),benchmark);
  if (v.out) create(v.out,json(r));
  if (v.html) {
    const {labHtml}=await import('./lab.mjs');
    create(v.html,labHtml({arena:r}));
  }
  if (v.remember) {
    if (r.regressionCases.length) create(v.remember,json({format:'acr-cases/v1',cases:r.regressionCases}));
    else console.error('No repeated failure to save.');
  }
  process.stdout.write(v.format==='json'?json(r):textReport(r));
  return v.demo?0:r.status==='passed'?0:r.status==='failed'?1:2;
}
export const runArena = args=>run(args,false);
export const runBenchmark = args=>run(args,true);
