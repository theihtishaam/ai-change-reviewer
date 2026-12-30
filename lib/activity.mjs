import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { parseStrict } from './parse-strict.mjs';
import { checkedRead, digest, locked, timelineDirectory } from './timeline-store.mjs';
import { inspectDashboard } from './review.mjs';

const filename='session-v1.json', limit=32*1024*1024;
const empty=()=>({format:'acr-session/v1',events:[],results:[],drafts:[],dropped:0});
const read=dir=>{
  const file=checkedRead(join(dir,filename),limit,true);
  if(!file) return empty();
  const data=JSON.parse(file.text);
  if(data?.format!=='acr-session/v1'||!['events','drafts','results'].every(k=>Array.isArray(data[k])))
    throw Error('Invalid private session file.');
  return data;
};
export const session=(root,options)=>read(timelineDirectory(root,options));
export function updateSession(root,options,fn) {
  const dir=timelineDirectory(root,options);
  return locked(dir,()=>{
    const data=read(dir);
    fn(data);
    if(data.events.length>10000) {
      data.dropped+=data.events.length-10000;
      data.events.length=10000;
    }
    data.results.length=Math.min(48,data.results.length);
    data.drafts.length=Math.min(30,data.drafts.length);
    const content=JSON.stringify(data);
    if(Buffer.byteLength(content)>limit) throw Error('Local session capacity reached. Export and clear local history.');
    const temp=join(dir,'session-'+randomUUID()+'.tmp');
    writeFileSync(temp,content,{flag:'wx',mode:0o600,flush:true});
    try { renameSync(temp,join(dir,filename)); }
    catch(err) { unlinkSync(temp);throw err; }
    return data;
  });
}

export function validAgent(name) {
  if(typeof name!=='string'||!/^[\p{L}\p{N}][\p{L}\p{N} ._/@+-]{0,63}$/u.test(name)||name!==name.trim())
    throw Error('Use a short agent label with no control characters.');
  return name;
}

const version=(report,f)=>f.unavailable?digest([report.fingerprint,f.path]):
  digest([report.base,f.path,f.previousPath,f.kind,f.oldMode,f.newMode,f.before,f.after,
    f.hunks.map(({id,...rest})=>rest)]);
const observed=(report,file)=>({
  path:file.path,previousPath:file.previousPath,kind:file.kind,
  added:file.unavailable?null:file.added,removed:file.unavailable?null:file.removed,
  version:version(report,file),fingerprint:report.fingerprint,base:report.base,
});
export function recordChanges(root,options,before,after,agent,source='session',onlyPath) {
  const previous=new Map((before?.files||[]).map(f=>[f.path,version(before,f)]));
  const rows=[];
  const at=new Date().toISOString(),id=randomUUID();
  if(agent) validAgent(agent);
  for(const f of after.files) {
    if(onlyPath!==undefined&&onlyPath!==f.path) continue;
    const row=observed(after,f);
    if(previous.get(f.path)===row.version) { previous.delete(f.path);continue; }
    previous.delete(f.path);
    rows.push({...row,at,id,source,agent:agent||null});
  }
  if(before&&before.base===after.base&&onlyPath===undefined) for(const path of previous.keys())
    rows.push({path,at,id,source,agent:agent||null,kind:'back to base',added:null,removed:null,base:after.base,fingerprint:after.fingerprint});
  if(!rows.length) return 0;
  updateSession(root,options,data=>{
    const latest=new Map();
    for(const r of data.events) if(!latest.has(r.path)) latest.set(r.path,r);
    const pending=rows.filter(r=>{
      const prior=latest.get(r.path);
      if(!prior||r.kind==='back to base'||prior.version!==r.version) return true;
      // A background poll must never erase an operator label or a tracked run.
      return source!=='observed'&&!(prior.agent===r.agent&&prior.source===r.source);
    });
    data.events.unshift(...pending);
  });
  return rows.length;
}

export function attribution(report,data,historical=false) {
  const byPath=new Map();
  const versions=historical?new Map(report.files.map(f=>[f.path,version(report,f)])):null;
  for(const e of data.events) {
    if(historical&&versions.get(e.path)!==e.version) continue;
    if(!byPath.has(e.path)) byPath.set(e.path,e);
  }
  return report.files.map(f=>{
    const event=byPath.get(f.path);
    return event&&event.version===version(report,f)?{path:f.path,agent:event.agent,source:event.source,at:event.at}:{path:f.path,agent:null,source:'unknown'};
  });
}

