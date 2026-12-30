import { randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename } from 'node:path';
import { parseStrict } from './parse-strict.mjs';
import { reviewState } from './dashboard-state.mjs';
import { dashboardHtml } from './dashboard.mjs';
import { review } from './decision.mjs';
import { inspectDashboard } from './review.mjs';
import { capture, history, readSnapshot, previewRestore, restore, setIgnored, clearHistory } from './timeline.mjs';
import { digest, hex } from './timeline-store.mjs';
import { isolateRegression } from './isolate.mjs';
import { carryReview } from './carry.mjs';
import { workbenchTests } from './workbench-tests.mjs';
import { activity, attribution, recordChanges, serializeActivity, session, updateSession, validAgent } from './activity.mjs';

const help=[
  'acr studio [--base HEAD] [--agent NAME] [--enable-restore]',
  'acr studio --trust-edits -- node --test --test-reporter=tap',
  'acr studio --demo',
  'acr dashboard --studio [options]',
  '',
  'Start a private loopback dashboard in a trusted Git root. Ctrl+C stops the server.',
  'Studio saves reviewable source, notes, test names and activity in your private home directory.',
  'Use --storage ABSOLUTE_DIRECTORY for a separate private location outside the checkout.',
  'Use --agent to label changes observed AFTER opening the session. Concurrent edits may be included.',
  'Restore requires --enable-restore and per-file confirmation. --allow PATH and --require CHECK repeat.',
  'Tests run with your user privileges. Only the fixed command after -- is available to the browser.',
  'Use --timeout MS for each test run (100 to 600000). No secrets in test names or arguments.',
  'Keep the URL private. Do not forward its port. Use acr dashboard for a standalone offline file.',
].join('\n');

function decisionSet(text) {
  if(typeof text!=='string'||Buffer.byteLength(text)>4*1024*1024) throw Error('Use a review JSON document under 4 MiB.');
  const d=JSON.parse(text);
  return digest(d.files.map(f=>[f.id,f.status,f.hunks.map(h=>[h.id,h.status])]));
}

