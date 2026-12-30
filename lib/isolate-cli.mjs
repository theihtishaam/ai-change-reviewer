import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseStrict } from './parse-strict.mjs';
import { inspectDashboard } from './review.mjs';
import { workbenchTests } from './workbench-tests.mjs';
import { isolateRegression } from './isolate.mjs';
import { studioExample } from './studio-example.mjs';

const help = [
  'acr isolate --demo [--format json]',
  'acr isolate --trust-edits [--base HEAD] [--target "exact test name"] [--max-runs 16]',
  '    [--timeout 30000] [--format text|json] [--out FILE] [--decisions FILE] -- COMMAND',
  '',
  'Runs a fixed command repeatedly in disposable copies with your user privileges.',
  'Use trusted code only. Output files must be new paths outside the checkout.',
  'Run limits are 4–40. At least 8 trials are needed for a proposal.',
  'Exit 0 for a confirmed proposal, 1 for no match, 2 for inconclusive or invalid input.',
  'A successful search does not mean the full change passed.',
].join('\n');

function outputPath(root, name) {
  if (name === undefined) return;
  const dest = resolve(name);
  const path = join(realpathSync.native(dirname(dest)), basename(dest));
  const part = relative(root, path);
  if (!(part === '..' || part.startsWith('..' + sep) || isAbsolute(part)) || existsSync(path))
    throw Error('Use a new output file outside the checkout.');
  return path;
}

const printable = s => JSON.stringify(s).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '?');
function render(result) {
  const lines = ['Regression search · ' + result.status, result.summary];
  if (result.target) lines.push('Target  ' + printable(result.target));
  for (const t of result.trials) lines.push([
    String(t.run).padStart(2), t.status.padEnd(12),
    t.omitted.length ? 'without ' + t.omitted.map(printable).join(', ') : t.mode,
    ...t.failed.map(printable),
  ].join('  '));
  if (result.decisions) lines.push('Proposed omission  ' + result.omitted.map(printable).join(', '),
    'Review this selection before applying. The full change still fails.');
  return lines.join('\n') + '\n';
}

export async function runIsolate(args) {
  const sepIndex=args.indexOf('--'), s={type:'string'}, b={type:'boolean'};
  const {values:v}=parseStrict({args:sepIndex<0?args:args.slice(0,sepIndex),options:{
    help:{...b,short:'h'}, demo:b, 'trust-edits':b, base:s, target:s, 'max-runs':s, timeout:s, out:s,
    decisions:s, format:s,
  }});
  if(v.help){console.log(help);return 0;}
  if(!['json','text'].includes(v.format??'text')) throw Error('Use --format text or json.');
  if(v.demo && (v['trust-edits']||sepIndex>=0||v.base!==undefined||v.decisions!==undefined))
    throw Error('The demo uses a temporary checkout, fixed base and command. Keep its decisions in the demo.');
  if(!v.demo&&(!v['trust-edits']||sepIndex<0||!args[sepIndex+1]))
    throw Error('Use --trust-edits and supply your trusted test command after --.');
  const cwd=realpathSync.native(process.cwd());
  const out=outputPath(cwd,v.out), decisions=outputPath(cwd,v.decisions);
  if(out && decisions && out.toLowerCase()===decisions.toLowerCase()) throw Error('Choose separate output paths.');
  const demo=v.demo?studioExample():null;
  try {
    const {root,argv}=demo?.options??{root:cwd,argv:args.slice(sepIndex+1)};
    const base=v.base??'HEAD';
    const runner=workbenchTests({root,base,argv,timeoutMs:Number(v.timeout??30000)});
    const report=inspectDashboard(root,base);
    const result=await isolateRegression({report,runner,argv,target:v.target,maxRuns:Number(v['max-runs']??16),
      onProgress:process.stderr.isTTY?({run,maxRuns,mode})=>console.error('Trial '+run+' of up to '+maxRuns+' · '+mode):undefined});
    const payload=v.format==='json'?JSON.stringify(result,null,2)+'\n':render(result);
    const create={flag:'wx',mode:0o600};
    if(out) writeFileSync(out,payload,create);
    else process.stdout.write(payload);
    if(result.decisions&&decisions) writeFileSync(decisions,result.decisions,create);
    return result.status==='isolated'?0:result.status==='not-found'?1:2;
  } finally {demo?.cleanup();}
}