function dateBound(s,upper=false) {
  if(!s) return upper?Infinity:-Infinity;
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||
     new Date(s).toISOString().slice(0,10)!==s) throw Error('Use calendar dates in YYYY-MM-DD format.');
  return Date.parse(s)+(upper?86400000:0);
}

function commits(root,from,to) {
  const format='%x00%x00acr%x00%H%x00%cI%x00%an%x00%(trailers:key=AI-Agent,valueonly,separator=%x2C)%x00';
  const args=['--no-replace-objects','-c','core.fsmonitor=false','-c','log.showSignature=false','log',
    '-n','2001','--no-merges','--no-ext-diff','--no-textconv','--no-renames','--raw','--numstat','-z','--format='+format];
  if(Number.isFinite(from)) args.push('--since-as-filter=@'+Math.floor(from/1000));
  if(Number.isFinite(to)) args.push('--until=@'+Math.floor(to/1000));
  const res=spawnSync('git',[...args,'HEAD','--'],{cwd:root,windowsHide:true,maxBuffer:32*1024*1024,timeout:20000,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}});
  if(res.error||res.status!==0) {
    const branch=spawnSync('git',['symbolic-ref','-q','HEAD'],{cwd:root,windowsHide:true,encoding:'utf8'}).stdout?.trim();
    if(branch?.startsWith('refs/heads/')&&spawnSync('git',['show-ref','--verify','--quiet',branch],{cwd:root,windowsHide:true}).status===1)
      return {rows:[],truncated:false};
    throw Error('Git activity unavailable. Check the repository or select a narrower range.');
  }
  const groups=new TextDecoder('utf-8',{fatal:true}).decode(res.stdout).split('\0\0acr\0').slice(1);
  const rows=[];
  for(const group of groups.slice(0,2000)) {
    const items=group.split('\0');
    const [id,date,author,trailer]=items;
    if(!/^[a-f0-9]{40,64}$/.test(id)||!Number.isFinite(Date.parse(date))) throw Error('Invalid Git activity record.');
    const at=new Date(date).toISOString();
    const kinds=new Map();
    let agent=null;
    try { agent=validAgent(trailer); } catch { /* Multiple or invalid trailers remain unattributed. */ }
    for(let i=4;i<items.length;i++) {
      const raw=items[i].replace(/^\n/,'');
      if(!raw) continue;
      if(raw.startsWith(':')) {
        const kind=({A:'added',M:'modified',D:'deleted',T:'type changed'})[raw.at(-1)]||'changed';
        kinds.set(items[++i],kind);
        continue;
      }
      const m=/^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(raw);
      if(!m) throw Error('Unsupported Git path statistics.');
      const path=m[3];
      rows.push({at,id,source:agent?'commit trailer':'git',agent,author,path,kind:kinds.get(path)||'changed',
        added:m[1]==='-'?null:Number(m[1]),removed:m[2]==='-'?null:Number(m[2])});
      if(rows.length>50000) throw Error('More than 50,000 file records. Narrow the date range.');
    }
  }
  return {rows,truncated:groups.length>2000};
}

export function activity(root,{from,to,agent,scope='all',path='',storage}={}) {
  const start=dateBound(from),end=dateBound(to,true);
  if(start>=end) throw Error('The start date must not follow the end date.');
  if(!['all','git','local'].includes(scope)||typeof path!=='string'||path.length>1024) throw Error('Invalid activity filter.');
  if(agent&&agent!=='(unknown)') validAgent(agent);
  const data=scope==='git'?empty():session(root,{storage});
  const remote=scope==='local'?{rows:[],truncated:false}:commits(root,start,end);
  const includes=x=>Date.parse(x.at)>=start&&Date.parse(x.at)<end;
  const rows=[...remote.rows,...data.events].filter(x=>includes(x)&&x.path.toLowerCase().includes(path.toLowerCase())&&
    (!agent||(x.agent||'(unknown)')===agent)).sort((a,b)=>b.at.localeCompare(a.at));
  const map=new Map();
  for(const r of rows) {
    const name=r.agent||'(unknown)';
    if(!map.has(name)) map.set(name,{agent:name,files:new Set(),commits:new Set(),localEvents:0,kinds:new Map()});
    const v=map.get(name);
    v.files.add(r.path);
    if(r.author!==undefined) v.commits.add(r.id);else v.localEvents++;
    v.kinds.set(r.kind,(v.kinds.get(r.kind)||0)+1);
  }
  return {format:'acr-activity/v1',generated:new Date().toISOString(),filters:{from,to,agent,path,scope},
    distinctFiles:new Set(rows.map(r=>r.path)).size,omittedOlderLocal:data.dropped,commitLimitReached:remote.truncated,
    agents:[...map.values()].map(v=>({...v,files:v.files.size,commits:v.commits.size,kinds:Object.fromEntries(v.kinds)})),
    rows,notice:'UTC. Local rows describe versions relative to their base and can overlap Git commits. Labels are declarations. Git author is independent. Renames in Git appear as delete and add. Excludes merge commits.'};
}