export async function startStudio({root=process.cwd(),base='HEAD',agent,storage,allow,require:checks,enableRestore=false,
  argv,trustEdits=false,timeoutMs=30000,demo=false}={}) {
  if(agent!==undefined) validAgent(agent);
  if(!!argv?.length!==trustEdits) throw Error('To enable tests, give both --trust-edits and -- COMMAND.');
  root=realpathSync.native(root);
  const options={base,storage,allow,require:checks};
  const runner=trustEdits?workbenchTests({root,base,argv,timeoutMs}):null;
  let previous,latest,busy=false,host,job;
  const token=randomBytes(32).toString('base64url'),auth=Buffer.from('Bearer '+token);
  const shell=dashboardHtml({}, {studio:true});
  const current=(force=false,source)=>{
    if(realpathSync.native(root)!==root) throw Error('Working tree moved.');
    const report=review(root,options,inspectDashboard);
    const stamp=digest([report.fingerprint,report.checks]);
    if(latest?.stamp!==stamp||force) {
      const info=capture(root,report,options);
      if(previous?.fingerprint!==report.fingerprint) {
        const observing=previous&&previous.base===report.base&&agent&&!source;
        recordChanges(root,options,previous?.base===report.base?previous:null,report,observing?agent:null,
          source||(observing?'observed session':'observed'));
      }
      previous=report;latest={info,stamp};
    }
    return {report,...latest};
  };
  current();
  function open(id) {
    const {report:now,stamp,info}=current(true);
    const report=id?readSnapshot(root,id,options):now;
    const data=session(root,options);
    const draft=data.drafts.find(x=>x.fingerprint===report.fingerprint);
    if(draft) reviewState(report).importJSON(draft.text);
    const meta={id:id||info.id,historical:!!id,stamp,project:basename(root),demo,enableRestore,
      files:id?history(root,options).find(x=>x.id===id)?.files||[]:info.files,
      labels:attribution(report,data,!!id),agent:agent||null,version:draft?.version||null,
      test:runner?{commandDigest:runner.commandDigest,executable:basename(argv[0])}:null,
      results:data.results.slice(0,12),lastRestore:data.lastRestore};
    return {report:{...report,...(draft?{reviewJSON:draft.text}:{})},meta};
  }
  const dispatch=async(name,x,disconnected)=>{
    if(!x||typeof x!=='object'||Array.isArray(x)) throw Error('Expected a request object.');
    if(name==='/open') {
      if(x.id!==undefined&&!hex.test(x.id)) throw Error('Invalid revision.');
      return open(x.id);
    }
    if(name==='/status') {
      const {report,stamp}=current();
      return {stamp,count:report.files.length,testing:busy};
    }
    if(name==='/history') {
      const drafts=new Set(session(root,options).drafts.map(d=>d.fingerprint));
      return history(root,options).map(s=>({...s,hasDraft:drafts.has(s.fingerprint)}));
    }
    if(name==='/progress'||name==='/stop') {
      if(!job||x.job!==job.id) return {running:false};
      if(name==='/stop') job.stop=true;
      return {running:true,stopping:job.stop,progress:job.progress};
    }
    if(name==='/activity') {
      const {from,to,scope,agent,path,format}=x;
      const report=activity(root,{storage,from,to,scope,agent,path});
      return format?{content:serializeActivity(report,format)}:report;
    }
    if(name==='/save') {
      const doc=x.id?readSnapshot(root,x.id,options):current().report;
      if(doc.fingerprint!==x.fingerprint) throw Error('This review belongs to a different snapshot.');
      decisionSet(x.text);
      const state=reviewState(doc);state.importJSON(x.text);
      const text=state.exportJSON(),version=digest(text);
      updateSession(root,options,data=>{
        const existing=data.drafts.find(d=>d.fingerprint===doc.fingerprint);
        if((existing?.version||null)!==x.version&&existing?.version!==version)
          throw Error('Another tab saved this review. Export your copy before refreshing.');
        data.drafts=data.drafts.filter(d=>d.fingerprint!==doc.fingerprint);
        data.drafts.unshift({fingerprint:doc.fingerprint,text,version});
      });
      return {version};
    }
    const {report}=current();
    if(x.fingerprint!==report.fingerprint) throw Error('The checkout changed. Open the latest snapshot.');
    const request={id:x.id,path:x.path,fingerprint:x.fingerprint};
    if(name==='/carry') {
      if(!hex.test(x.id)||Object.keys(x).some(k=>!['id','fingerprint'].includes(k)))
        throw Error('Choose a saved snapshot.');
      const source=readSnapshot(root,x.id,options);
      if(source.fingerprint===report.fingerprint) throw Error('Choose an earlier review.');
      const draft=session(root,options).drafts.find(d=>d.fingerprint===source.fingerprint);
      if(!draft) throw Error('No saved review for that snapshot.');
      return carryReview(source,draft.text,report);
    }
    if(name==='/isolate') {
      if(!runner||busy) throw Error('Test execution disabled or already in progress.');
      if(typeof x.job!=='string'||!/^[a-f0-9-]{36}$/.test(x.job)||
         Object.keys(x).some(k=>!['job','fingerprint','target','maxRuns'].includes(k)))
        throw Error('Use a job ID, test name and run limit only.');
      const task={id:x.job,stop:false,progress:null};
      job=task;busy=true;
      try {
        const result=await isolateRegression({report,runner,argv,target:x.target,maxRuns:x.maxRuns,
          onProgress:p=>{task.progress=p;},cancelled:()=>task.stop||disconnected()});
        if(current().report.fingerprint!==report.fingerprint) throw Error('The checkout changed. Re-run on the latest snapshot.');
        return result;
      } finally {job=null;busy=false;}
    }
    if(name==='/label') {
      if(!report.files.some(f=>f.path===x.path)) throw Error('Select a changed file.');
      recordChanges(root,options,null,report,x.agent?validAgent(x.agent):null,'manual',x.path);
      return attribution(report,session(root,options));
    }
    if(name==='/ignore') {
      setIgnored(root,{...request,ignored:x.ignored},options);
      return current(true).info.files;
    }
    if(name==='/clear') {
      if(busy||x.confirm!=='CLEAR') throw Error('Type CLEAR when no tests are running.');
      const count=clearHistory(root,options);
      updateSession(root,options,d=>Object.assign(d,{events:[],drafts:[],results:[],lastRestore:null,dropped:0}));
      latest=previous=null;current();
      return {count};
    }
    if(name==='/preview'||name==='/restore') {
      if(!enableRestore||busy) throw Error('Restoration is disabled or a test is running.');
      if(name==='/preview') return previewRestore(root,request,options);
      if(x.confirm!==x.path) throw Error('Confirm the exact path.');
      const result=restore(root,{...request,token:x.token},options);
      latest=null;
      updateSession(root,options,d=>{d.lastRestore={...result,at:new Date().toISOString()};});
      current(true,'restored');
      return result;
    }
    if(name==='/test'||name==='/without') {
      if(!runner||busy) throw Error('Test execution disabled or already in progress.');
      let omission;
      if(name==='/without') {
        if(Object.keys(x).some(k=>!['fingerprint','agent'].includes(k))) throw Error('Choose a known label only.');
        const excluded=validAgent(x.agent);
        const labels=attribution(report,session(root,options));
        const omitted=labels.filter(l=>l.agent===excluded).map(l=>l.path);
        if(!omitted.length||omitted.length===report.files.length) throw Error('Use two or more file groups. Compare with the base when all files have the same label.');
        const decision=reviewState(report);
        for(const f of report.files) {
          if(!decision.canAccept(f.id)) throw Error('A complete file comparison requires reviewable text throughout the change.');
          if(omitted.includes(f.path)) {
            if(f.test||/(^|\/)(?:tests?|specs?|__tests__|fixtures?|\.github|scripts?|ci)(?:\/|$)|\.(?:ya?ml|lock|toml|json|ini|sh|cmd|bat|ps1)$/i.test(f.path))
              throw Error('The group includes a test or configuration file. Use individual review decisions instead.');
            decision.decide(f.id,'rejected');
          } else decision.decide(f.id,'accepted');
        }
        omission={agent:excluded,paths:omitted};
        x={mode:'compare',fingerprint:x.fingerprint,decisions:decision.exportJSON()};
      }
      if(Object.keys(x).some(k=>!['mode','fingerprint','decisions'].includes(k))) throw Error('No browser commands allowed.');
      busy=true;
      try {
        const binding=['compare','accepted'].includes(x.mode)?decisionSet(x.decisions):null;
        const result=await runner.run(x);
        const entry={at:new Date().toISOString(),binding,...result,...(omission?{omission}:{} )};
        updateSession(root,options,data=>data.results.unshift(entry));
        return entry;
      } finally { busy=false; }
    }
    throw Error('Unknown dashboard operation.');
  };
  const server=createServer({requestTimeout:15000,headersTimeout:6000,maxHeaderSize:8192},async(req,res)=>{
    function send(status,body={},type='application/json') {
      res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"});
      res.end(typeof body==='string'?body:JSON.stringify(body));
    }
    const h=req.headers;
    if(h.host!==host||h.origin!==undefined&&h.origin!=='http://'+host||
       ![undefined,'same-origin','none'].includes(h['sec-fetch-site'])) return send(403);
    if(req.method==='GET'&&req.url==='/') return send(200,shell,'text/html');
    if(req.method!=='POST'||h.origin!=='http://'+host||h['content-type']!=='application/json') return send(403);
    const got=Buffer.from(h.authorization||'');
    if(got.length!==auth.length||!timingSafeEqual(got,auth)) return send(401);
    if(!/^\/(open|status|history|label|activity|clear|save|carry|isolate|progress|stop|test|without|ignore|preview|restore)$/.test(req.url)) return send(404);
    if(h['transfer-encoding']||!h['content-length']||Number(h['content-length'])>8*1024*1024) return send(413);
    try {
      const chunks=[];
      for await(const part of req) chunks.push(part);
      const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      send(200,await dispatch(req.url,input,()=>res.destroyed));
    } catch(e) {
      if(!res.headersSent) send(409,{error:e instanceof SyntaxError?'Invalid request.':String(e.message).slice(0,400)});
    }
  });
  server.maxConnections=24;
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>{host='127.0.0.1:'+server.address().port;resolve();});
  });
  // Observation continues even when a reviewer has an older snapshot open.
  const sampling=setInterval(()=>{try{current();}catch{ /* Surface failures on the next status request. */ }},8000);
  sampling.unref();
  return {url:'http://'+host+'/#'+token,close:()=>new Promise(resolve=>{clearInterval(sampling);if(job)job.stop=true;server.close(resolve);server.closeAllConnections();})};
}

