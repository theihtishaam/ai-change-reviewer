import { createHash } from 'node:crypto';
import { TextDecoder, isDeepStrictEqual } from 'node:util';
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { runTrial } from './verify-runner.mjs';

const utf8 = buffer => new TextDecoder('utf-8',{fatal:true}).decode(buffer);
export function validatedJson(s) {
  return JSON.parse(s,(_,value)=>{
    if(typeof value==='number' && (!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)||Object.is(value,-0)))
      throw Error('Use finite JSON numbers, safe integers and unsigned zero, or represent exact values as strings.');
    return value;
  });
}
const key = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);
export const digest = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export function readData(file, limit = 1048576) {
  const s = lstatSync(file);
  if (!s.isFile() || s.size > limit) throw Error('Use a regular file of at most ' + limit + ' bytes.');
  return utf8(readFileSync(file));
}
export function readJson(file) {
  try { return validatedJson(readData(file)); } catch { throw Error('Expected valid UTF-8 JSON up to 1 MiB with safe numbers.'); }
}
export function pin(root, ref) {
  if (!ref || ref.length > 512 || /^-|[\s\x00-\x1f]|\.\./u.test(ref)) throw Error('Invalid Git revision.');
  const p = spawnSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', 'rev-parse',
    '--verify', '--end-of-options', ref + '^{commit}'], { cwd: root, timeout: 10000, windowsHide: true,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } });
  const sha = p.stdout?.toString().trim();
  if (p.status || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw Error('Expected a local commit.');
  return sha;
}

// The contract is operator-owned data. No scripts, commands or arbitrary expression language.
export function expandCases(spec) {
  if (spec?.format !== 'acr-cases/v1' || !Array.isArray(spec.cases) || !spec.cases.length)
    throw Error('Expected acr-cases/v1 with at least one case.');
  const cases = [], ids = new Set();
  function add(row) {
    if (ids.has(row.id)) throw Error('Duplicate case ID ' + row.id);
    ids.add(row.id);
    if (ids.size > 128 || Buffer.byteLength(JSON.stringify(row)) > 32768) throw Error('Limit is 128 cases, 32 KiB per case.');
    cases.push(row);
  }
  for (const c of spec.cases) {
    if (!isObject(c) || typeof c.id !== 'string' || !key.test(c.id) ||
        typeof c.requirement !== 'string' || !c.requirement.trim() || c.requirement.length > 320 ||
        !Object.hasOwn(c,'input') || !Object.hasOwn(c,'expected') ||
        Object.keys(c).some(k => !['id','requirement','input','expected','vary'].includes(k)))
      throw Error('Every case needs id, requirement, input and expected, and optionally vary.');
    const {id, requirement, input, expected} = c;
    add({id, requirement, input, expected});
    if (!Object.hasOwn(c, 'vary')) continue;
    if (!isObject(c.vary) || !isObject(input) || !Object.keys(c.vary).length) throw Error('Use vary on a JSON object.');
    let i = 0;
    for (const [field, domain] of Object.entries(c.vary)) {
      let values = domain;
      if (isObject(domain)) {
        const {from,to} = domain;
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from>=to ||
            !Number.isSafeInteger(to-from) || Object.keys(domain).length!==2 || !Number.isSafeInteger(input[field]))
          throw Error('Specify an increasing integer range {from,to} on an integer field.');
        const candidates = [from,from+1,from+Math.floor((to-from)/2),to-1,to,-1,0,1,input[field]-1,input[field]+1];
        values = [...new Set(candidates.filter(n=>n>=from&&n<=to))];
      }
      if (!key.test(field) || !Object.hasOwn(input, field) || !Array.isArray(values) || !values.length || values.length>128 ||
          ['constructor', 'prototype','__proto__'].includes(field)) throw Error('Vary an existing input field with a list of 1–128 values.');
      for (const value of values) {
        if (isDeepStrictEqual(value, input[field])) continue;
        const child = id + '.' + (++i);
        if (!key.test(child)) throw Error('Use a shorter base case ID for generated variants.');
        add({id:child, requirement, input:{...input, [field]:value}, expected});
      }
    }
  }
  return cases;
}

export function mergeCases(cases, history) {
  const byId = new Map(cases.map(c=>[c.id,c]));
  for (const item of history) {
    const old = byId.get(item.id);
    if (old && !isDeepStrictEqual(old,item)) throw Error('Historical case ' + item.id + ' changed. Reconcile its requirement first.');
    byId.set(item.id,item);
  }
  if (byId.size > 128) throw Error('Too many historical cases. Select at most 128 in total.');
  return [...byId.values()];
}

export function shadowSummary(data) {
  if (!isObject(data) || typeof data.task !== 'string' || !key.test(data.task) ||
      !['unseen','known-failure','known-pass','inconsistent','changed-check'].includes(data.status) ||
      !Array.isArray(data.attempts) || data.attempts.length > 64 || typeof data.cycle !== 'boolean')
    throw Error('Expected a Shadow Brain project retry --json report.');
  return {task:data.task, status:data.status, previousRuns:data.attempts.length, cycle:data.cycle};
}

