import { spawnSync } from 'node:child_process';
import { TextDecoder } from 'node:util';

// A checked box is still a claim. Require stable measurements for its case ID.
export function parseTicket(text) {
  const result=[],ids=new Set();
  for (const line of text.split(/\r?\n/)) {
    const match=/^\s*[-+*]\s+\[[ xX]\]\s*(.*)$/.exec(line);
    if (!match) continue;
    const parts=/^\[([a-z0-9][a-z0-9._-]{0,63})\]\s+(.+)$/i.exec(match[1]);
    const id=parts?.[1]??null, title=(parts?.[2]??match[1]).trim();
    if (!title||title.length>320||result.length===128||id&&ids.has(id))
      throw Error('Use at most 128 nonempty ticket items with unique IDs and up to 320 characters.');
    if (id) ids.add(id);
    result.push({id,text:title});
  }
  if (!result.length) throw Error('Expected Markdown task items such as - [ ] [coupon] Apply a valid coupon.');
  return result;
}

export function allowedPaths(paths) {
  return paths.map(s=>{
    const path=s.replace(/\/$/,'');
    if (path.includes('\\')||path.includes(':')||/[\x00-\x1f*?]/.test(path)||path.split('/').some(p=>!p||p==='.'||p==='..'))
      throw Error('Use exact repository-relative paths or directories with forward slashes.');
    return path;
  });
}

export function changedFiles(root,base,commit) {
  const p=spawnSync('git',['--no-replace-objects','-c','core.fsmonitor=false','diff',
    '--no-ext-diff','--no-textconv','--no-renames','--name-only','-z',base,commit,'--'],
    {cwd:root,timeout:15000,maxBuffer:2**20,windowsHide:true,
      env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}});
  if(p.error||p.status!==0) throw Error('Could not determine the complete changed path list.');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(p.stdout).split('\0').filter(Boolean);
}

export function requirements(report,ticket,allow,files) {
  for (const [i,entry] of report.candidates.entries()) {
    if(allow.length) {
      entry.files=files[i];
      entry.outside=entry.files.filter(path=>!allow.some(p=>path===p||path.startsWith(p+'/')));
      if(entry.outside.length) report.status='failed';
    }
    entry.requirements=ticket.map(({id,text})=>{
      const matches=id&&entry.rows.some(row=>row.id===id)
        ? entry.rows.filter(r=>r.id===id||r.id.startsWith(id+'.')&&/^[0-9]+$/.test(r.id.slice(id.length+1))) : [];
      const status=!matches.length?'unverified':matches.some(r=>r.status==='failed')?'failed':
        matches.some(r=>r.status==='inconclusive')?'inconclusive':'passed';
      if (status!=='passed'&&report.status==='passed') report.status='inconclusive';
      return {id,text,status,cases:matches.map(r=>r.id)};
    });
  }
  return report;
}
