// Serialized alongside Studio. All repository strings go through text nodes.
export function investigationTools({report,state,meta,call,el,btn,caption,tag,wrap,panel,row,h,hint,input,choice,table,
  open,active,persist,changed,showDialog,close,save,notify,isBusy,setBusy}) {
  const fingerprint=report.fingerprint;
  const agent=path=>meta.labels.find(x=>x.path===path)?.agent||'Unknown';
  let result,job,progress,error,stopping=false,limit='16',target='';
  const version=t=>t.omitted.length?'Without '+t.omitted.join(', '):t.mode==='base'?'Base commit':'All edits';

  // Carry fills gaps. Isolation proposes a complete replacement of decisions.
  // Neither operation overwrites a note in the current draft.
  function proposal(text,carry) {
    const prior=state.exportJSON(), next=JSON.parse(text), before=JSON.parse(prior);
    const rows=[];
    for(const [i,f] of next.files.entries()) {
      const prev=before.files[i];
      let edits=0,notes=0;
      function merge(prev,item,fileOnly=false) {
        if(prev.id!==item.id) throw Error('The review layout changed.');
        if(!fileOnly) {
          if(carry && prev.status!=='pending') item.status=prev.status;
          if(prev.status!==item.status) edits++;
        }
        if(prev.note) item.note=prev.note;
        else if(item.note) notes++;
      }
      merge(prev,f,!!f.hunks.length);
      f.hunks.forEach((item,j)=>merge(prev.hunks[j],item));
      if(f.hunks.length) f.status=f.hunks.every(x=>x.status===f.hunks[0].status)?f.hunks[0].status:'mixed';
      if(edits||notes) rows.push([f.path,prev.status,tag(f.status),edits+' edits · '+notes+' notes']);
    }
    return {prior,rows,text:JSON.stringify(next)};
  }
  function preview(text,source) {
    const draft=proposal(text,!!source);
    const warning=hint('');
    warning.setAttribute('role','alert');
    const apply=btn(source?'Continue with decisions':'Use selection',async()=>{
      apply.disabled=true;
      try {
        await persist();
        const current=await call('status');
        if(!active()||current.stamp!==meta.stamp||state.exportJSON()!==draft.prior)
          throw Error('The checkout or draft changed. Close this preview and refresh.');
        if(source) {
          const fresh=await call('carry',{fingerprint,id:source.id});
          if(fresh.text!==text) throw Error('The earlier draft changed. Preview it again.');
        }
        if(!apply.isConnected||!apply.closest('dialog[open]')) return;
        if(!active()||state.exportJSON()!==draft.prior) throw Error('The review changed. Preview it again.');
        if(state.importJSON(draft.text)) changed();
        close();open('Review');await persist();
        notify('Review updated. Use Undo to restore your previous decisions.');
      } catch(e) {
        if(!apply.isConnected||!apply.closest('dialog[open]')) throw e;
        warning.textContent=e.message;
      }
    },'primary',!draft.rows.length||!active());
    showDialog(source?'Continue an earlier review':'Preview test selection',
      hint(source?'Only pending decisions and empty notes can be filled. Rerun tests for this checkout.':
        'Replace your file and hunk decisions with this tested selection. Your notes stay in place.'),
      hint('This updates the local review only. No working files will change.'),
      draft.rows.length?table(['File','Before','After','Changes'],draft.rows):hint('No decisions or notes to update.'),
      source?.reset.length?hint('These changes need fresh review. Other hunks in the same file may still match.'):null,
      source?.reset.length?table(['File','Reason'],source.reset.map(x=>[x.path,x.reason])):null,
      warning,row(apply,btn('Cancel',close)));
  }
  async function carry(snapshot) {
    await persist();
    const data=await call('carry',{fingerprint,id:snapshot.id});
    preview(data.text,{id:snapshot.id,reset:data.reset});
  }

  let meter,activity;
  function drawProgress() {
    if(!meter) return;
    meter.max=Number(limit);
    if(progress) meter.value=progress.run;
    activity.textContent=stopping?'Stopping after the current trial…':progress?
      'Trial '+progress.run+' of up to '+limit+' · '+version(progress):'Preparing private copies…';
  }
  async function investigateNow() {
    if(isBusy()||!active()) return;
    const id=crypto.randomUUID();
    job=id;result=progress=error=null;stopping=false;
    setBusy(true);
    let polling=false;
    const timer=setInterval(async()=>{
      if(polling||job!==id) return;
      polling=true;
      try {
        const r=await call('progress',{job:id});
        if(job===id&&r.running) {
          progress=r.progress;stopping=stopping||r.stopping;drawProgress();
          if(stopping&&!r.stopping) await call('stop',{job:id});
        }
      } catch { /* The original request reports connection failures. */ }
      finally {polling=false;}
    },850);
    try {
      await persist();
      if(stopping) return;
      result=await call('isolate',{fingerprint,job:id,maxRuns:Number(limit),target:target||undefined});
    } catch(e) {error=e.message;}
    finally {clearInterval(timer);job=null;setBusy(false);}
  }
  function investigate(desk,command) {
    const field=input('Exact test name (optional)','text',target);
    field.maxLength=160;field.oninput=()=>{target=field.value;};
    const budget=choice('Maximum trials',['8','12','16','24','32','40'].map(x=>[x,x+' trials max']));
    budget.value=limit;budget.onchange=()=>{limit=budget.value;};
    const locked=isBusy()||!active();
    field.disabled=budget.disabled=locked;
    const card=panel(wrap('s-between',h('Find the edit that broke a test'),tag('File isolation')),
      hint('Repeat the base and full suite, try omitting one or two files, then restore every edit to check the failure returns. Each trial runs your trusted command.'),
      wrap('s-filters',field,budget,btn('Find regression',investigateNow,'primary',locked)));
    card.classList.add('s-search');
    if(job) {
      meter=el('progress','');meter.setAttribute('aria-label','Test trials');
      activity=hint('');activity.setAttribute('aria-live','polite');
      const stop=btn('Stop search',async()=>{
        stopping=true;stop.disabled=true;drawProgress();await call('stop',{job});
      },'s-danger',stopping);
      card.append(meter,row(activity,stop));drawProgress();
    }
    if(error) card.append(hint(error));
    if(result) {
      const {decisions,...evidence}=result;
      const confirmed=result.status==='isolated';
      const header=wrap('s-between',row(tag(confirmed?'Reproduced':result.status,confirmed?'passed':'inconclusive'),
        h(result.target||'Regression search')),caption(result.trials.length+' trials'));
      const answer=panel(header,hint(result.summary));
      if(confirmed) {
        const grid=wrap('s-grid');
        for(const omit of [true,false]) {
          const paths=report.files.filter(f=>result.omitted.includes(f.path)===omit);
          const list=panel(caption((omit?'Leave out':'Keep')+' · '+paths.length));
          for(const f of paths) list.append(row(el('b','path',f.path),tag(agent(f.path))));
          if(!paths.length) list.append(hint('No edits'));
          grid.append(list);
        }
        answer.append(grid);
        if(result.alternatives.length) answer.append(hint('Also passed once without '+result.alternatives[0].join(', ')+'. This alternative has not been confirmed.'));
        answer.append(hint('This is one passing combination. It does not establish cause or authorship. The full change still fails.'));
      }
      const actions=row();
      if(confirmed) actions.append(btn('Preview selection',()=>preview(decisions),'primary',locked));
      actions.append(btn('Export trials',()=>save('-trials.json',JSON.stringify(evidence,null,2),'application/json')));
      answer.append(actions);
      if(result.trials.length) {
        const trace=el('details','s-details',el('summary','','Trial history'),
          table(['Trial','Version','Suite','Failing tests','Time'],result.trials.map(x=>[
            String(x.run),version(x),tag(x.status,x.status),x.failed.join(', ')||'—',x.durationMs+' ms'])));
        trace.open=true;answer.append(trace);
      }
      command.before(answer);
    }
    if(job||result||error) command.before(card);
    else command.after(card);
  }
  return {carry,investigate};
}