const columns=['at','agent','source','author','path','previousPath','kind','added','removed','id','base','fingerprint'];
export function serializeActivity(report,format) {
  if(format==='json') return JSON.stringify(report,null,2)+'\n';
  const clean=x=>String(x??'').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,' ');
  if(format==='csv') {
    const field=x=>{
      let s=clean(x);
      if(/^\s*[=+\-@]/u.test(s)) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    return [columns,...report.rows.map(r=>columns.map(k=>r[k]))].map(line=>line.map(field).join(',')).join('\r\n')+'\r\n';
  }
  if(format!=='markdown') throw Error('Use json, csv or markdown.');
  const md=x=>clean(x).replace(/[\\|*_`~\[\]<>!]/g,'\\$&');
  const lines=['# AI Change Reviewer activity','',md(report.filters.from||'Earliest available')+' through '+md(report.filters.to||'now')+' · UTC',
    '',report.distinctFiles+' distinct files · '+report.rows.length+' activity rows','',report.notice,''];
  if(report.omittedOlderLocal||report.commitLimitReached) lines.push('**History is limited.** Narrow dates or consult older exports.','');
  for(const a of report.agents) lines.push('- **'+md(a.agent)+'** · '+a.files+' files · '+a.commits+' commits · '+a.localEvents+' local file observations');
  lines.push('','| Date (UTC) | Agent | Evidence | Git author | Path | Change | Added | Removed | Reference |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for(const x of report.rows) lines.push('| '+[x.at,x.agent||'Unknown',x.source,x.author,x.path,x.kind,x.added,x.removed,x.id.slice(0,12)].map(md).join(' | ')+' |');
  return lines.join('\n')+'\n';
}

export async function runActivity(args) {
  const s={type:'string'};
  const {values:v}=parseStrict({args,options:{from:s,to:s,scope:s,path:s,agent:s,format:s,out:s,storage:s,help:{type:'boolean',short:'h'}}});
  if(v.help) { console.log('acr activity [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--agent NAME] [--scope local|git|all] [--storage DIR] [--path TEXT] [--format markdown|csv|json] [--out FILE]');return 0; }
  const result=activity(process.cwd(),v);
  const content=serializeActivity(result,v.format||'markdown');
  if(v.out) writeFileSync(v.out,content,{flag:'wx',mode:0o600});
  else process.stdout.write(content);
  if(result.commitLimitReached||result.omittedOlderLocal) console.error('Older history is limited. Consult prior exports or narrow the date range.');
  return 0;
}

export async function runTrack(args) {
  const sep=args.indexOf('--'),s={type:'string'};
  const {values:v}=parseStrict({args:sep<0?args:args.slice(0,sep),options:{agent:s,base:s,storage:s,help:{type:'boolean',short:'h'}}});
  if(v.help) {console.log('acr track --agent NAME [--base HEAD] [--storage DIR] -- EXECUTABLE [arguments]\nRecords a declared session and changed file metadata. No prompts or command output are saved.');return 0;}
  const agent=validAgent(v.agent);
  if(sep<0||!args[sep+1]?.trim()) throw Error('Specify -- followed by a trusted agent executable.');
  const root=process.cwd(),base=v.base||'HEAD';
  timelineDirectory(root,v);
  const before=inspectDashboard(root,base);
  const exit=await new Promise((resolve,reject)=>{
    const p=spawn(args[sep+1],args.slice(sep+2),{cwd:root,stdio:'inherit',shell:false});
    p.once('error',reject);p.once('close',code=>resolve(code??1));
  });
  const after=inspectDashboard(root,before.base);
  const count=recordChanges(root,v,before,after,agent,'session');
  console.error('Recorded '+count+' net file changes during the declared agent session. Concurrent edits may be included.');
  return exit;
}
