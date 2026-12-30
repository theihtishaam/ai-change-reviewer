// Only serialized for the authenticated local dashboard. Do not evaluate repository text.
export async function studioBootstrap(ui,investigationTools,client,...helpers) {
  const [key,id]=location.hash.slice(1).split('.');
  history.replaceState(null,'','/');
  const call=async(route,args={})=>{
    const res=await fetch('/'+route,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},
      body:JSON.stringify(args),credentials:'omit',cache:'no-store',redirect:'error'});
    const body=await res.json();
    if(!res.ok) throw Error(body.error||'Open the complete private URL printed by the terminal.');
    return body;
  };
  try {
    if(!/^[A-Za-z0-9_-]{43}$/.test(key)) throw Error('Open the complete private URL printed by the terminal.');
    const {report,meta}=await call('open',id?{id}:{});
    const reload=next=>{history.replaceState(null,'','/#'+key+(next?'.'+next:''));location.reload();};
    client(report,...helpers,{install:ctx=>ui({...ctx,meta,call,reload,investigationTools})});
  } catch(e) {
    const p=document.createElement('p');p.textContent=e.message;
    const link=document.createElement('a');link.href='/#'+key;link.textContent='Open current checkout';
    link.onclick=e=>{e.preventDefault();history.replaceState(null,'','/#'+key);location.reload();};
    document.body.replaceChildren(p,link);
  }
}

