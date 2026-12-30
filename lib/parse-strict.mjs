import { parseArgs } from 'node:util';

// parseArgs otherwise replaces repeated single-value flags silently.
export function parseStrict(spec) {
  const parsed=parseArgs({...spec,tokens:true});
  const seen=new Set();
  for (const {kind,name,value} of parsed.tokens) {
    if(kind!=='option') continue;
    if (seen.has(name)&&!spec.options[name].multiple) throw Error('Repeated option --'+name);
    if (value!==undefined&&!value.trim()) throw Error('Missing value for --'+name);
    seen.add(name);
  }
  return parsed;
}
