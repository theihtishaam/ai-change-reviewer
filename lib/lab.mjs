import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseStrict as parseArgs } from './parse-strict.mjs';
import { pathToFileURL } from 'node:url';
import { protectDemo } from './protect.mjs';
import { arenaDemo } from './arena-cli.mjs';
import { readData } from './arena.mjs';
import { labStyle } from './lab-style.mjs';
import { labApp } from './lab-ui.mjs';

const list=(xs,limit=4096)=>Array.isArray(xs)&&xs.length<=limit;
const str=x=>typeof x==='string';
const strings=x=>list(x)&&x.every(str);
const status=x=>['passed','failed','inconclusive'].includes(x);
function validate(p,a) {
  if(!p&&!a) throw Error('Provide a protection or arena report.');
  if(p && (p.format!=='acr-protect/v1'||!str(p.requirement)||!str(p.detail)||!str(p.fault)||!str(p.verdict)||
     !strings(p.remedies)||!Number.isSafeInteger(p.runs)||!list(p.variants,4)||!p.variants.length||
     !p.variants.every(v=>v&&str(v.label)&&(!v.commit||str(v.commit))&&strings(v.tests)&&strings(v.caughtBy)&&
       strings(v.files)&&status(v.normal)&&['caught','missed','inconclusive'].includes(v.fault))))
    throw Error('Invalid acr-protect/v1 report.');
  if(a && (a.format!=='acr-arena/v1'||!list(a.cases,128)||!a.cases.length||!a.cases.every(c=>c&&str(c.id)&&str(c.requirement))||
     !strings(a.disagreements)||!list(a.candidates,8)||!a.candidates.length||
     !a.candidates.every(x=>x&&str(x.name)&&str(x.commit)&&list(x.rows,128)&&
       (!x.outside||strings(x.outside))&&(!x.requirements||list(x.requirements)&&x.requirements.every(r=>r&&str(r.text)))&&
       x.rows.length===a.cases.length&&a.cases.every((c,i)=>c.id===x.rows[i]?.id&&status(x.rows[i].status)))||
     !list(a.claims,512)||!a.claims.every(c=>c&&a.candidates.some(x=>x.name===c.candidate))))
    throw Error('Invalid acr-arena/v1 report.');
}
const hash=s=>createHash('sha256').update(s).digest('base64');
export function labHtml({protect,arena,publicDemo=false}) {
  validate(protect,arena);
  const data=JSON.stringify({protect,arena,publicDemo}).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  const script=('('+labApp.toString()+')('+data+');').replaceAll('\r\n','\n');
  const style=labStyle.replaceAll('\r\n','\n');
  const csp="default-src 'none'; script-src 'sha256-"+hash(script)+"'; style-src 'sha256-"+hash(style)+"'; base-uri 'none'; form-action 'none'; connect-src 'none'";
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Change Reviewer · Review lab</title>'+
    '<style>'+style+'</style></head><body><div id="app"></div><noscript>Enable JavaScript to inspect the offline report.</noscript>'+
    '<script>'+script+'</script></body></html>\n';
}
export async function runLab(args) {
  const str={type:'string'};
  const {values:v}=parseArgs({args,options:{help:{type:'boolean',short:'h'},demo:{type:'boolean'},protect:str,arena:str,out:str}});
  if(v.help) {
    console.log('acr lab --demo [--out challenge.html]\nacr lab --protect proof.json [--arena arena.json] [--out private.html]\nOr load an arena report alone. Only the bundled exercise has sharing controls.');
    return 0;
  }
  if(Boolean(v.demo)===Boolean(v.protect||v.arena)) throw Error('Use --demo or supply --protect or --arena with a JSON report.');
  const read=path=>path?JSON.parse(readData(path,32*1024*1024)):undefined;
  const protect=v.demo?await protectDemo():read(v.protect);
  if(v.demo&&protect.verdict!=='combined-loss') throw Error('Could not reproduce the exercise. Run acr protect --demo to diagnose.');
  const arena=v.demo?arenaDemo():read(v.arena);
  const html=labHtml({protect,arena,publicDemo:!!v.demo});
  const file=resolve(v.out||join(tmpdir(),'acr-lab-'+Date.now()+'.html'));
  writeFileSync(file,html,{mode:0o600,flag:'wx'});
  console.log((v.demo?'Offline challenge':'Private report')+' · '+pathToFileURL(file).href);
  return 0;
}
