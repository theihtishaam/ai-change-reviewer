// Imported JSON is evidence supplied by the reviewer. It is neither a signed
// attestation nor a source of runnable commands. Never infer a passing result
// for the accepted edits from a different trial.
export function verificationData(report, decisions, raw) {
  const ids = new Set();
  const accepted = new Set();
  for (const f of report.files) {
    if (f.unavailable) continue;
    for (const part of f.hunks.length ? f.hunks : [f]) {
      ids.add(part.id);
      if (decisions[part.id] === 'accepted') accepted.add(part.id);
    }
  }
  const invalid = () => new Error('Invalid verification. Load the JSON created by acr verify --out.');
  const unique = list => Array.isArray(list) && list.length <= ids.size &&
    list.every(id => ids.has(id)) && new Set(list).size === list.length;
  const same = (list, expected) => unique(list) && list.length === expected.size && list.every(id => expected.has(id));
  const validStatus = value => ['passed', 'failed', 'unresolved'].includes(value);
  let data;
  try { data = JSON.parse(raw); } catch { throw invalid(); }
  if (data?.format !== 'acr-verification/v1') throw invalid();
  if (data.fingerprint !== report.fingerprint || data.base !== report.base) {
    throw new Error('This verification belongs to a different snapshot.');
  }
  if (!accepted.size || !same(data.acceptedIds, accepted)) {
    throw new Error('The verified changes differ from your current selection. Verify the selection again.');
  }
  if (!validStatus(data.status) || !Array.isArray(data.trials) || !data.trials.length || data.trials.length > 32 ||
      !unique(data.suggestedIds) || typeof data.detail !== 'string' || data.detail.length > 4096) throw invalid();
  for (const t of data.trials) {
    if (!['selection', 'full', 'candidate', 'confirmation'].includes(t?.kind) ||
        !validStatus(t.status) || !unique(t.ids) || t.ids.some(id => accepted.has(id)) ||
        !Number.isFinite(t.durationMs) || t.durationMs < 0 ||
        !(t.exitCode === null || Number.isInteger(t.exitCode)) ||
        (t.status === 'passed' && t.exitCode !== 0) ||
        (t.status === 'failed' && !t.exitCode) ||
        (t.reason != null && (typeof t.reason !== 'string' || t.reason.length > 2048))) throw invalid();
  }
  const [first] = data.trials;
  if (first.kind !== 'selection' || first.ids.length ||
      (data.status !== 'unresolved' && first.status !== data.status)) throw invalid();
  if (data.suggestedIds.length) {
    const proposed = new Set(data.suggestedIds);
    const passes = t => same(t.ids, proposed) && t.status === 'passed';
    if (data.status !== 'failed' ||
        !data.trials.some(t => ['candidate', 'full'].includes(t.kind) && passes(t)) ||
        !data.trials.some(t => t.kind === 'confirmation' && passes(t))) throw invalid();
  }
  return data;
}