export function studioUI({report,state,meta,call,reload,el,span,row,save,notify,showDialog,close,refresh,saved,select,agents,changed,investigationTools}) {
  const $=x=>document.getElementById(x);
  const workspace=document.querySelector('.workspace');
  const wrap=(name,...items)=>el('div',name,...items);
  const hint=s=>el('p','s-hint',s);
  const tag=(s,cls='')=>span('s-tag '+cls,String(s));
  const caption=s=>span('s-cap',s);
  const panel=(...items)=>wrap('s-card',...items);
  const h=s=>el('h2','',s);
  const date=s=>new Date(s).toISOString().slice(0,19).replace('T',' ')+' UTC';
  function btn(s,fn,cls='',disabled=false) {
    const b=el('button',cls,s);
    b.type='button';b.disabled=disabled;
    b.onclick=async()=>{try{await fn();}catch(e){notify(e.message);}};
    return b;
  }
  const input=(label,type='text',value='')=>{
    const n=el('input','s-input');
    n.type=type;n.placeholder=label;n.value=value;n.setAttribute('aria-label',label);return n;
  };
  function choice(label,list) {
    const n=el('select','s-input');n.setAttribute('aria-label',label);
    for(const [value,text] of list) n.add(new Option(text,value));return n;
  }
  const link=el('div','s-nav');
  const banner=span('s-status','');
  const note=span('s-save','');
  const desk=el('section','s-view');
  desk.hidden=true;
  desk.setAttribute('aria-label','Review workspace');
  workspace.before(link,desk);
  document.querySelector('.environment').textContent=meta.demo?'Example project':meta.project;
  document.body.classList.add('studio');
  const opt=el('option','','Ignored versions');opt.value='ignored';$('filter').append(opt);
  let page='Review',stale=false,testing=false,rev=0,binding='',ys=0;
  let initial=state.exportJSON(),pending=Promise.resolve(),saveTimer;
  const fp=report.fingerprint;
  const active=()=>!meta.historical&&!stale;
  const which=p=>meta.files.find(x=>x.path===p);
  const ignored=p=>!!which(p)?.ignored;
  async function persist() {
    clearTimeout(saveTimer);
    pending=pending.then(async()=>{
      const text=state.exportJSON();
      if(text===initial) {saved();return;}
      note.textContent='Saving…';
      const res=await call('save',{id:meta.id,fingerprint:fp,version:meta.version,text});
      initial=text;meta.version=res.version;
      if(text===state.exportJSON()){saved();note.textContent='Saved locally';}
    });
    try{await pending;}catch(e){pending=Promise.resolve();note.textContent='Unsaved · export review';throw e;}
  }
  const navigate=async id=>{if(testing) throw Error('Wait for tests to finish or stop the search.');await persist();reload(id);};
  const live=()=>meta.results.find(r=>!r.omission&&!r.stale&&r.fingerprint===fp&&r.commandDigest===meta.test?.commandDigest&&
    (!r.binding||r.binding===binding));
  function nav() {
    link.replaceChildren();
    for(const name of ['Review','Tests','History','Activity']) {
      const text=name==='Review'?name+' · '+report.files.length:name;
      const b=btn(text,()=>open(name),'s-tab');
      b.setAttribute('aria-pressed',String(page===name));link.append(b);
    }
    const current=active()&&live();
    if(current) link.append(tag(current.mode+' · '+current.status,current.status));
    else if(meta.results.length) link.append(tag('Past results only','inconclusive'));
    if(meta.demo) link.append(tag('Synthetic agents'));
    banner.textContent=meta.historical?'Past snapshot':stale?'Checkout changed':'Watching';
    banner.classList.toggle('s-warn',stale||meta.historical);
    link.append(span('spacer'),note,banner,btn(meta.historical||stale?'Open latest':'Refresh',()=>navigate(),'s-refresh',testing));
    for(const b of $('headerActions').children) b.disabled=page!=='Review'||(b.title==='Export patch'&&!state.summary().acceptedChanges);
  }
  function sync() {
    const text=state.exportJSON();
    if(text!==initial) {
      note.textContent='Unsaved';clearTimeout(saveTimer);
      saveTimer=setTimeout(()=>persist().catch(e=>notify(e.message)),450);
    } else note.textContent=meta.version?'Saved locally':'';
    const key=++ys;
    const items=JSON.parse(text).files.map(f=>[f.id,f.status,f.hunks.map(h=>[h.id,h.status])]);
    binding='';nav();
    crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(items))).then(bytes=>{
      if(key!==ys) return;
      binding=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      nav();
    });
  }
  function file(location,f) {
    const who=meta.labels.find(x=>x.path===f.path);
    const label=btn(who?.agent||'Unknown agent',()=>{
      const field=input('Agent name','text',who?.agent||'');field.maxLength=64;
      showDialog('Attribute this file version',hint(f.path),hint('A manual label records your assessment. Leave blank to mark unknown.'),
        field,btn('Save label',async()=>{
          meta.labels=await call('label',{path:f.path,fingerprint:fp,agent:field.value.trim()});close();refresh();
        },'primary'));
    },'s-chip',!active());
    label.title=(who?.source||'unknown')+(who?.at?' · '+date(who.at):'')+' · Change attribution';
    location.append(label,btn(ignored(f.path)?'Unignore':'Ignore',async()=>{
      meta.files=await call('ignore',{fingerprint:fp,path:f.path,ignored:!ignored(f.path)});refresh();
      notify(ignored(f.path)?'Hidden from Needs review for this version. Existing decisions are unchanged.':'Shown in Needs review.');
    },'s-chip',!active()));
    const item=which(f.path);
    const revert=btn('Revert file',()=>preview(f.path,'base'),'s-chip s-danger',!active()||!meta.enableRestore||!item?.canRestore);
    revert.title=!meta.enableRestore?'Start with --enable-restore':item?.reason||'Preview the base version';
    location.append(revert);
  }
  async function preview(path,id) {
    await persist();
    const r=await call('preview',{path,id,fingerprint:fp});
    const version=(name,text)=>wrap('s-side',caption(name),el('pre','s-code',text===null?'File absent':text===''?'Empty file':text));
    const field=input('Type the exact file path');
    const go=btn('Confirm '+r.action,async()=>{
      go.disabled=true;
      try {
        await call('restore',{id,path,fingerprint:fp,token:r.token,confirm:field.value});
        saved();reload();
      } catch(e){close();throw e;}
    },'negative',true);
    field.oninput=()=>{go.disabled=field.value!==path;};
    showDialog('Preview file restore',el('b','path',path),hint('Only this working file will change. The Git index stays untouched. A backup is kept in History.'),
      wrap('s-columns',version('Current file',r.before),version('After restore',r.after)),
      hint('Type the exact path above to confirm '+r.action+'.'),field,row(go,btn('Cancel',close)));
  }
  const tools=investigationTools({report,state,meta,call,el,btn,caption,tag,wrap,panel,row,h,hint,input,choice,table,
    open,active,persist,changed,showDialog,close,save,notify,isBusy:()=>testing,
    setBusy:value=>{testing=value;nav();if(page==='Tests')showTests();}});
  function showTests() {
    const run=active()&&live();
    const card=panel(caption('Test command'),h(meta.test?meta.test.executable+' · '+meta.test.commandDigest.slice(0,12):'Tests are disabled in this session'),
      hint(meta.test?'Runs the fixed terminal command in temporary copies using your account. No installed modules are copied.':
        'Start with acr studio --trust-edits -- node --test --test-reporter=tap to enable a trusted command.'));
    const buttons=row();
    const accepted=state.summary().acceptedChanges;
    for(const [mode,label] of [['compare','Compare three versions'],['accepted','Test accepted'],['current','Test all edits'],['base','Test base']]) {
      buttons.append(btn(label,async()=>{
        if(testing)return;
        await persist();testing=true;showTests();
        try {
          const request={fingerprint:fp,mode};
          if(['accepted','compare'].includes(mode)) request.decisions=state.exportJSON();
          const result=await call('test',request);
          meta.results.unshift(result);
          if(result.stale) stale=true;
        } finally { testing=false;nav();if(page==='Tests') showTests(); }
      },mode==='compare'?'primary':'',!active()||!meta.test||testing||(!accepted&&['accepted','compare'].includes(mode))));
    }
    card.append(buttons,hint(testing?'Testing in progress…':!active()?'Open the latest checkout to test.':
      !accepted?'Accept at least one edit to compare your selection with the base and full change.':
        accepted+' accepted change(s). Skipped and missing tests are tracked separately.'));
    desk.replaceChildren(heading('Test results','Check what you kept against the base and the complete change.'),card);
    const names=[...new Set(meta.labels.filter(x=>x.agent).map(x=>x.agent))];
    const groups=names.filter(name=>meta.labels.some(x=>x.agent!==name));
    if(groups.length) {
      const box=wrap('s-filters');
      const pick=choice('Omit group',groups.map(k=>[k,k]));
      const files=hint('');
      pick.onchange=()=>{files.textContent='Omit · '+meta.labels.filter(x=>x.agent===pick.value).map(x=>x.path).join(', ');};
      pick.onchange();
      box.append(pick,btn('Test without these files',async()=>{
        if(testing) return;
        await persist();testing=true;showTests();
        try{
          const r=await call('without',{agent:pick.value,fingerprint:fp});
          meta.results.unshift(r);
          if(r.stale) stale=true;
        }finally {testing=false;nav();if(page==='Tests')showTests();}
      },'',!active()||!meta.test||testing));
      card.append(h('What if we leave one agent’s files out?'),box,files,
        hint('Replays the full change minus this group in a temporary copy. Your decisions stay intact. Labels may include other people’s edits.'));
    }
    if(meta.test) tools.investigate(desk,card);
    const latest=meta.results[0];
    if(active()&&latest?.omission&&!latest.stale&&latest.fingerprint===fp&&latest.commandDigest===meta.test?.commandDigest)
      renderRun(latest,desk);
    if(run) renderRun(run,desk);
    else if(!latest?.omission||!active()||latest.fingerprint!==fp||latest.commandDigest!==meta.test?.commandDigest||latest.stale) desk.append(panel(h(meta.results.length?'Previous results do not verify this selection':'No matching test run yet'),hint('A different checkout, command or selection requires a new run.')));
    if(meta.results.length) {
      const list=panel(h('Recent runs'));
      for(const r of meta.results.slice(0,12)) {
        const details=el('details','s-details',el('summary','',date(r.at)+' · '+(r.omission?'Without '+r.omission.agent:r.mode)+' · '+r.status+' · '+r.fingerprint.slice(0,10)+(r===run?' · current':' · previous')));
        details.ontoggle=()=>{if(details.open&&details.children.length===1) renderRun(r,details);};
        list.append(details);
      }
      desk.append(list);
    }
  }
  function renderRun(r,dest) {
    const card=panel(r.omission?h('Without '+r.omission.agent+' · '+r.omission.paths.join(', ')):null,
      row(tag(r.status,r.status),h(r.omission?r.summary.replace(/selected changes|selection/gi,'comparison group'):r.summary)),hint(date(r.at)+' · '+r.fingerprint.slice(0,12)+' · command '+r.commandDigest.slice(0,12)),
      btn('Export test report',()=>save('-tests.json',JSON.stringify(r,null,2),'application/json')));
    const grid=wrap('s-grid');
    for(const run of r.runs) {
      const c=run.counts;
      const unit=panel(row(caption(({base:'Base commit',current:'All edits',accepted:r.omission?'Without '+r.omission.agent:'Accepted edits'})[run.mode]),tag(run.status,run.status)),
        el('div','s-number',c?c.passed+' / '+c.total:'—'),hint(c?c.failed+' failed · '+c.skipped+' skipped':'No reliable test counts'),
        hint(run.durationMs+' ms · exit '+(run.exitCode??'unknown')+' · '+run.selectedFiles+' changed files'));
      if(run.reason) unit.append(hint(run.reason));
      if(run.tests?.length) {
        const d=el('details','s-details',el('summary','','Test cases'+(run.truncated?' · limited view':'')));
        for(const t of run.tests) d.append(row(tag(t.status,t.status),span('path',t.name)));
        unit.append(d);
      }
      grid.append(unit);
    }
    card.append(grid);
    if(r.changes.length) card.append(table(['Test outcomes','Base','All edits',r.omission?'Without '+r.omission.agent:'Accepted'],r.changes.map(x=>[x.name,...['base','current','accepted'].map(k=>tag(x[k],x[k]))])));
    dest.append(card);
  }
  const heading=(t,desc)=>wrap('s-heading',el('h1','',t),hint(desc));
  function table(labels,rows) {
    const tr=(arr,cell)=>el('tr','',...arr.map(v=>el(cell,'',v??'—')));
    return wrap('s-scroll',el('table','s-table',el('thead','',tr(labels,'th')),el('tbody','',...rows.map(r=>tr(r,'td')))));
  }
  async function showHistory(generation) {
    const snapshots=await call('history');
    if(generation!==rev) return;
    desk.replaceChildren(heading('Review history','Open a saved diff or restore one file after preview. Snapshots remain on this device.'));
    const last=meta.lastRestore;
    if(last?.fingerprint===fp&&active()&&meta.enableRestore)
      desk.append(panel(h('Last restore · '+last.path),hint(date(last.at)),btn('Undo restore',()=>preview(last.path,last.backupId),'primary')));
    if(!meta.enableRestore) desk.append(hint('Restore is off. Start with --enable-restore to allow individual file restores.'));
    const grid=panel(h('Saved snapshots'));
    for(const [index,s] of snapshots.entries()) {
      const group=el('details','s-details',el('summary','',date(s.at)+' · '+s.files.length+' files · '+s.fingerprint.slice(0,10)+
        (s.id===meta.id?' · viewing':'')+(index===0?' · latest':'')));
      group.open=index===0||index===1;
      group.append(row(tag(s.verdict),span('s-hint','Base '+s.base.slice(0,10)),
        btn('Open review',()=>navigate(index===0?undefined:s.id),'',testing||s.id===meta.id)));
      if(s.hasDraft&&s.fingerprint!==fp&&s.base===report.base&&active())
        group.append(btn('Continue review',()=>tools.carry(s),'primary',testing));
      const list=s.files.map(f=>[f.path,f.kind+(f.ignored?' · ignored':''),f.canRestore?
        btn('Preview restore',()=>preview(f.path,s.id),'',!active()||!meta.enableRestore||s.base!==report.base||s.fingerprint===fp):f.reason]);
      if(list.length) group.append(table(['File','Status','Recovery'],list));
      grid.append(group);
    }
    desk.append(grid,panel(h('Local storage'),hint('Retains up to 20 snapshots or 128 MiB, 10,000 file observations, 48 test reports and 30 reviews, subject to storage limits. Clearing removes these records and immediately captures the open checkout.'),
      btn('Clear local history',()=>{
        const field=input('Type CLEAR');
        const go=btn('Clear history',async()=>{
          await persist();await call('clear',{fingerprint:fp,confirm:field.value});saved();reload();
        },'negative',true);
        field.oninput=()=>{go.disabled=field.value!=='CLEAR';};
        showDialog('Remove all recovery snapshots?',hint('This permanently removes local backups, review decisions, ignores, activity and saved test results for this checkout. Type CLEAR to continue.'),field,go);
      },'s-danger',!active()||testing)));
  }
  function showActivity(generation) {
    const from=input('Start date','date'),to=input('End date','date'),agent=input('Agent name'),path=input('Filter paths');
    const source=choice('Record source',[['all','All evidence'],['git','Git commits'],['local','Local sessions']]);
    const results=wrap('s-results');
    const field=(name,node)=>el('label','s-label',caption(name),node);
    let step=0;
    const filter=()=>({from:from.value,to:to.value,agent:agent.value.trim(),path:path.value,scope:source.value});
    async function load(filters) {
      const serial=++step;
      results.replaceChildren(hint('Reading file changes…'));
      const data=await call('activity',filters);
      if(rev!==generation||serial!==step) return;
      const exports=row();
      for(const format of ['markdown','csv','json']) exports.append(btn(format==='markdown'?'Markdown':format.toUpperCase(),async()=>{
        const out=await call('activity',{...filters,format});
        save('-activity.'+(format==='markdown'?'md':format),out.content,'text/plain;charset=utf-8');
      }));
      const bar=wrap('s-between',h(data.distinctFiles+' distinct files · '+data.rows.length+' records'),exports);
      results.replaceChildren(bar);
      if(data.omittedOlderLocal||data.commitLimitReached) results.append(hint('Limited history. Narrow the dates or consult earlier exports.'));
      const grid=wrap('s-grid');
      for(const a of data.agents.slice(0,32)) grid.append(panel(caption(a.agent==='(unknown)'?'Unattributed':'Declared agent'),
        h(a.agent),el('div','s-number',a.files+' files'),hint(a.commits+' commits · '+a.localEvents+' local observations'),
        hint(Object.entries(a.kinds).map(([k,v])=>k+' '+v).join(' · ')),
        btn('Filter',()=>{agent.value=a.agent;return load(filter());})));
      results.append(grid,hint(data.notice));
      if(data.rows.length>400) results.append(hint('Showing the latest 400 records. Export for the full filtered set.'));
      if(data.rows.length) results.append(table(['Time (UTC)','Path','Change','Agent','Evidence','Git author','Lines + / −','Reference'],
        data.rows.slice(0,400).map(x=>[date(x.at).slice(0,19),x.path,x.kind,x.agent||'Unknown',tag(x.source),x.author,
          x.added==null?'—':x.added+' / '+x.removed,x.id.slice(0,10)])));
    }
    desk.replaceChildren(heading('Activity by agent','Select inclusive UTC dates. A session label describes when a change was observed. It cannot prove authorship.'),
      panel(wrap('s-filters',field('From',from),field('Through',to),field('Agent',agent),field('Path',path),field('Evidence',source),
        btn('Apply filters',()=>load(filter()),'primary'))),results);
    return load(filter());
  }
  function open(next) {
    page=next;
    const generation=++rev;
    $('sidebar').classList.remove('open');
    workspace.hidden=page!=='Review';desk.hidden=!workspace.hidden;
    desk.replaceChildren();desk.scrollTop=0;
    nav();
    if(page==='Tests') showTests();
    if(page==='Activity') return showActivity(generation);
    if(page==='History') return showHistory(generation);
  }
  let checking=false;
  setInterval(async()=>{
    if(checking||document.hidden||meta.historical||stale) return;
    checking=true;
    try {
      const r=await call('status');
      if(r.stamp!==meta.stamp) {
        stale=true;nav();
        if(page==='Tests') showTests();
        notify('Checkout changed. Your review stays on the original snapshot.');
      }
    } catch {banner.textContent='Connection lost';}
    finally { checking=false; }
  },4500);
  if(meta.lastRestore?.fingerprint===fp&&!meta.historical) note.textContent='Recovery available in History';
  return {file,sync,ignored,away:()=>page!=='Review'};
}
