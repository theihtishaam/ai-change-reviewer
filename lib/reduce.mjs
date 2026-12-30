import { parseStrict as parseArgs } from './parse-strict.mjs';
import { resolve, relative, sep as pathSeparator, isAbsolute, dirname, basename } from 'node:path';
import { realpathSync, lstatSync, writeFileSync } from 'node:fs';
import { inspectDashboard } from './review.mjs';
import { decide } from './decision.mjs';
import { reviewState } from './dashboard-state.mjs';
import { acceptedPatch } from './dashboard-diff.mjs';
import { runTrial } from './verify-runner.mjs';
import { readData, digest } from './arena.mjs';

const usage = [
  'acr reduce --review decisions.json --trust-edits [--base REF] -- COMMAND',
  '  --keep PATH        Protect a file or directory from pruning (repeatable)',
  '  --max-trials N     Budget including repeat confirmations, default 16, range 4–64',
  '  --timeout MS       Per-command limit, default 30000',
  '  --out FILE         Create JSON evidence without source or commands',
  '  --patch FILE       Create the confirmed candidate patch for inspection',
  '  --decisions FILE   Save a separate proposed review for the offline dashboard',
  'Runs trusted commands with your account in fresh copies. Does not change your original review.',
].join('\n');

const guard = /(^|\/)(?:\.github|\.gitlab|__tests__|tests?|specs?|fixtures?|migrations?|ci|scripts?|\.circleci)(?:\/|$)|(?:^|[./_-])(?:tests?|spec|config|lock|workflow|makefile|dockerfile|cmakelists|requirements|package|cargo|go\.mod|pom|conftest|pyproject|jest|vitest|pytest)(?:[./_-]|$)|\.(?:ya?ml|toml|csproj|json|ini|sh|cmd|bat|ps1)$/i;
export async function reduceSelection(root, report, input, command, {maxTrials=16,timeoutMs=30000,keep=[],run=runTrial}={}) {
  if (report.demo || !command[0]?.trim()) throw Error('Specify a real review and trusted command.');
  if (!Number.isInteger(maxTrials)||maxTrials<4||maxTrials>64||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>600000)
    throw Error('Check the bounds on --max-trials and --timeout.');
  const state=reviewState(report);
  state.importJSON(input);
  const groups=[], locked=[];
  const key=p=>process.platform==='win32'?resolve(root,p).toLowerCase():resolve(root,p);
  const pinned = new Set(command.filter(s=>s&&!s.includes('\0')).map(key));
  const protectedPaths=keep.map(x=>key(x));
  for (const file of report.files) {
    const split=state.canSplit(file.id);
    const ids=(split?file.hunks:[file]).filter(x=>state.status(x.id)==='accepted').map(x=>x.id);
    const fixed=file.test || [file.path,file.previousPath].filter(Boolean).some(p=>guard.test(p)||pinned.has(key(p))||
      protectedPaths.some(k=>key(p)===k||key(p).startsWith(k+(process.platform==='win32'?'\\':'/'))));
    for (const id of ids) (fixed?locked:groups).push(id);
  }
  const original=state.decisions;
  const initial=acceptedPatch(report.files,original);
  if (!initial) throw Error('Accept some changes before reducing.');
  const removed=[],trials=[];
  let patch=initial;
  const trial=async (candidate,ids)=>{
    const r=await run(root,report.base,candidate,command,timeoutMs);
    trials.push({without:[...ids],status:r.status,exitCode:r.exitCode});
    return r;
  };
  const finish=(status,message)=>{
    const ok=status==='passed';
    return {report:{format:'acr-reduce/v1',base:report.base,fingerprint:report.fingerprint,status,message,
      removed:ok?removed:[],protected:locked,trials,initialBytes:Buffer.byteLength(initial),
      ...(ok&&{resultBytes:Buffer.byteLength(patch),patchDigest:digest(patch)})},
      ...(ok&&{patch,decisions:state.exportJSON()})};
  };
  const first=await trial(initial,[]);
  if (first.status!=='passed') return finish(first.status==='failed'?'failed':'inconclusive','Start from a passing selection.');
  if ((await trial(initial,[])).status!=='passed') return finish('inconclusive','The initial pass did not repeat.');
  // Retest cumulatively. Each deletion has to work together with every earlier deletion.
  let changed=true;
  while (changed) {
    changed=false;
    for (const id of groups) {
      if (removed.includes(id)) continue;
      if (maxTrials-trials.length<2) return finish('passed','Trial budget reached. Only confirmed removals are included.');
      state.decide(id,'rejected');
      const smaller=acceptedPatch(report.files,state.decisions);
      if (!smaller || Buffer.byteLength(smaller)>=Buffer.byteLength(patch)) { state.decide(id,'accepted');continue; }
      const ids=[...removed,id],r=await trial(smaller,ids);
      if (r.status==='failed') { state.decide(id,'accepted');continue; }
      if (r.status!=='passed'||(await trial(smaller,ids)).status!=='passed')
        return finish('inconclusive','An attempt failed to run or a pass did not repeat. No candidate exported.');
      patch=smaller;removed.push(id);changed=true;
    }
  }
  return finish('passed','Checked individual removals with the supplied command. Review the proposed patch before use.');
}

export async function runReduce(args) {
  const sep=args.indexOf('--'), str={type:'string'};
  const {values:v}=parseArgs({args:sep<0?args:args.slice(0,sep),options:{
    review:str,base:str,keep:{...str,multiple:true},'max-trials':str,timeout:str,out:str,patch:str,decisions:str,
    'trust-edits':{type:'boolean'},help:{type:'boolean',short:'h'}}});
  if (v.help) { console.log(usage);return 0; }
  if (!v.review || sep<0 || !v['trust-edits']) throw Error('See acr reduce --help. Only run trusted edits and commands.');
  const files=[v.out,v.patch,v.decisions].filter(x=>x!==undefined).map(x=>resolve(x));
  if (new Set(files).size!==files.length || files.some(x=>lstatSync(x,{throwIfNoEntry:false}))) throw Error('Choose new, distinct output paths.');
  const root=process.cwd(), base=v.base||'HEAD', view=decide(inspectDashboard(root,base),[]);
  for (const path of files) {
    const target=resolve(realpathSync.native(dirname(path)),basename(path));
    const rel=relative(realpathSync.native(root),target);
    if (!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+pathSeparator)) throw Error('Choose output files outside your working tree.');
  }
  console.error('Temporary copies do not sandbox processes. The supplied command runs with your account and environment.');
  const r=await reduceSelection(root,view,readData(v.review,64*1024*1024),args.slice(sep+1),
    {maxTrials:Number(v['max-trials']??16),timeoutMs:Number(v.timeout??30000),keep:v.keep});
  if (inspectDashboard(root,base).fingerprint!==view.fingerprint) throw Error('Source changed during reduction. No candidate exported.');
  const create=(name,data)=>writeFileSync(name,data,{flag:'wx',mode:0o600});
  const json=JSON.stringify(r.report,null,2)+'\n';
  if (v.out) create(v.out,json);
  if (r.report.status==='passed') {
    if (v.patch) create(v.patch,r.patch);
    if (v.decisions) create(v.decisions,r.decisions);
  }
  process.stdout.write(json);
  return r.report.status==='passed'?0:r.report.status==='failed'?1:2;
}