export function readShadowCLI(file, task, root) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(task) || !file || !lstatSync(file).isFile())
    throw Error('Use --shadow-cli PATH_TO_CLI_JS with --task SLUG.');
  const p = spawnSync(process.execPath, ['--', file, 'project','retry','--root',root,'--task',task,'--json'],
    { cwd:root, encoding:'utf8', timeout:15000, windowsHide:true, maxBuffer:1048576 });
  if (p.status !== 0) throw Error('Could not read local Shadow Brain retry history.');
  const summary = shadowSummary(JSON.parse(p.stdout));
  if (summary.task !== task) throw Error('Unexpected Shadow Brain task.');
  return summary;
}

export async function measure(root, candidate, inputs, command, timeoutMs) {
  const result = await runTrial(root, candidate.commit, candidate.patch || '', command, timeoutMs,
    (cwd, env, argv, timeout) => {
      const child = spawnSync(argv[0], argv.slice(1), {cwd, env, windowsHide:true, shell:false, timeout,
        killSignal:'SIGKILL', input:JSON.stringify(inputs), maxBuffer:1048576});
      if (child.error || child.signal || child.status !== 0)
        return {status:'unresolved', reason:'Runner failed, timed out or exceeded its output limit.'};
      try {
        const output = validatedJson(utf8(child.stdout));
        if (Array.isArray(output) && output.length === inputs.length && output.every(v=>Buffer.byteLength(JSON.stringify(v)) <= 32768))
          return {status:'passed',output};
      } catch { /* Do not expose child logs. */ }
      return {status:'unresolved',reason:'Expected exactly one JSON output per input.'};
    });
  return result.output || {error:result.reason || 'No reliable output.'};
}

export function summarize(cases, candidates, observations, claims = [], runnerDigest = null) {
  if (!candidates.length || candidates.length > 8 ||
      candidates.some(c => typeof c.name !== 'string' || !key.test(c.name)) ||
      new Set(candidates.map(c=>c.name.toLowerCase())).size !== candidates.length)
    throw Error('Supply 1–8 distinct candidate labels, up to 64 letters, digits, dots, hyphens or underscores.');
  const outputs = candidates.map(({name,commit,patch}, index)=>{
    const [a,b] = observations[index];
    const rows = cases.map((c,i)=>{
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== cases.length || b.length !== cases.length)
        return {id:c.id, status:'inconclusive',reason:a?.error || b?.error || 'Missing observation.'};
      if (!isDeepStrictEqual(a[i],b[i])) return {id:c.id, status:'inconclusive',reason:'Results differed between runs.'};
      return {id:c.id, status:isDeepStrictEqual(a[i],c.expected)?'passed':'failed', actual:a[i]};
    });
    return {name,commit, ...(patch && {patchDigest:digest(patch)}), rows,
      passed:rows.filter(x=>x.status==='passed').length,failed:rows.filter(x=>x.status==='failed').length,
      inconclusive:rows.filter(x=>x.status==='inconclusive').length};
  });
  const runId = digest([cases, runnerDigest, outputs.map(({name,commit,patchDigest})=>[name,commit,patchDigest])]);
  if (!Array.isArray(claims) || claims.length>512) throw Error('Expected an array of at most 512 claims.');
  const decisions = claims.map(c=>{
    const agent = outputs.find(a=>a.name===c?.candidate);
    const row = agent?.rows.find(r=>r.id===c.case);
    if (!row || !['passed','failed'].includes(c.prediction) || typeof c.reviewer!=='string' || !key.test(c.reviewer) ||
      (Object.hasOwn(c,'runId') && c.runId!==runId)) throw Error('Stale or invalid reviewer claim. Check candidate, reviewer, case, prediction and runId.');
    return {reviewer:c.reviewer, candidate:c.candidate, case:c.case, prediction:c.prediction,
      verdict:row.status==='inconclusive'?'inconclusive':row.status===c.prediction?'confirmed':'contradicted'};
  });
  const violations = [], disagreements = [];
  for (let i=0;i<cases.length;i++) {
    const stable = outputs.map(x=>x.rows[i]).filter(r=>r.status!=='inconclusive');
    if (stable.some(r=>r.status==='failed')) violations.push(cases[i]);
    if (stable.some(r=>!isDeepStrictEqual(r.actual,stable[0].actual))) disagreements.push(cases[i].id);
  }
  violations.sort((a,b)=>Buffer.byteLength(JSON.stringify(a.input))-Buffer.byteLength(JSON.stringify(b.input)));
  return {format:'acr-arena/v1',runId, cases, candidates:outputs, claims:decisions, disagreements,
    smallestObserved:violations[0]?.id ?? null, regressionCases:violations,
    status:outputs.some(x=>x.inconclusive)?'inconclusive':violations.length?'failed':'passed'};
}
