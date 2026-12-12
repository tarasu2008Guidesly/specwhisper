// Flow diagram editing without code: parse a simple Mermaid flowchart into
// boxes and arrows, change it with buttons, and write it back.

const SHAPES = [
  ['(["', '"])', 'round'], ['([', '])', 'round'],
  ['{{"', '"}}', 'hex'], ['{{', '}}', 'hex'],
  ['(("', '"))', 'round'], ['((', '))', 'round'],
  ['{"', '"}', 'decision'], ['{', '}', 'decision'],
  ['("', '")', 'round'], ['(', ')', 'round'],
  ['["', '"]', 'box'], ['[', ']', 'box']
];
const IGNORED = /^(classDef|class|style|linkStyle|click)\s/;
const ARROW = /\s*(?:--\s*"([^"]*)"\s*-->|--\s+([^">\-][^>]*?)\s+-->|(?:-->|==>|-\.->|---)\s*(?:\|\s*"?([^|"]*?)"?\s*\|)?)\s*/g;

export const cleanLabel = (s) =>
  String(s || '').replace(/"/g, "'").replace(/[[\]{}()<>|#;`\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

function parseNode(tok) {
  const m = tok.trim().match(/^([A-Za-z_][\w-]*)\s*(.*)$/s);
  if (!m) return null;
  const id = m[1];
  const rest = m[2].trim();
  if (!rest) return { id };
  for (const [o, c, shape] of SHAPES) {
    if (rest.startsWith(o) && rest.endsWith(c) && rest.length >= o.length + c.length) {
      return { id, shape, label: rest.slice(o.length, rest.length - c.length).trim() };
    }
  }
  return null;
}

// Returns { dir, nodes: Map, edges: [], extra: [] } or null if the diagram is
// too complex for the button editor (then "Edit as text" still works).
export function parseFlow(code) {
  const lines = String(code || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  const head = (lines.shift() || '').match(/^(flowchart|graph)\s+(TD|TB|LR|RL|BT)\s*;?$/i);
  if (!head) return null;
  const dir = head[2].toUpperCase() === 'TB' ? 'TD' : head[2].toUpperCase();
  const g = { dir, nodes: new Map(), edges: [], extra: [] };
  const addNode = (n) => {
    const cur = g.nodes.get(n.id);
    if (!cur) g.nodes.set(n.id, { id: n.id, shape: n.shape || 'box', label: n.label ?? n.id });
    else if (n.shape) Object.assign(cur, { shape: n.shape, label: n.label });
  };
  for (const raw of lines) {
    const line = raw.replace(/;$/, '');
    if (IGNORED.test(line)) { g.extra.push(line); continue; }
    if (/^(subgraph|end)\b/.test(line) || line.replace(/"[^"]*"/g, '').includes('&')) return null;
    const parts = [];
    const labels = [];
    let last = 0;
    let m;
    ARROW.lastIndex = 0;
    while ((m = ARROW.exec(line))) {
      if (m[0].trim() === '') { ARROW.lastIndex++; continue; }
      parts.push(line.slice(last, m.index));
      labels.push((m[1] ?? m[2] ?? m[3] ?? '').trim());
      last = ARROW.lastIndex;
    }
    parts.push(line.slice(last));
    const nodes = parts.map(parseNode);
    if (nodes.some((n) => !n)) return null;
    nodes.forEach(addNode);
    for (let i = 0; i < labels.length; i++) g.edges.push({ from: nodes[i].id, to: nodes[i + 1].id, label: labels[i] });
  }
  return g;
}

const wrap = (n) => {
  const l = cleanLabel(n.label) || n.id;
  return n.shape === 'decision' ? `{"${l}"}` : n.shape === 'round' ? `(["${l}"])` : n.shape === 'hex' ? `{{"${l}"}}` : `["${l}"]`;
};

export function flowToMermaid(g) {
  const out = [`flowchart ${g.dir}`];
  for (const n of g.nodes.values()) out.push(`  ${n.id}${wrap(n)}`);
  for (const e of g.edges) out.push(`  ${e.from} ${e.label ? `-- "${cleanLabel(e.label)}" -->` : '-->'} ${e.to}`);
  for (const x of g.extra) out.push('  ' + x);
  return out.join('\n');
}

export function cloneFlow(g) {
  return { dir: g.dir, nodes: new Map([...g.nodes].map(([k, v]) => [k, { ...v }])), edges: g.edges.map((e) => ({ ...e })), extra: [...g.extra] };
}

export function newId(g, prefix = 'N') {
  let i = 1;
  while (g.nodes.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

// Add a step after `afterId`. If that box has exactly one arrow out, the new
// step goes in between (A → B becomes A → new → B).
export function addAfter(g, afterId, label, shape = 'box') {
  const id = newId(g);
  g.nodes.set(id, { id, shape, label: cleanLabel(label) || 'New step' });
  if (afterId && g.nodes.has(afterId)) {
    const outs = g.edges.filter((e) => e.from === afterId);
    if (outs.length === 1) {
      const e = outs[0];
      g.edges.push({ from: id, to: e.to, label: '' });
      e.to = id;
    } else {
      g.edges.push({ from: afterId, to: id, label: '' });
    }
  }
  return id;
}

export function addDecision(g, afterId, question) {
  const id = addAfter(g, afterId, question || 'Is it valid?', 'decision');
  // the arrow that may have been moved below the decision becomes the "Yes" branch
  const out = g.edges.find((e) => e.from === id);
  let yes = out?.to;
  if (out) out.label = 'Yes';
  else {
    yes = newId(g);
    g.nodes.set(yes, { id: yes, shape: 'box', label: 'Continue' });
    g.edges.push({ from: id, to: yes, label: 'Yes' });
  }
  const no = newId(g);
  g.nodes.set(no, { id: no, shape: 'box', label: 'Show error' });
  g.edges.push({ from: id, to: no, label: 'No' });
  return id;
}

export function connect(g, from, to, label = '') {
  if (!g.nodes.has(from) || !g.nodes.has(to) || from === to) return false;
  const existing = g.edges.find((e) => e.from === from && e.to === to);
  if (existing) existing.label = cleanLabel(label);
  else g.edges.push({ from, to, label: cleanLabel(label) });
  return true;
}

export function rename(g, id, label) {
  const n = g.nodes.get(id);
  if (n && cleanLabel(label)) n.label = cleanLabel(label);
}

// Remove a box. If it had exactly one arrow in and one out, join them up.
export function removeNode(g, id) {
  if (!g.nodes.has(id)) return;
  const ins = g.edges.filter((e) => e.to === id);
  const outs = g.edges.filter((e) => e.from === id);
  g.edges = g.edges.filter((e) => e.from !== id && e.to !== id);
  if (ins.length === 1 && outs.length === 1 && ins[0].from !== outs[0].to) {
    g.edges.push({ from: ins[0].from, to: outs[0].to, label: ins[0].label || outs[0].label });
  }
  g.nodes.delete(id);
}

export function removeEdge(g, from, to) {
  g.edges = g.edges.filter((e) => !(e.from === from && e.to === to));
}

// Mermaid draws each box as <g class="node" id="…flowchart-A-12"> - get "A" back.
export function nodeIdFromSvg(el) {
  const g = el.closest('g.node');
  if (!g) return null;
  if (g.dataset && g.dataset.id) return g.dataset.id;
  const m = (g.id || '').match(/flowchart-(.+)-\d+$/);
  return m ? m[1] : null;
}

// A simple diagram drawn without AI, from the acceptance criteria.
// Used when the AI's diagram is missing or broken, so there is always a diagram.
const DANGLING = /\s+(in|the|a|an|to|of|on|and|or|for|with|at|by|from|is|are)$/i;
const shortLabel = (s, n = 7) => {
  let t = cleanLabel(String(s || '').replace(/\*\*/g, '').replace(/["“”]/g, '')).split(' ').slice(0, n).join(' ');
  while (DANGLING.test(t)) t = t.replace(DANGLING, '');
  return t;
};

export function flowFromCriteria(acText, title = '') {
  const lines = String(acText || '').split('\n');
  const happy = [];
  const other = [];
  let group = 'happy';
  for (const raw of lines) {
    const l = raw.trim();
    if (/negative|edge case/i.test(l) && !/given/i.test(l)) { group = 'other'; continue; }
    if (/permission|role/i.test(l) && !/given/i.test(l)) { group = 'other'; continue; }
    if (/happy path/i.test(l) && !/given/i.test(l)) { group = 'happy'; continue; }
    const m = l.replace(/^\**AC-\d+\**\s*/i, '').match(/given\s+(.+?)\s+when\s+(.+?)\s+then\s+(.+?)\.?$/i);
    if (m) (group === 'happy' ? happy : other).push({ given: m[1], when: m[2], then: m[3] });
  }
  const out = ['flowchart TD', `  S(["${shortLabel(title || 'Start', 6) || 'Start'}"])`];
  if (!happy.length && !other.length) {
    out.push('  A["Main step"]', '  B(["Done"])', '  S --> A', '  A --> B');
    return out.join('\n');
  }
  const main = happy.length ? happy : other.slice(0, 1);
  let prev = 'S';
  main.forEach((ac, i) => {
    out.push(`  W${i}["${shortLabel(ac.when)}"]`, `  T${i}["${shortLabel(ac.then)}"]`);
    out.push(`  ${prev} --> W${i}`, `  W${i} --> T${i}`);
    prev = `T${i}`;
  });
  out.push(`  OK(["Done"])`, `  ${prev} --> OK`);
  (happy.length ? other : other.slice(1)).slice(0, 5).forEach((ac, i) => {
    out.push(`  E${i}["${shortLabel(ac.then)}"]`, `  W0 -- "${shortLabel(ac.given, 5)}" --> E${i}`);
  });
  return out.join('\n');
}
