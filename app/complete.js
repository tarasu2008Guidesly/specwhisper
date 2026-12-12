import { SEC } from './prompts.js';

// Autocomplete (ghost text) and test suggestions.

// Tidy an AI completion: one line, no repeat of the text already typed, correct spacing.
export function cleanCompletion(raw, before) {
  let t = String(raw || '').replace(/```\w*/g, '').replace(/<\/?cursor>/gi, '').split('\n').map((l) => l.trim()).find((l) => l) || '';
  t = t.replace(/^["'“”]+|["'“”]+$/g, '').replace(/^(\.\.\.|…)\s*/, '');
  const b = String(before || '');
  const lower = t.toLowerCase();
  for (let k = Math.min(b.length, 80); k >= 3; k--) {
    if (lower.startsWith(b.slice(-k).toLowerCase())) {
      t = t.slice(k);
      break;
    }
  }
  t = t.replace(/^\s+/, '');
  if (!t) return '';
  const needSpace = b && !/\s$/.test(b) && !/^[,.;:!?)\]'’]/.test(t);
  return ((needSpace ? ' ' : '') + t).replace(/\s+$/, '').slice(0, 140);
}

// Instant suggestions that need no AI.
export function localSuggestion(sectionN, before) {
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  if (line.trim()) return '';
  if (sectionN === SEC.story && !before.trim()) return 'As a ';
  if (sectionN === SEC.ac) {
    const nums = [...before.matchAll(/AC-(\d+)/gi)].map((m) => Number(m[1]));
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    return `**AC-${next}** Given `;
  }
  if (sectionN === SEC.rules && /BR-\d+/i.test(before) && !/field validations/i.test(before)) {
    const nums = [...before.matchAll(/BR-(\d+)/gi)].map((m) => Number(m[1]));
    return `| BR-${nums.length ? Math.max(...nums) + 1 : 1} | `;
  }
  if ([SEC.nfr, SEC.ui, SEC.data, SEC.scope, SEC.deps, SEC.questions, SEC.comments].includes(sectionN) && /^\s*-\s/m.test(before)) return '- ';
  return '';
}

// AI suggestions come back as a list; keep one clean item per line.
export function parseSuggestions(raw, sectionN) {
  const lines = String(raw || '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (sectionN === SEC.testdata || sectionN === SEC.rules) {
    return lines.filter((l) => l.startsWith('|') && !/^\|\s*:?-{2,}/.test(l) && !/\|\s*(scenario|field|id)\s*\|/i.test(l)).slice(0, 6);
  }
  return lines
    .filter((l) => /^([-*•]|\d+[.)])\s+/.test(l) || /^\*\*AC-\d+\*\*/.test(l) || /^given\b/i.test(l) || /^as an?\b/i.test(l))
    .map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/^\*\*AC-\d+\*\*\s*/i, '').trim())
    .filter(Boolean)
    .slice(0, 5);
}

function insertAfterLastRow(body, row) {
  const rows = [...body.matchAll(/^\|[^\n]*$/gm)];
  if (!rows.length) return `${body}\n${row}`;
  const last = rows[rows.length - 1];
  const end = last.index + last[0].length;
  return body.slice(0, end) + '\n' + row + body.slice(end);
}

// Add (or, for title and story, use) one suggestion, formatted like the rest.
export function addSuggestion(sectionN, body, item) {
  let b = String(body || '').replace(/\s+$/, '');
  if (/^\s*(not applicable|n\/a|none)\b[^\n]{0,120}$/i.test(b)) b = '';
  if (sectionN === SEC.title || sectionN === SEC.story) return item.replace(/^\*\*|\*\*$/g, '');
  if (sectionN === SEC.ac) {
    const nums = [...b.matchAll(/AC-(\d+)/gi)].map((m) => Number(m[1]));
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    const line = `**AC-${next}** ${item}`;
    // new criteria are usually edge cases - put them at the end of that group if it exists
    const m = b.match(/\*\*Negative and edge cases\*\*[\s\S]*?(?=\n\s*\*\*Permissions and roles\*\*|$)/i);
    if (m) {
      const end = m.index + m[0].replace(/\s+$/, '').length;
      return b.slice(0, end) + '\n' + line + b.slice(end);
    }
    return `${b}${b ? '\n' : ''}${line}`;
  }
  if (sectionN === SEC.testdata) {
    if (!/^\s*\|/m.test(b)) return `| Scenario | Account / role | Data values | Environment |\n|---|---|---|---|\n${item}${b ? '\n\n' + b : ''}`;
    return insertAfterLastRow(b, item);
  }
  if (sectionN === SEC.questions) {
    const owner = (item.match(/\((PO|Dev|QA|Design|Business|Product Owner)\)\s*\.?$/i) || [])[1] || 'PO';
    const q = item.replace(/\s*\((PO|Dev|QA|Design|Business|Product Owner)\)\s*\.?$/i, '').trim();
    if (/\|\s*Question\s*\|/i.test(b)) {
      const n = (b.match(/^\|\s*\d+\s*\|/gm) || []).length + 1;
      return insertAfterLastRow(b, `| ${n} | ${q} | ${owner} | Before grooming | Open |`);
    }
    return `${b}${b ? '\n\n' : ''}**Open questions / decisions log**\n| # | Question | Owner | Due | Status |\n|---|---|---|---|---|\n| 1 | ${q} | ${owner} | Before grooming | Open |`;
  }
  if (sectionN === SEC.rules) {
    if (/^\|\s*BR-?\d+/i.test(item)) {
      const rows = [...b.matchAll(/^\|\s*BR-?\d+[^\n]*$/gim)];
      if (rows.length) {
        const last = rows[rows.length - 1];
        const end = last.index + last[0].length;
        return b.slice(0, end) + '\n' + item + b.slice(end);
      }
      return `**Rules**\n| ID | Rule | Condition | Expected result |\n|---|---|---|---|\n${item}${b ? '\n\n' + b : ''}`;
    }
    if (/\*\*Field validations\*\*/i.test(b) && /\|\s*Field\s*\|/i.test(b)) return `${b}\n${item}`;
    return `${b}${b ? '\n\n' : ''}**Field validations**\n| Field | Mandatory | Type / format | Validation | Error message |\n|---|---|---|---|---|\n${item}`;
  }
  return `${b}${b ? '\n' : ''}- ${item}`;
}

