// Also embedded verbatim in offline dashboards. A report can be checked for
// consistency but is unsigned. Trust only records you made or independently ran.
export function validateReplay(report, decisions, evidence) {
  const fail = () => { throw new Error('Invalid Bug Replay evidence. Load the JSON created by acr replay --out.'); };
  const exact = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
  if (!exact(evidence, ['format','kind','base','fingerprint','acceptedIds','code','test','verdict','detail','trials']) ||
      evidence.format !== 'acr-observed-replay/v2' || !['json','sqlite'].includes(evidence.kind)) fail();
  if (evidence.base !== report.base || evidence.fingerprint !== report.fingerprint) {
    throw new Error('This replay belongs to a different snapshot. Run it again on the current files.');
  }
  const accepted = new Set();
  for (const file of report.files) {
    for (const part of file.hunks.length ? file.hunks : [file]) {
      if (decisions[part.id] === 'accepted') accepted.add(part.id);
    }
  }
  const { acceptedIds, trials, verdict, detail } = evidence;
  if (!accepted.size || !Array.isArray(acceptedIds) || acceptedIds.length !== accepted.size ||
      new Set(acceptedIds).size !== accepted.size || acceptedIds.some(id => !accepted.has(id))) {
    throw new Error('Your current selection differs from this replay. Run it again after changing decisions.');
  }
  for (const [item, test] of [[evidence.code, false], [evidence.test, true]]) {
    if (!exact(item, ['id','path','line','side']) || accepted.has(item.id)) fail();
    const file = report.files.find(f => f.path === item.path);
    if (!file || file.test !== test || file.kind !== 'modified' || file.unavailable || file.binary ||
        file.oldMode !== file.newMode) fail();
    const first = file.hunks.find(h => h.id === item.id)?.rows.find(r => r.type !== 'context');
    if (!first || item.line !== (first.newNo ?? first.oldNo) || item.side !== (first.newNo == null ? 'before' : 'after')) fail();
  }
  if (!['protection-lost','no-loss-shown','inconclusive'].includes(verdict) ||
      typeof detail !== 'string' || !detail.trim() || detail.length > 1024 ||
      !Array.isArray(trials) || trials.length < 1 || trials.length > 16 ||
      (verdict !== 'inconclusive' && trials.length !== 16)) fail();
  const labels = ['base','selection','code','test','both','base','code','both'];
  const edited = verdict === 'protection-lost' ? 0 : 1;
  const exits = [0,1,0,edited,0,1,1,edited];
  for (const [index, trial] of trials.entries()) {
    const group = Math.floor(index / 2);
    if (!exact(trial, ['variant','mode','exitCode','stored']) ||
        trial.variant !== labels[group] || trial.mode !== (group < 5 ? 'normal' : 'replay') ||
        !['expected','observed-error','other'].includes(trial.stored) ||
        !(trial.exitCode === null || Number.isSafeInteger(trial.exitCode))) fail();
    if (verdict !== 'inconclusive' && (trial.exitCode !== exits[group] ||
        trial.stored !== ([0,2,4].includes(group) ? 'expected' : 'observed-error'))) fail();
  }
  return evidence;
}