export async function runStudio(args) {
  const sep=args.indexOf('--'),s={type:'string'},many={type:'string',multiple:true},b={type:'boolean'};
  const {values:v}=parseStrict({args:sep<0?args:args.slice(0,sep),options:{
    help:{type:'boolean',short:'h'},base:s,storage:s,allow:many,require:many,agent:s,timeout:s,demo:b,
    'enable-restore':b,'trust-edits':b}});
  if(v.help){console.log(help);return 0;}
  if(v.demo&&(Object.keys(v).length>1||sep!==-1)) throw Error('Use --demo alone.');
  const fixture=v.demo?(await import('./studio-example.mjs')).studioExample():null;
  try {
    const config=fixture?.options||{...v,enableRestore:v['enable-restore'],trustEdits:v['trust-edits'],
      argv:sep<0?undefined:args.slice(sep+1),timeoutMs:Number(v.timeout??30000)};
    const server=await startStudio(config);
    console.log('AI Change Reviewer · '+(v.demo?'Disposable checkout demo':'Private local history enabled')+
      '\nKeep this URL private. Close with Ctrl+C.\n'+server.url);
    await new Promise(resolve=>{
      const stop=()=>{process.off('SIGINT',stop);process.off('SIGTERM',stop);resolve();};
      process.once('SIGINT',stop);process.once('SIGTERM',stop);
    });
    await server.close();
  } finally {fixture?.cleanup();}
  return 0;
}