// ---------- ghost text widget for a <textarea> ----------
// opts.local(before) -> instant suggestion or ''
// opts.request(before, signal) -> Promise<string> (already cleaned)
// opts.enabled() -> boolean
export function attachGhost(ta, opts) {
  const wrapEl = document.createElement('div');
  wrapEl.className = 'ghost-wrap';
  ta.parentNode.insertBefore(wrapEl, ta);
  const mirror = document.createElement('div');
  mirror.className = 'ghost-mirror';
  mirror.setAttribute('aria-hidden', 'true');
  wrapEl.append(mirror, ta);
  const hint = document.createElement('div');
  hint.className = 'ghost-hint';
  hint.textContent = 'Tab to accept · Esc to dismiss';
  hint.hidden = true;
  wrapEl.append(hint);

  const cs = getComputedStyle(ta);
  for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'textIndent', 'tabSize']) {
    mirror.style[p] = cs[p];
  }

  let sugg = '';
  let timer = 0;
  let ctrl = null;
  let seq = 0;

  const render = () => {
    const pos = ta.selectionStart;
    mirror.textContent = '';
    mirror.append(document.createTextNode(ta.value.slice(0, pos)));
    if (sugg) {
      const s = document.createElement('span');
      s.className = 'ghost-text';
      s.textContent = sugg;
      mirror.append(s);
    }
    mirror.append(document.createTextNode(ta.value.slice(pos) + '​'));
    mirror.scrollTop = ta.scrollTop;
    hint.hidden = !sugg;
  };
  const clear = () => {
    sugg = '';
    seq++;
    clearTimeout(timer);
    if (ctrl) ctrl.abort();
    ctrl = null;
    render();
  };
  const atLineEnd = () => {
    if (ta.selectionStart !== ta.selectionEnd) return false;
    const rest = ta.value.slice(ta.selectionStart);
    return rest === '' || rest.startsWith('\n');
  };
  const schedule = () => {
    clear();
    if (!opts.enabled() || !atLineEnd()) return;
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    const local = opts.local(before);
    if (local) {
      sugg = local;
      render();
      return;
    }
    const line = before.slice(before.lastIndexOf('\n') + 1);
    if (line.trim().length < 4) return;
    const my = seq;
    timer = setTimeout(async () => {
      ctrl = new AbortController();
      try {
        const r = await opts.request(before, ctrl.signal);
        if (my !== seq || ta.selectionStart !== pos || document.activeElement !== ta) return;
        sugg = r || '';
        render();
      } catch (e) {}
    }, 650);
  };
  const accept = () => {
    const pos = ta.selectionStart;
    ta.setRangeText(sugg, pos, pos, 'end');
    sugg = '';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  };

  ta.addEventListener('input', schedule);
  ta.addEventListener('keydown', (e) => {
    if (!sugg) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      accept();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      clear();
    }
  });
  ta.addEventListener('scroll', () => (mirror.scrollTop = ta.scrollTop));
  ta.addEventListener('blur', clear);
  ta.addEventListener('click', clear);
  return { clear, accept: () => sugg && accept(), get suggestion() { return sugg; } };
}
