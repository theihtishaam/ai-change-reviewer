// Serialized into a single offline page. Report strings only ever become text nodes.
export function labApp({protect:p,arena:a,publicDemo}) {
  const root=document.getElementById('app');
  const make=(tag,cls,...parts)=>{
    const el=document.createElement(tag);
    if(cls) el.className=cls;
    el.append(...parts.filter(x=>x!==undefined));
    return el;
  };
  const div=(cls,...parts)=>make('div',cls,...parts);
  const txt=(s,cls)=>make('p',cls,s);
  const title=s=>make('h2','',s);
  const pill=(s,cls)=>make('span','pill '+cls,s);
  function button(label,fn,cls='',pressed) {
    const b=make('button',cls,label);
    b.addEventListener('click',fn);
    if(pressed!==undefined) b.setAttribute('aria-pressed',String(pressed));
    return b;
  }
  const save=(name,data,mime)=>{
    const url=URL.createObjectURL(new Blob([data],{type:mime}));
    const link=make('a');link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  };
  let tab=p?'protect':'arena',answer=null,blind=true,onlyDiff=!!a?.disagreements.length;
  let current=a?.smallestObserved || a?.cases[0].id;
  const order=a?.candidates.slice()||[];
  for(let i=order.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [order[i],order[j]]=[order[j],order[i]];
  }
  const label=(x,i)=>blind?'Fix '+String.fromCharCode(65+i):x.name;
  const demoHtml=publicDemo?'<!doctype html>\n'+document.documentElement.outerHTML:null;
  function protect() {
    const lost=['combined-loss','protection-lost'].includes(p.verdict);
    const reveal=!publicDemo || answer!==null;
    const result=p.variants.at(-1);
    const cards=div('grid');
    for(const v of p.variants) {
      const tone=v.fault==='caught'?'green':v.fault==='missed'?'red':'amber';
      const n=v.caughtBy.length;
      const ok=v.normal==='passed';
      const top=div('top',div('stat',make('h3','',v.label),pill(ok?'✓ Passed':v.normal,ok?'green':'amber')),
        txt(v.tests.length+' active test'+(v.tests.length===1?'':'s')+' · normal run'));
      const bottom=div('bottom');
      if(reveal) {
        const track=div('track '+tone);
        const bar=make('i','');bar.style.width=(100*n/Math.max(1,...p.variants.map(x=>x.tests.length)))+'%';track.append(bar);
        bottom.append(div('flex '+tone,div('score',v.fault==='inconclusive'?'?':String(n)),make('span','small',
          v.fault==='inconclusive'?'inconclusive':n===1?'test caught it':'tests caught it')),
          track,div('tags',v.caughtBy.join(' · ') || (v.fault==='missed'?(publicDemo?'Overcharge missed':'Fault missed'):'No reliable observation')));
      } else bottom.append(txt('Active tests','meta'),div('tags',v.tests.join(' · ') || 'None'));
      cards.append(div('tile'+(reveal&&tone==='red'?' lost':''),top,bottom));
    }
    const headline=publicDemo?(reveal?'Four green checks. One missed bug.':'Would you merge both edits?'):'Which tests still catch the bug?';
    const hero=div('',txt('Test protection   /   '+p.runs+' observations','eyebrow'),make('h1','',headline),
      txt(p.requirement+' '+(publicDemo?'Replay the checkout with the discount removed.':p.fault),'lead'));
    const decision=div('panel '+(reveal?'verdict':'question'));
    if(reveal) {
      const correct=answer===(result.fault==='caught');
      const heading=publicDemo?(correct?'You spotted the regression':'The bug slipped through'):p.verdict.replaceAll('-',' ');
      decision.append(div('',txt(heading,'eyebrow '+(lost?'red':'')),title(publicDemo?'The customer pays $36 instead of $33.':'What happened'),txt(p.detail)),
        div('',txt('Next step','eyebrow'),title(publicDemo?'Keep one check for the final total.':'Review the evidence'),
          txt(publicDemo?'Restore coupon-total or receipt-total, then rerun the combined change.':p.remedies.join(' ')||'Review the active tests below.')));
    } else {
      decision.append(title('Will the merged tests catch a $36 charge?'),div('choices',
        button('Yes, they will',()=>{answer=true;render(true)}),
        button('No, they will miss it',()=>{answer=false;render(true)},'primary')));
    }
    const more=make('details','',make('summary','','Inspect tests and revisions'));
    for(const v of p.variants) more.append(txt(v.label+' · '+(v.commit?.slice(0,12)||'No commit')+' · '+v.runs+' runs'),
      make('code','',v.tests.join(', ')||'No active tests'),txt(v.files.join(', ')));
    root.append(hero,cards,decision,more);
  }
  function arena() {
    const scores=div('grid');
    const val=x=>JSON.stringify(x);
    for(const [i,x] of order.entries()) {
      const pending=x.requirements?.some(r=>r.status!=='passed'&&r.status!=='failed');
      const tone=x.failed||x.outside?.length?'red':x.inconclusive||pending?'amber':'green';
      scores.append(div('tile',div('top',div('stat',make('h3','',label(x,i)),pill(x.inconclusive?'Uncertain':x.outside?.length?'Scope':x.failed?x.failed+' failed':pending?'Unverified':'Passed',tone)),
        div('flex',div('score '+tone,x.passed+' / '+a.cases.length),txt('cases passed','small')),
        txt(blind?'Identity hidden':(publicDemo?'Sample implementation':x.commit.slice(0,12)),'tags'))));
    }
    const head=div('',txt((publicDemo?'Checkout v1':'Requirements')+'   /   '+a.cases.length+' cases   /   2 runs per fix','eyebrow'),
      make('h1','',publicDemo?'Which fix handles every case?':'Compare fixes by behavior'),
      div('row',txt(a.disagreements.length+' inputs produced different results.'+(a.smallestObserved?' Smallest observed failure · '+a.smallestObserved:''),'lead'),
        button(blind?'Reveal names':'Hide names',()=>{blind=!blind;render(true)},'link')));
    const choices=div('caseList');
    const details=div('');
    const filter=button('Differences only',()=>{onlyDiff=!onlyDiff;fill()},'',onlyDiff);
    const fill=()=>{
      const rows=a.cases.filter(c=>!onlyDiff||a.disagreements.includes(c.id));
      if(!rows.some(x=>x.id===current)) current=rows[0]?.id;
      filter.setAttribute('aria-pressed',String(onlyDiff));
      choices.replaceChildren();
      for(const c of rows) {
        const b=button(c.id,()=>{
          current=c.id;
          for(const el of choices.children) el.setAttribute('aria-pressed',String(el===b));
          inspect();
        },'',current===c.id);
        b.append(make('span','small '+(a.disagreements.includes(c.id)?'red':'hint'),a.disagreements.includes(c.id)?'Differs':'View'));
        choices.append(b);
      }
      inspect();
    };
    function inspect() {
      const c=a.cases.find(x=>x.id===current);
      if(!c) return details.replaceChildren(txt('No observed differences. Clear the filter to inspect all cases.'));
      const outputs=div('outputs',div('green',div('meta','Expected'),make('code','',val(c.expected))));
      for(const [i,x] of order.entries()) {
        const r=x.rows.find(row=>row.id===current);
        const tone=r.status==='passed'?'green':r.status==='failed'?'red':'amber';
        outputs.append(div(tone,div('meta',label(x,i)),make('code','',r.reason||val(r.actual)),make('span','small',r.status)));
      }
      details.replaceChildren(txt('Case   /   '+c.id,'eyebrow'),title(c.requirement),make('pre','',val(c.input)),outputs);
    }
    fill();
    const aside=div('',div('row',make('h3','','Inputs'),filter),choices);
    const summary=make('details','',make('summary','','Reviewer predictions ('+a.claims.length+') and context'));
    for(const c of a.claims) {
      const i=order.findIndex(x=>x.name===c.candidate);
      summary.append(txt(c.reviewer+' · '+label(order[i],i)+' / '+c.case+' · predicted '+c.prediction+' · '+c.verdict));
    }
    if(a.shadow) summary.append(txt('Shadow Brain · '+a.shadow.task+' · '+a.shadow.status+' · historical context only'));
    for(const [i,x] of order.entries()) {
      if(x.outside?.length) summary.append(txt(label(x,i)+' · outside scope · '+x.outside.join(', '),'red'));
      for(const req of x.requirements||[]) summary.append(txt(label(x,i)+' · '+req.text+' · '+req.status));
    }
    if(!publicDemo) summary.append(txt('Overall result · '+a.status+' · '+a.runId,'tags'));
    if(!publicDemo) head.append(pill('Overall · '+a.status,a.status==='passed'?'green':a.status==='failed'?'red':'amber'));
    root.append(head,scores,div('panel inspector',aside,details),summary);
  }
  function render(focus=false) {
    const bar=make('nav','');
    for(const [id,name,report] of [['protect','Merge challenge',p],['arena','Fix arena',a]])
      if(report) bar.append(button(name,()=>{tab=id;render(true)},'',tab===id));
    const header=make('header','',div('wrap',div('brand',div('logo','✓'),'AI Change Reviewer'),bar,div('meta',publicDemo?'● Offline demo':'● Private report')));
    const main=make('main','');
    root.replaceChildren();
    if(tab==='protect') protect();else arena();
    main.append(...root.childNodes);
    const actions=div('actions');
    if(publicDemo) {
      if(answer!==null&&tab==='protect') actions.append(button('Try again',()=>{answer=null;render(true)}));
      actions.append(button('Save challenge',()=>save('merge-challenge.html',demoHtml,'text/html')));
      if(answer!==null||tab==='arena') actions.append(button('Save results',()=>{
        const lines=['# AI Change Reviewer','Offline exercise with synthetic implementations','',p.requirement,p.detail,
          ...p.variants.map(v=>'- '+v.label+' / '+v.normal+' / '+v.caughtBy.length+' tests caught the bug'),'',
          ...a.candidates.map(x=>'- '+x.name+' / '+x.passed+' of '+a.cases.length+' cases passed'),'','https://github.com/theihtishaam/ai-change-reviewer'];
        save('checkout-results.md',lines.join('\n'),'text/markdown');
      }));
    }
    const foot=make('footer','wrap',txt(publicDemo?'Synthetic checkout · No model calls · Runs offline':'Private results · May contain sensitive input and output'),actions);
    root.append(header,main,foot);
    if(focus) {const h=root.querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});}
  }
  render();
}
