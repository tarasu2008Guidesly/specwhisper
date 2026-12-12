// Pure helpers for the ticket document and the single smart input box.
import { TITLES, SEC } from './prompts.js';
import { parseJiraLink } from './jira.js';

// Split AI output into numbered sections: { 1: '...', 4: '...' }
export function parseSections(md) {
  const text = String(md || '').replace(/\r/g, '');
  const re = /^#{1,4}\s*(\d{1,2})\s*[.)]\s*[^\n]*$/gm;
  const heads = [];
  let m;
  while ((m = re.exec(text))) heads.push({ n: Number(m[1]), start: m.index, end: re.lastIndex });
  const out = {};
  heads.forEach((h, i) => {
    if (h.n < 1 || h.n > TITLES.length) return;
    const body = text.slice(h.end, i + 1 < heads.length ? heads[i + 1].start : text.length).trim();
    out[h.n] = h.n === SEC.flow ? ensureMermaidFence(body) : body;
  });
  return out;
}

export function ensureMermaidFence(body) {
  const b = String(body || '').trim();
  if (/```\s*mermaid/i.test(b)) return b;
  const plain = b.replace(/^```\w*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
  if (/^(flowchart|graph)\s/i.test(plain)) return '```mermaid\n' + plain + '\n```';
  // Small models sometimes write a sentence first: take the chart from where it starts.
  const at = plain.search(/^(flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/im);
  if (at >= 0) return '```mermaid\n' + plain.slice(at).replace(/```[\s\S]*$/, '').trim() + '\n```';
  return b;
}

export function ticketToMarkdown(sections, { skipEmpty = false } = {}) {
  return TITLES.map((t, i) => [i + 1, t, (sections[i + 1] || '').trim()])
    .filter(([, , body]) => !skipEmpty || body)
    .map(([n, t, body]) => `## ${n}. ${t}\n${body}`)
    .join('\n\n');
}

// Text used for the readiness score: only sections that have content,
// so an empty "Test data" heading does not count as test data.
export const readinessText = (sections) => ticketToMarkdown(sections, { skipEmpty: true });

export function hasTicket(sections) {
  return Object.values(sections || {}).some((v) => v && v.trim());
}

// What did the BA paste? Decides the one main button.
export function detectIntent(text, imageCount = 0) {
  const t = String(text || '').trim();
  if (!t && !imageCount) return { kind: 'empty' };
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length === 1 && !imageCount) {
    const jira = parseJiraLink(words[0]);
    if (jira) return { kind: 'jira', link: words[0], key: jira.key };
    if (/^https?:\/\/\S+$/i.test(words[0])) return { kind: 'url', url: words[0] };
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(words[0]) && !/^\d+(\.\d+)*$/.test(words[0])) {
      return { kind: 'url', url: 'https://' + words[0] };
    }
  }
  return { kind: 'notes' };
}

export const BUTTON_LABELS = {
  empty: 'Create ticket',
  notes: 'Create ticket',
  jira: 'Review this Jira ticket',
  url: 'Record this app flow'
};

// Drafts saved before v0.3 used 12 sections in another order.
const OLD_TO_NEW = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 5, 7: 14, 8: 7, 9: 9, 10: 15, 11: 16, 12: 17 };
export function migrateSections(sections, version) {
  if (version >= 3 || !sections) return sections || {};
  const out = {};
  for (const [k, v] of Object.entries(sections)) if (OLD_TO_NEW[k]) out[OLD_TO_NEW[k]] = v;
  return out;
}

// Design links: split what the BA pasted into clean http(s) links.
export function parseLinks(text) {
  return [...new Set((String(text || '').match(/https?:\/\/[^\s,;<>"')]+/gi) || []).map((u) => u.replace(/[.)\]]+$/, '')))];
}

export function linkLabel(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (/figma\.com$/.test(host)) return 'Figma';
    if (/xd\.adobe\.com$/.test(host)) return 'Adobe XD';
    if (/miro\.com$/.test(host)) return 'Miro';
    if (/invisionapp\.com$/.test(host)) return 'InVision';
    if (/zeplin\.io$/.test(host)) return 'Zeplin';
    return host;
  } catch (e) {
    return 'Design';
  }
}

// Make sure every design link is in the UI/UX section, under "Designs".
export function ensureDesignLinks(body, links) {
  let b = String(body || '').trim();
  const missing = links.filter((l) => !b.includes(l));
  if (!missing.length) return b;
  const lines = missing.map((l) => `- [${linkLabel(l)} design](${l})`).join('\n');
  b = b.replace(/^-?\s*Designs to be linked \((assumed|to confirm)\)\.?\s*$/im, '').replace(/\n{3,}/g, '\n\n');
  if (/\*\*Designs\*\*/i.test(b)) return b.replace(/(\*\*Designs\*\*[^\n]*\n?)/i, `$1${lines}\n`);
  return `**Designs**\n${lines}${b ? '\n\n' + b : ''}`;
}

// "Not applicable" sections are shown as one muted line.
export const isNotApplicable = (body) => /^\s*(not applicable|n\/a|none)\b[^\n]{0,120}$/i.test(String(body || '').trim());

// Small context for the slower built-in model: only what a suggestion needs.
export function compactContext(sections, n, notes = '') {
  const pick = (k, max) => String(sections[k] || '').trim().slice(0, max);
  const parts = [
    pick(1, 120) && `Title: ${pick(1, 120)}`,
    pick(2, 250) && `User story: ${pick(2, 250)}`,
    n !== 3 && pick(3, 250) && `Context: ${pick(3, 250)}`,
    n !== 5 && pick(5, 500) && `Acceptance criteria:\n${pick(5, 500)}`,
    String(notes || '').trim() && `Notes: ${String(notes).trim().slice(0, 600)}`,
    `Current "${TITLES[n - 1]}" section:\n${pick(n, 1200) || '(empty)'}`
  ];
  return parts.filter(Boolean).join('\n\n');
}

// Copy for Jira and Download leave out the "(assumed)" markers (shown only on the page).
export function stripMarkers(text) {
  return String(text || '')
    .replace(/\s*\((assumed|to confirm)\)/gi, '')
    .replace(/^(\s*[-*]?\s*)Designs to be linked\.?\s*$/gim, '$1Designs to be linked')
    .replace(/[ \t]+$/gm, '');
}
