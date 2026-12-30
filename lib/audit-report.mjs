// Fail closed on unsupported output. Treat every test name as private data.
function requireReport(condition) {
  if (!condition) throw Error('Incomplete or unsupported test report. Use flat TAP 13, JUnit XML or TRX.');
}

function parseTap(input) {
  const tests = [];
  let plan, diagnostic = false;
  const summary = new Map();
  for (const line of input.split(/\r?\n/)) {
    const stat = /^# (tests|pass|fail|skipped|todo|cancelled) (\d+)$/.exec(line);
    if (stat) { requireReport(!summary.has(stat[1])); summary.set(stat[1], Number(stat[2])); }
    if (!line.trim() || /^#|^TAP version 13$/.test(line)) continue;
    if (diagnostic) {
      if (/^  \.\.\.$/.test(line)) diagnostic = false;
      else requireReport(/^  /.test(line));
      continue;
    }
    if (line === '  ---') { diagnostic = true; continue; }
    const range = /^1\.\.(\d+)(?:\s+#.*)?$/.exec(line);
    if (range) {
      requireReport(plan === undefined);
      plan = Number(range[1]);
      continue;
    }
    const row = /^(not ok|ok) (\d+) - (.+?)(?:\s+#\s*(skip|todo)\b.*)?$/i.exec(line);
    requireReport(row && Number(row[2]) === tests.length + 1);
    const id = row[3].trim();
    // Node can count an empty file as a successful test.
    requireReport(!/\.[cm]?[jt]sx?$/i.test(id));
    tests.push({ id, status: row[4] ? 'skipped' : row[1].toLowerCase() === 'ok' ? 'passed' : 'failed' });
  }
  requireReport(!diagnostic && plan === tests.length);
  const counts = tally(tests);
  for (const [key, expected] of [['tests',counts.total], ['pass',counts.passed], ['fail',counts.failed], ['cancelled',0]]) {
    if (summary.has(key)) requireReport(summary.get(key) === expected);
  }
  if (summary.has('skipped')) requireReport(summary.get('skipped') + (summary.get('todo') ?? 0) === counts.skipped);
  return tests;
}

function entities(value) {
  const names = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' };
  requireReport(!/&(?!(?:amp|apos|gt|lt|quot|#\d+|#x[\da-fA-F]+);)/.test(value));
  return value.replace(/&([^;]+);/g, (_, name) => {
    if (Object.hasOwn(names, name)) return names[name];
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    requireReport(Number.isInteger(code) && code > 0 && code <= 0x10ffff);
    return String.fromCodePoint(code);
  });
}

// A bounded, non-resolving reader for test report elements. Never expand DTDs,
// load external entities or interpret reporter text as markup.
function parseXml(input) {
  const tests = [], stack = [];
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml\s[^?]*\?>|<\/?[a-zA-Z_][\w.:-]*(?:[^<>"']|"[^"<]*"|'[^'<]*')*>|[^<]+/gy;
  const attr = /\s+([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  let root, i = 0, inCase, summary, trxFailed = false, failed = 0, skipped = 0;
  const local = name => name.split(':').at(-1);
  const close = tag => {
    const node = stack.pop();
    requireReport(node?.tag === tag);
    if (node === inCase) {
      if (node.test.status === 'failed') failed++;
      if (node.test.status === 'skipped') skipped++;
      inCase = null;
    }
    if (node.counts) {
      const c = node.counts;
      if (c.failures !== undefined || c.errors !== undefined) requireReport(Number(c.failures ?? 0) + Number(c.errors ?? 0) === failed - node.failed);
      if (c.skipped !== undefined || c.disabled !== undefined) requireReport(Number(c.skipped ?? 0) + Number(c.disabled ?? 0) === skipped - node.skipped);
    }
    if (node.total !== undefined) requireReport(node.total === tests.length - node.start);
  };
  while (i < input.length) {
    const part = token.exec(input)?.[0];
    requireReport(part);
    i = token.lastIndex;
    if (part.startsWith('<!--') || part.startsWith('<?xml')) continue;
    if (part.startsWith('<![CDATA[') || part[0] !== '<') {
      requireReport(stack.length || !part.trim());
      continue;
    }
    const tag = /^<\/?([\w.:-]+)/.exec(part)[1];
    if (part.startsWith('</')) {
      requireReport(/^<\/[\w.:-]+\s*>$/.test(part));
      close(tag);
      continue;
    }
    const name = local(tag), values = Object.create(null);
    let offset = 1 + tag.length;
    while (offset < part.length) {
      attr.lastIndex = offset;
      const match = attr.exec(part);
      if (!match) break;
      requireReport(!Object.hasOwn(values, match[1]));
      values[match[1]] = entities(match[2] ?? match[3]);
      offset = attr.lastIndex;
    }
    requireReport(/^\s*\/?>$/.test(part.slice(offset)) && stack.length < 128);
    if (!stack.length) {
      requireReport(!root && ['TestRun', 'testsuites', 'testsuite'].includes(name));
      root = name;
    }
    const node = { tag, start: tests.length };
    if (root === 'TestRun') {
      if (name === 'UnitTestResult') {
        const { testName: id, outcome } = values;
        requireReport(id && outcome && stack.some(s => local(s.tag) === 'Results'));
        tests.push({ id, status: outcome === 'Passed' ? 'passed' :
          ['NotExecuted', 'Skipped', 'Pending', 'Inconclusive'].includes(outcome) ? 'skipped' : 'failed' });
      }
      if (name === 'Counters') summary = values;
      if (name === 'ResultSummary' && values.outcome === 'Failed') trxFailed = true;
      if (name === 'ResultSummary') requireReport(!values.outcome || ['Completed','Passed','Failed'].includes(values.outcome));
    } else if (name === 'testsuite' || name === 'testsuites') {
      requireReport(!inCase);
      if (values.tests !== undefined) {
        requireReport(/^\d+$/.test(values.tests));
        node.total = Number(values.tests);
      }
      node.suite = values.name;
      node.counts = values;
      node.failed = failed;
      node.skipped = skipped;
    } else if (name === 'testcase') {
      requireReport(!inCase && values.name && stack.at(-1)?.counts);
      const scope = values.classname || stack.at(-1).suite;
      requireReport(scope !== 'test' || !/\.[cm]?[jt]sx?$/i.test(values.name));
      let status = 'passed';
      if (/^(?:disabled|ignored|notrun|skipped|pending)$/i.test(values.status || '')) status = 'skipped';
      else if (values.status && !/^(?:run|passed|success)$/i.test(values.status)) status = 'failed';
      inCase = node;
      node.test = { id: scope ? scope + ' :: ' + values.name : values.name, status };
      tests.push(node.test);
    } else if (['failure', 'error', 'skipped'].includes(name)) {
      requireReport(inCase);
      if (inCase.test.status !== 'failed') inCase.test.status = name === 'skipped' ? 'skipped' : 'failed';
    }
    stack.push(node);
    if (part.endsWith('/>')) close(tag);
  }
  requireReport(!stack.length && root);
  if (trxFailed) requireReport(tests.some(t => t.status === 'failed'));
  if (summary) {
    for (const [field, expected] of [['total', tests.length], ['passed', tests.filter(t => t.status === 'passed').length], ['failed', tests.filter(t => t.status === 'failed').length]]) {
      if (summary[field] !== undefined) requireReport(Number(summary[field]) === expected);
    }
  }
  return tests;
}

export function tally(tests) {
  const counts = { total: tests.length, passed: 0, skipped: 0, failed: 0 };
  const ids = new Set();
  for (const { id, status } of tests) {
    requireReport(typeof id === 'string' && id.trim() && id.length <= 1024 &&
      !/[\p{Cc}\p{Cf}]/u.test(id) && !ids.has(id) && ['passed','skipped','failed'].includes(status));
    ids.add(id);
    counts[status]++;
  }
  return counts;
}

export function parseReport(buffer) {
  requireReport(buffer.length <= 8 * 1024 * 1024);
  const input = new TextDecoder('utf-8', { fatal: true }).decode(buffer).trim();
  requireReport(input.length);
  const tests = input.startsWith('<') ? parseXml(input) : parseTap(input);
  requireReport(tests.length <= 50000);
  tally(tests);
  return tests;
}
