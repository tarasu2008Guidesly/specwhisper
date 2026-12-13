import { ask, askStream, warmUp, builtInStatus, detectProvider, engineLabel, ollamaModels, DEFAULT_OLLAMA_URL } from './ai.js';
import { flowFromCriteria, parseFlow, flowToMermaid, addAfter, addDecision, connect, rename, removeNode, nodeIdFromSvg } from './diagram.js';
import { attachGhost, cleanCompletion, localSuggestion, parseSuggestions, addSuggestion } from './complete.js';
import { SYSTEM_BA, SEC, OPTIONAL, TITLES, PARTS, WRITE_PARTS, partPrompt, fixMermaidPrompt, reviewPrompt, comparePrompt, CHECK_TO_PART, COMPLETE_SYSTEM, completePrompt, SUGGESTABLE, suggestPrompt, diagramChangePrompt } from './prompts.js';
import { parseSections, ticketToMarkdown, readinessText, hasTicket, detectIntent, ensureMermaidFence, migrateSections, parseLinks, ensureDesignLinks, isNotApplicable, compactContext, stripMarkers } from './ticket.js';
import { checkReadiness, findVagueWords } from './dor.js';
import { parseJiraLink, issueApiUrls, normalizeIssue, issueToText } from './jira.js';
import { renderMarkdown, stripOuterFence, extractMermaid, esc } from './markdown.js';
import { stepsToMermaid, stepsToMarkdown, stepsToTestCase, stepText, tidySteps } from './flow.js';

const $ = (s) => document.querySelector(s);
const KEY = { draft: 'sw2_draft', key: 'sw2_key', ai: 'sw3_ai', rec: 'sw_rec', inbox: 'sw_inbox' };

const EMPTY = () => ({ v: 3, mode: 'new', input: '', designLinks: '', jiraLink: '', appLink: '', images: [], sections: {}, review: '', original: '', compare: '', flowFor: null });
let S = EMPTY();
let engine = null;
let busyNow = false;
let mmdN = 0;

window.mermaid?.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', flowchart: { htmlLabels: false, useMaxWidth: true } });

// ---------- small helpers ----------
let toastT;
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), err ? 7000 : 2800);
}
function status(msg, err = false) {
  const s = $('#status');
  s.textContent = msg || '';
  s.className = 'status' + (err ? ' err' : '');
}
// ---------- auto-save: every field, as you type ----------
const snapshot = () => ({ ...S, pending: undefined });
let saveTimer = 0;
let savePending = null;
let saveDone = null;
let savedAt = null;
function setSaveState(state) {
  const el = $('#save-state');
  if (!el) return;
  el.className = 'save-state ' + state;
  el.textContent = state === 'saving' ? 'Saving…' : state === 'error' ? '⚠ Not saved' : `✓ Saved ${savedAt ? savedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`;
  el.title = state === 'error' ? 'Could not save to this browser. Copy your work to be safe.' : 'Everything is saved in this browser automatically.';
}
function save() {
  setSaveState('saving');
  clearTimeout(saveTimer);
  if (!savePending) savePending = new Promise((r) => (saveDone = r));
  const p = savePending;
  saveTimer = setTimeout(async () => {
    const done = saveDone;
    savePending = null;
    try {
      await chrome.storage.local.set({ [KEY.draft]: snapshot() });
      savedAt = new Date();
      setSaveState('saved');
    } catch (e) {
      setSaveState('error');
    }
    done();
  }, 350);
  return p;
}
// Closing the tab mid-typing still saves.
window.addEventListener('pagehide', () => { if (savePending) chrome.storage.local.set({ [KEY.draft]: snapshot() }); });

function highlightAssumed(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (/\((assumed|to confirm)\)/i.test(n.nodeValue) && !n.parentElement.closest('svg,pre,code,mark,textarea') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const frag = document.createDocumentFragment();
    n.nodeValue.split(/(\((?:assumed|to confirm)\))/i).forEach((part) => {
      if (/^\((assumed|to confirm)\)$/i.test(part)) {
        const m = document.createElement('mark');
        m.textContent = 'assumed';
        m.title = 'The AI guessed this. Please check it.';
        frag.appendChild(m);
      } else if (part) frag.appendChild(document.createTextNode(part));
    });
    n.replaceWith(frag);
  }
}

async function drawMermaid(block) {
  const code = block.dataset.code;
  const id = `m${++mmdN}`;
  try {
    const { svg } = await window.mermaid.render(id, code);
    block.innerHTML = svg;
    return true;
  } catch (e) {
    document.getElementById('d' + id)?.remove();
    document.getElementById(id)?.remove();
    block.innerHTML = `<p class="mermaid-error">This diagram has a mistake, so it is shown as text. Click to edit it, or press Fix gaps.</p><pre><code>${esc(code)}</code></pre>`;
    block.dataset.error = String(e?.message || e);
    return false;
  }
}

async function renderMd(el, md) {
  el.innerHTML = renderMarkdown(md);
  for (const b of el.querySelectorAll('.mermaid-block')) await drawMermaid(b);
  highlightAssumed(el);
}

// ---------- AI engine (no settings screen) ----------
// choice: auto (built-in, else saved key) | builtin | ollama | cloud
let aiCfg = { choice: 'auto', key: '', ollamaModel: '', ollamaUrl: DEFAULT_OLLAMA_URL, autocomplete: true };

async function resolveEngine(c) {
  if (c.choice === 'cloud' && detectProvider(c.key)) return { mode: 'cloud', key: c.key };
  if (c.choice === 'ollama' && c.ollamaModel) return { mode: 'ollama', url: c.ollamaUrl || DEFAULT_OLLAMA_URL, model: c.ollamaModel };
  if (c.choice === 'auto' || c.choice === 'builtin') {
    if ((await builtInStatus()) !== 'unavailable') return { mode: 'builtin' };
  }
  if (c.choice === 'auto' && detectProvider(c.key)) return { mode: 'cloud', key: c.key };
  return null;
}

async function loadEngine() {
  const st = await chrome.storage.local.get([KEY.ai, KEY.key]);
  aiCfg = { ...aiCfg, ...(st[KEY.ai] || {}) };
  if (!st[KEY.ai] && st[KEY.key]) aiCfg = { ...aiCfg, choice: 'cloud', key: st[KEY.key] }; // from v0.2
  engine = await resolveEngine(aiCfg);
  $('#ai-chip').textContent = engineLabel(engine) + ' ▾';
  if (engine?.mode === 'builtin' && (await builtInStatus()) === 'available') warmUp(engine, [SYSTEM_BA, COMPLETE_SYSTEM]);
  return engine;
}

async function saveAi(patch) {
  aiCfg = { ...aiCfg, ...patch };
  await chrome.storage.local.set({ [KEY.ai]: aiCfg });
  await loadEngine();
}

// Autocomplete: ask the AI for the next few words at the cursor.
async function completeAt(n, before, signal) {
  if (!engine) return '';
  const title = (S.sections[1] || '').split('\n')[0];
  const story = (S.sections[2] || '').split('\n')[0];
  const out = await ask(engine, { system: COMPLETE_SYSTEM, user: completePrompt({ sectionN: n, title, story, before }), fast: true, signal, maxTokens: 60 });
  return cleanCompletion(out, before);
}
const ghostOpts = (n) => ({
  enabled: () => aiCfg.autocomplete !== false,
  local: (before) => (n ? localSuggestion(n, before) : ''),
  request: (before, signal) => (engine ? completeAt(n, before, signal) : Promise.resolve(''))
});

function needSetup() {
  $('#setup').hidden = false;
  $('#setup-key').focus();
  throw Object.assign(new Error('One-time setup needed: paste an AI key on the left.'), { quiet: true });
}

let extraImages = null; // screenshots from a recording, used while writing from it
let aiCtrl = null; // the Stop button aborts this
const baOpts = (user, extra) => ({
  system: SYSTEM_BA,
  user,
  images: engine?.mode === 'cloud' ? extraImages || S.images : [],
  signal: aiCtrl?.signal,
  onProgress: (p) => status(`Chrome is downloading its AI model (one time only)… ${Math.round(p * 100)}%`),
  ...extra
});
const askBA = (user, extra = {}) => ask(engine, baOpts(user, extra));
const askStreamBA = (user, extra = {}) => askStream(engine, baOpts(user, extra));

// ---------- the ticket document ----------
function sectionHtml(n) {
  const sg = SUGGESTABLE[n];
  const sugg = sg ? `<button class="suggest" data-suggest="${n}" title="AI suggests ${sg.what}">✨ ${sg.kind === 'replace' ? 'Suggest better' : 'Suggest more'}</button>` : '';
  const edit = n === SEC.flow ? '' : `<button class="edit-btn" data-edit="${n}" title="Edit this section">✎ Edit</button>`;
  return `<section class="sec" data-n="${n}" tabindex="0"><h3 class="sec-head" data-toggle="${n}" title="Open or close this section"><span class="tog" aria-hidden="true">▾</span><span class="sec-title">${n}. ${esc(TITLES[n - 1])}</span><span class="preview"></span>${edit}${sugg}</h3><div class="body md"></div>${SUGGESTABLE[n] ? '<div class="sugg-box"></div>' : ''}</section>`;
}

// ---------- open / close sections ----------
function isClosed(n) {
  const md = S.sections[n] || '';
  if (S.collapsed && n in S.collapsed) return S.collapsed[n];
  return OPTIONAL.includes(n) || isNotApplicable(md);
}
function previewText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, 'diagram')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\|?\s*:?-{2,}.*$/gm, '')
    .replace(/[|*#>`_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}
function applyClosed(n) {
  const sec = $(`#doc .sec[data-n="${n}"]`);
  if (!sec) return;
  const closed = isClosed(n) && !sec.classList.contains('editing') && !S.pending?.includes(n);
  sec.classList.toggle('closed', closed);
  sec.querySelector('.tog').textContent = closed ? '▸' : '▾';
  sec.querySelector('.sec-head').setAttribute('aria-expanded', String(!closed));
  const md = S.sections[n] || '';
  sec.querySelector('.preview').textContent = closed ? (md.trim() ? '- ' + previewText(md) : '- empty') : '';
}
function setClosed(n, closed) {
  S.collapsed = { ...(S.collapsed || {}), [n]: closed };
  applyClosed(n);
  updateToggleAll();
  save();
}
// One button: closes everything when most sections are open, otherwise opens everything.
function updateToggleAll() {
  const btn = $('#toggle-all');
  if (!btn) return;
  const open = TITLES.filter((_, i) => !isClosed(i + 1)).length;
  btn.textContent = open > TITLES.length / 2 ? '▸ Collapse all' : '▾ Expand all';
}
$('#toggle-all').addEventListener('click', () => {
  const close = $('#toggle-all').textContent.includes('Collapse');
  TITLES.forEach((_, i) => setClosed(i + 1, close));
  updateToggleAll();
});

async function renderSection(n) {
  const sec = $(`#doc .sec[data-n="${n}"]`);
  if (!sec) return;
  applyClosed(n);
  const body = sec.querySelector('.body');
  if (sec.classList.contains('editing')) return;
  if (S.pending?.includes(n)) {
    body.innerHTML = '<div class="skeleton"></div><div class="skeleton w80"></div><div class="skeleton w60"></div>';
    return;
  }
  const md = (S.sections[n] || '').trim();
  if (!md) {
    body.innerHTML = n === 4
      ? '<div class="dtools"><button data-a="draw" class="primary">✨ Draw diagram</button><button data-a="start">Start blank</button><button data-a="text">Write it as text</button></div><p class="fine">✨ Draw diagram draws the flow from your notes and acceptance criteria.</p>'
      : `<p class="empty-sec">Empty - <button class="fill" data-fill="${n}">✨ Fill with AI</button> or click here to write it.</p>`;
    return;
  }
  sec.classList.toggle('is-na', isNotApplicable(md));
  if (isNotApplicable(md)) {
    body.innerHTML = `<p class="na">${esc(md)}</p>`;
    return;
  }
  await renderMd(body, md);
  if (n === 4) mountDiagramTools(sec);
}

async function renderDoc() {
  const show = hasTicket(S.sections) || (S.pending && S.pending.length);
  $('#empty').hidden = !!show;
  $('#doc-bar').hidden = !show;
  const doc = $('#doc');
  if (!show) {
    doc.innerHTML = '';
    return;
  }
  if (!doc.children.length) doc.innerHTML = TITLES.map((_, i) => sectionHtml(i + 1)).join('');
  for (let n = 1; n <= TITLES.length; n++) await renderSection(n);
  updateToggleAll();
  renderReadiness();
}

const CHECK_TO_SECTION = {
  story: SEC.story, context: SEC.context, trace: SEC.context, flow: SEC.flow,
  ac: SEC.ac, happy: SEC.ac, negative: SEC.ac, roles: SEC.ac, acsize: SEC.ac,
  rules: SEC.rules, validations: SEC.rules, ui: SEC.ui, responsive: SEC.ui,
  api: SEC.data, analytics: SEC.data, perf: SEC.nfr, security: SEC.nfr, a11y: SEC.nfr,
  release: SEC.release, migration: SEC.migration, notify: SEC.notify, audit: SEC.audit,
  data: SEC.testdata, env: SEC.testdata, scope: SEC.scope, deps: SEC.deps,
  assumptions: SEC.questions, questions: SEC.questions, meta: SEC.meta, signoff: SEC.meta
};

let showAllMissing = false;
function renderReadiness() {
  $('#ai-note').hidden = !hasTicket(S.sections) || S.noteClosed;
  if (!hasTicket(S.sections)) return;
  const r = checkReadiness(readinessText(S.sections));
  const pill = $('#score');
  pill.textContent = `${r.verdict} · ${r.score}%`;
  pill.className = 'pill ' + (r.score >= 85 ? 'good' : r.score >= 55 ? 'warn' : 'bad');
  const miss = $('#missing');
  miss.innerHTML = '';
  const failed = r.checks.filter((c) => !c.pass);
  const filled = TITLES.length - emptySections().length;
  if (filled <= 2) {
    // A mostly empty ticket: one hint instead of 30 chips.
    miss.innerHTML = `<span class="fine">${failed.length} items missing - open a section and click <b>✨ Fill with AI</b>.</span>`;
  }
  const LIMIT = 6;
  (filled <= 2 ? [] : showAllMissing ? failed : failed.slice(0, LIMIT)).forEach((c) => {
    const b = document.createElement('button');
    b.textContent = c.name.replace(/\s*\(.*\)$/, '');
    b.title = c.hint;
    b.addEventListener('click', () => {
      const target = CHECK_TO_SECTION[c.id] || 1;
      if (isClosed(target)) setClosed(target, false);
      const sec = $(`#doc .sec[data-n="${target}"]`);
      sec?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      sec?.classList.add('flash');
      setTimeout(() => sec?.classList.remove('flash'), 1500);
      toast(c.hint);
    });
    miss.appendChild(b);
  });
  if (filled > 2 && failed.length > LIMIT) {
    const more = document.createElement('button');
    more.className = 'more-chip';
    more.textContent = showAllMissing ? 'Show fewer' : `+${failed.length - LIMIT} more`;
    more.addEventListener('click', () => { showAllMissing = !showAllMissing; renderReadiness(); });
    miss.appendChild(more);
  }
  updateFixButton();
  $('#fill-empty').hidden = true; // hidden for now: filling everything at once is too slow on local AI
}

// Click a section to edit its Markdown in place (the diagram has its own tools).
$('#doc').addEventListener('click', (e) => {
  const sug = e.target.closest('[data-suggest]');
  if (sug) return suggestMore(Number(sug.dataset.suggest));
  const fill = e.target.closest('[data-fill]');
  if (fill) return fillSections([Number(fill.dataset.fill)]);
  const editBtn = e.target.closest('[data-edit]');
  if (editBtn) {
    const n = Number(editBtn.dataset.edit);
    const sec = $(`#doc .sec[data-n="${n}"]`);
    if (S.pending?.includes(n)) return toast('This section is being written - press Stop to edit it now.');
    if (!sec.classList.contains('editing')) startEdit(sec);
    return;
  }
  const add = e.target.closest('[data-add]');
  if (add) return acceptSuggestion(add);
  const head = e.target.closest('[data-toggle]');
  if (head && !e.target.closest('button')) {
    const n = Number(head.dataset.toggle);
    if (!$(`#doc .sec[data-n="${n}"]`).classList.contains('editing')) return setClosed(n, !isClosed(n));
    return;
  }
  if (e.target.closest('.sec[data-n="4"]') && !e.target.closest('.sec.editing')) return diagramClick(e);
  if (e.target.closest('a, textarea, button, .sugg-box')) return;
  const sec = e.target.closest('.sec');
  if (!sec || sec.classList.contains('editing')) return;
  if (S.pending?.includes(Number(sec.dataset.n))) return toast('This section is being written - press Stop to edit it now.');
  startEdit(sec);
});

function startEdit(sec) {
  const n = Number(sec.dataset.n);
  if (isClosed(n)) setClosed(n, false);
  sec.classList.add('editing');
  applyClosed(n);
  const body = sec.querySelector('.body');
  const ta = document.createElement('textarea');
  ta.value = S.sections[n] || '';
  ta.rows = Math.min(24, Math.max(5, ta.value.split('\n').length + 1));
  const done = document.createElement('button');
  done.className = 'primary done';
  done.textContent = 'Done';
  body.replaceChildren(ta, done);
  attachGhost(ta, ghostOpts(n));
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(120, ta.scrollHeight + 4) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('input', () => {
    S.sections[n] = ta.value; // auto-save while typing
    save();
    renderReadiness();
  });
  requestAnimationFrame(grow);
  ta.focus();
  const finish = async () => {
    if (!sec.classList.contains('editing')) return;
    S.sections[n] = n === 4 ? ensureMermaidFence(ta.value) : ta.value;
    sec.classList.remove('editing');
    await save();
    await renderSection(n);
    renderReadiness();
  };
  done.addEventListener('click', (ev) => { ev.stopPropagation(); finish(); });
  ta.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') finish(); // already saved while typing
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) finish();
  });
  ta.addEventListener('blur', () => setTimeout(() => { if (!sec.contains(document.activeElement)) finish(); }, 150));
}

// ---------- fill empty sections with AI ----------
const emptySections = () => TITLES.map((_, i) => i + 1).filter((n) => !(S.sections[n] || '').trim());

function fillSections(nums) {
  return run(async () => {
    if (!engine) needSetup();
    const want = new Set(nums);
    const parts = PARTS.map((p) => ({ ...p, sections: p.sections.filter((n) => want.has(n)) })).filter((p) => p.sections.length);
    await writeParts(
      parts,
      `ORIGINAL NOTES:\n${inputBlock() || '(none)'}\n\nCURRENT TICKET:\n${ticketToMarkdown(S.sections)}`,
      'Fill in the missing sections of this Jira ticket. Stay consistent with what is already written and keep every fact.'
    );
    status(nums.length > 1 ? 'Empty sections filled. Check the highlighted parts.' : `"${TITLES[nums[0] - 1]}" filled.`);
  });
}
$('#fill-empty').addEventListener('click', () => fillSections(emptySections()));

// ---------- test suggestions ----------

function renderSuggestionItems(box, n, items, done) {
  const replace = SUGGESTABLE[n].kind === 'replace';
  const head = done
    ? `<p class="sugg-title">${replace ? 'Pick one to use instead' : 'Suggestions - click to add'}</p>`
    : box.querySelector('.sugg-wait')?.outerHTML || '';
  box.innerHTML = head +
    items.map((it) => `<button class="sugg-item" data-add="${n}" data-text="${esc(it)}">${replace ? '↺ Use: ' : '+ '}${esc(it.replace(/^\||\|$/g, '').replace(/\s*\|\s*/g, ' · ').replace(/\*\*/g, ''))}</button>`).join('') +
    (done ? '<button class="link" data-dismiss="1">Dismiss</button>' : '');
  box.querySelector('[data-dismiss]')?.addEventListener('click', () => (box.innerHTML = ''));
}

async function suggestMore(n) {
  // Nothing to improve yet: write the section instead.
  if (!(S.sections[n] || '').trim() || (SUGGESTABLE[n].kind === 'replace' && isNotApplicable(S.sections[n]))) {
    toast(`"${TITLES[n - 1]}" is empty - writing it with AI first.`);
    return fillSections([n]);
  }
  const box = $(`#doc .sec[data-n="${n}"] .sugg-box`);
  run(async () => {
    if (!engine) needSetup();
    const slow = engine.mode === 'builtin' || engine.mode === 'ollama';
    const started = Date.now();
    box.innerHTML = `<div class="sugg-wait"><span class="spin"></span><span class="sugg-wait-text">Thinking…</span><button class="link" data-cancel="1">Cancel</button></div>`;
    box.querySelector('[data-cancel]').addEventListener('click', () => aiCtrl?.abort());
    const tick = setInterval(() => {
      const el = box.querySelector('.sugg-wait-text');
      if (!el) return;
      const sec = Math.round((Date.now() - started) / 1000);
      el.textContent = `Thinking… ${sec}s${slow && sec > 4 ? ` · ${engine.mode === 'builtin' ? "Chrome's free built-in AI" : 'Ollama'} runs on this computer and can take up to a minute` : ''}`;
    }, 1000);
    const timeout = setTimeout(() => aiCtrl?.abort(), slow ? 120000 : 60000);
    try {
      const context = slow ? compactContext(S.sections, n, S.input) : ticketToMarkdown(S.sections);
      let shown = 0;
      const out = await askStream(engine, {
        system: SYSTEM_BA,
        user: suggestPrompt(n, context),
        maxTokens: 700,
        signal: aiCtrl?.signal,
        onProgress: (p) => {
          const el = box.querySelector('.sugg-wait-text');
          if (el) el.textContent = `Chrome is downloading its AI model (one time only)… ${Math.round(p * 100)}%`;
        },
        onText: (text) => {
          // show each suggestion as soon as its line is complete
          const complete = text.slice(0, text.lastIndexOf('\n') + 1);
          const items = parseSuggestions(stripOuterFence(complete), n);
          if (items.length > shown) {
            shown = items.length;
            renderSuggestionItems(box, n, items, false);
          }
        }
      });
      const items = parseSuggestions(stripOuterFence(out), n);
      if (!items.length) {
        box.innerHTML = '<p class="fine">No new ideas this time - try again after adding more detail.</p>';
        return;
      }
      renderSuggestionItems(box, n, items, true);
    } catch (e) {
      if (e.name === 'AbortError' || aiCtrl?.signal.aborted) {
        box.innerHTML = `<p class="fine">${Date.now() - started > 100000 ? 'The AI took too long, so it was stopped. Try again, or pick a faster AI in the AI menu.' : 'Cancelled.'}</p>`;
        return;
      }
      box.innerHTML = '';
      throw e;
    } finally {
      clearInterval(tick);
      clearTimeout(timeout);
    }
  });
}

async function acceptSuggestion(btn) {
  const n = Number(btn.dataset.add);
  S.sections[n] = addSuggestion(n, S.sections[n], btn.dataset.text);
  const box = btn.parentElement;
  btn.remove();
  if (!box.querySelector('[data-add]') || SUGGESTABLE[n]?.kind === 'replace') box.innerHTML = '';
  await save();
  await renderSection(n);
  renderReadiness();
  toast('Added');
}

// ---------- flow diagram tools ----------
let dSel = null;
let dMode = null;
let dAsk = null;
const dHistory = [];
const flowCode = () => extractMermaid(S.sections[4] || '');

async function setFlow(code) {
  dHistory.push(S.sections[4] || '');
  if (dHistory.length > 30) dHistory.shift();
  S.sections[4] = '```mermaid\n' + code + '\n```';
  await save();
  await renderSection(4);
  renderReadiness();
}

function editFlow(fn) {
  const g = parseFlow(flowCode());
  if (!g) return toast('This diagram is too complex for the buttons. Use "Edit as text".', true);
  fn(g);
  return setFlow(flowToMermaid(g));
}

function mountDiagramTools(sec) {
  const body = sec.querySelector('.body');
  const g = parseFlow(flowCode());
  const bar = document.createElement('div');
  bar.className = 'dtools';
  bar.innerHTML = g
    ? `<button data-a="step" title="Add a step after the selected box">+ Step</button>
       <button data-a="decision" title="Add a Yes/No question after the selected box">+ Decision</button>
       <button data-a="connect" title="Draw an arrow from the selected box to another box">Connect</button>
       <button data-a="rename" title="Change the text of the selected box (or double-click it)">Rename</button>
       <button data-a="delete" title="Remove the selected box">Delete</button>
       <span class="sep"></span>
       <button data-a="dir">${g.dir === 'LR' ? '↓ Top-down' : '→ Left-right'}</button>
       <button data-a="undo" ${dHistory.length ? '' : 'disabled'}>Undo</button>
       <button data-a="text">Edit as text</button>
       <button data-a="draw" title="Draw the diagram again from the notes and acceptance criteria">✨ Redraw</button>
       <span class="dhint"></span>`
    : `<button data-a="draw" class="primary">✨ Draw diagram</button><button data-a="text">Edit as text</button><span class="dhint">This diagram cannot be shown - draw it again or fix the text.</span>`;
  const ask = document.createElement('div');
  ask.className = 'dinput';
  ask.hidden = true;
  ask.innerHTML = '<label></label><input type="text"><button data-a="ok" class="primary">OK</button><button data-a="cancel">Cancel</button>';
  const ai = document.createElement('div');
  ai.className = 'dai';
  ai.innerHTML = '<input type="text" placeholder="Change it with AI - e.g. add an OTP check after login"><button data-a="ai">Apply</button>';
  body.prepend(bar, ask);
  body.append(ai);
  if (dSel && g && !g.nodes.has(dSel)) dSel = null;
  showSelection();
}

function dHint(text) {
  const h = $('#doc .sec[data-n="4"] .dhint');
  if (h) h.textContent = text;
}

function showSelection() {
  const sec = $('#doc .sec[data-n="4"]');
  if (!sec) return;
  sec.querySelectorAll('g.node').forEach((n) => n.classList.toggle('sel', !!dSel && nodeIdFromSvg(n) === dSel));
  const g = parseFlow(flowCode());
  dHint(dMode?.type === 'connect' ? 'Now click the box the arrow should go to' : dSel && g?.nodes.get(dSel) ? `Selected: ${g.nodes.get(dSel).label}` : 'Click a box to select it');
}

function askLabel(label, value, cb) {
  const box = $('#doc .sec[data-n="4"] .dinput');
  box.hidden = false;
  box.querySelector('label').textContent = label;
  const inp = box.querySelector('input');
  inp.value = value || '';
  inp.focus();
  inp.select();
  dAsk = cb;
}

function diagramClick(e) {
  const sec = $('#doc .sec[data-n="4"]');
  const a = e.target.closest('[data-a]')?.dataset.a;
  if (!a) {
    if (!e.target.closest('svg')) return;
    const id = nodeIdFromSvg(e.target);
    if (dMode?.type === 'connect' && id) {
      const from = dMode.from;
      dMode = null;
      if (id === from) return showSelection();
      return askLabel('Arrow label (optional, e.g. Yes)', '', (l) => editFlow((g) => connect(g, from, id, l)));
    }
    dSel = id;
    return showSelection();
  }
  const g = parseFlow(flowCode());
  const need = () => {
    if (!dSel) {
      toast('Click a box in the diagram first.');
      return false;
    }
    return true;
  };
  switch (a) {
    case 'start':
      return setFlow('flowchart TD\n  A(["Start"]) --> B["First step"]');
    case 'draw':
      return drawDiagram();
    case 'text':
      return startEdit(sec);
    case 'step':
      return askLabel('New step', '', (l) => editFlow((gg) => { dSel = addAfter(gg, dSel, l); }));
    case 'decision':
      return askLabel('Yes/No question', 'Is it valid?', (l) => editFlow((gg) => { dSel = addDecision(gg, dSel, l); }));
    case 'connect':
      if (!need()) return;
      dMode = { type: 'connect', from: dSel };
      return showSelection();
    case 'rename':
      if (!need()) return;
      return askLabel('New text', g?.nodes.get(dSel)?.label || '', (l) => editFlow((gg) => rename(gg, dSel, l)));
    case 'delete':
      if (!need()) return;
      { const id = dSel; dSel = null; return editFlow((gg) => removeNode(gg, id)); }
    case 'dir':
      return editFlow((gg) => { gg.dir = gg.dir === 'LR' ? 'TD' : 'LR'; });
    case 'undo': {
      if (!dHistory.length) return;
      S.sections[4] = dHistory.pop();
      return save().then(() => renderSection(4)).then(renderReadiness);
    }
    case 'ok': {
      const v = sec.querySelector('.dinput input').value;
      const cb = dAsk;
      dAsk = null;
      sec.querySelector('.dinput').hidden = true;
      return cb && cb(v);
    }
    case 'cancel':
      dAsk = null;
      dMode = null;
      sec.querySelector('.dinput').hidden = true;
      return showSelection();
    case 'ai': {
      const req = sec.querySelector('.dai input').value.trim();
      if (!req) return toast('Type the change first, e.g. "add an OTP check after login".');
      return run(async () => {
        if (!engine) needSetup();
        status('Changing the diagram…');
        const out = await ask(engine, { system: SYSTEM_BA, signal: aiCtrl?.signal, user: diagramChangePrompt(flowCode(), req), maxTokens: 1500 });
        const code = extractMermaid(out) || extractMermaid(ensureMermaidFence(stripOuterFence(out)));
        if (!/^(flowchart|graph)\s/i.test(code)) throw new Error('The AI did not return a diagram. Try saying it differently.');
        await setFlow(code);
        await repairDiagram();
        status('Diagram updated. Press Undo to go back.');
      });
    }
  }
}

$('#doc').addEventListener('dblclick', (e) => {
  if (!e.target.closest('.sec[data-n="4"] svg')) return;
  const id = nodeIdFromSvg(e.target);
  if (!id) return;
  dSel = id;
  showSelection();
  const g = parseFlow(flowCode());
  askLabel('New text', g?.nodes.get(id)?.label || '', (l) => editFlow((gg) => rename(gg, id, l)));
});
$('#doc').addEventListener('keydown', (e) => {
  if (!e.target.closest('.dinput, .dai')) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    e.target.closest('.dinput, .dai').querySelector('[data-a="ok"], [data-a="ai"]').click();
  }
  if (e.key === 'Escape') e.target.closest('.dinput')?.querySelector('[data-a="cancel"]').click();
});

// ---------- design links: always in "UI/UX & design assets" ----------
async function applyDesignLinks() {
  const links = parseLinks(S.designLinks);
  if (!links.length || !hasTicket(S.sections)) return;
  const next = ensureDesignLinks(S.sections[SEC.ui], links);
  if (next === S.sections[SEC.ui]) return;
  S.sections[SEC.ui] = next;
  await save();
  await renderSection(SEC.ui);
  renderReadiness();
}
$('#design-links').addEventListener('input', (e) => {
  S.designLinks = e.target.value;
  save();
  const n = parseLinks(S.designLinks).length;
  $('#design-count').textContent = n ? `${n} link${n > 1 ? 's' : ''}` : '';
});
$('#design-links').addEventListener('change', () => applyDesignLinks().then(() => {
  if (parseLinks(S.designLinks).length && hasTicket(S.sections)) toast('Design link added to "UI/UX & design assets".');
}));

// ---------- writing the ticket in parts ----------
function inputBlock() {
  let s = S.input.trim();
  const links = parseLinks(S.designLinks);
  if (links.length) s += `\n\nDESIGN LINKS (Figma / XD / prototypes):\n${links.join('\n')}`;
  if (S.images.length) {
    s += `\n\n${S.images.length} screenshot(s) attached${engine?.mode === 'cloud' ? ' (see images)' : ' (not visible to you - describe them as Screenshot 1, 2… with "(assumed)")'}.`;
  }
  return s;
}

const isLocal = () => engine && engine.mode !== 'cloud';

// Show text in a section while the AI is still writing it (no diagram drawing yet).
function previewSection(n, md) {
  const body = $(`#doc .sec[data-n="${n}"] .body`);
  if (!body || $(`#doc .sec[data-n="${n}"]`).classList.contains('editing')) return;
  body.innerHTML = renderMarkdown(md).replace(/<div class="mermaid-block"[^>]*><\/div>/g, '<p class="fine">Drawing the diagram…</p>') + '<span class="typing">▍</span>';
}

async function writeParts(parts, input, instruction) {
  S.pending = parts.flatMap((p) => p.sections);
  await renderDoc();
  const started = Date.now();
  const short = isLocal();
  const runPart = async (p, i) => {
    const label = `Writing ${p.label}… (${i + 1}/${parts.length})`;
    status(label);
    const tick = setInterval(() => {
      const sec = Math.round((Date.now() - started) / 1000);
      if (busyNow && $('#status').textContent.startsWith('Writing')) status(`${label} · ${sec}s`);
    }, 1000);
    let lastPaint = 0;
    let lastText = '';
    try {
      // Small context for local AI: only what this part needs.
      const ctx = p.id === 'core' || p.id === 'fix' ? '' : short ? compactContext(S.sections, p.sections[0], '') : ticketToMarkdown(S.sections);
      const out = stripOuterFence(await askStreamBA(partPrompt(p, input, instruction, ctx, { short }), {
        maxTokens: 2000,
        onText: (text) => {
          lastText = text;
          if (Date.now() - lastPaint < 250) return;
          lastPaint = Date.now();
          const got = parseSections(stripOuterFence(text));
          for (const n of p.sections) {
            const md = got[n] ?? (p.sections.length === 1 && !/^#{1,4}\s*\d/m.test(text) ? text : null);
            if (md) previewSection(n, md);
          }
        }
      }));
      const got = parseSections(out);
      for (const n of p.sections) {
        if (got[n]) S.sections[n] = got[n];
        else if (p.sections.length === 1) S.sections[n] = n === 4 ? ensureMermaidFence(out) : out;
        S.pending = S.pending.filter((x) => x !== n);
        await renderSection(n);
      }
      renderReadiness();
      await save();
    } catch (e) {
      // Stopped (or failed) half-way: keep what the AI had already written.
      const got = parseSections(stripOuterFence(lastText));
      for (const n of p.sections) {
        const md = got[n] ?? (p.sections.length === 1 && lastText.trim() && !/^#{1,4}\s*\d/m.test(lastText) ? lastText : null);
        if (md && md.trim() && !(S.sections[n] || '').trim()) S.sections[n] = n === SEC.flow ? ensureMermaidFence(md.trim()) : md.trim();
      }
      await save();
      throw e;
    } finally {
      clearInterval(tick);
    }
  };
  const core = parts.find((p) => p.id === 'core');
  const rest = parts.filter((p) => p.id !== 'core');
  let i = 0;
  if (core) await runPart(core, i++);
  if (isLocal()) {
    for (const p of rest) await runPart(p, i++); // local AI works on one thing at a time
  } else {
    await Promise.all(rest.map((p) => runPart(p, i++)));
  }
  S.pending = [];
  await applyDesignLinks();
  await repairDiagram();
  if (parts.some((p) => p.sections.includes(SEC.flow))) await ensureDiagram();
}

// Always end with a diagram: if the AI's one is missing or broken, draw a
// simple one from the acceptance criteria (no AI needed).
async function ensureDiagram() {
  const broken = $('#doc .sec[data-n="4"] .mermaid-block[data-error]');
  if (extractMermaid(S.sections[SEC.flow] || '') && !broken) return false;
  S.sections[SEC.flow] = '```mermaid\n' + flowFromCriteria(S.sections[SEC.ac] || S.input, (S.sections[SEC.title] || '').split('\n')[0]) + '\n```';
  await save();
  await renderSection(SEC.flow);
  toast('Drew a simple diagram from the acceptance criteria. Use the buttons to adjust it.');
  return true;
}

function drawDiagram() {
  return run(async () => {
    if (!engine) needSetup();
    if (S.sections[SEC.flow]) dHistory.push(S.sections[SEC.flow]);
    S.sections[SEC.flow] = '';
    const links = parseLinks(S.designLinks);
    await writeParts(
      [{ id: 'flow', label: 'flow diagram', sections: [SEC.flow] }],
      `NOTES:\n${S.input.trim() || '(none)'}\n\nACCEPTANCE CRITERIA:\n${S.sections[SEC.ac] || '(none)'}` + (links.length ? `\n\nDESIGN LINKS:\n${links.join('\n')}` : ''),
      'Draw the flow diagram for this Jira ticket: the happy path, alternate paths and error paths from the acceptance criteria.'
    );
    status('Diagram drawn. Click a box to change it, or press Undo to go back.');
  });
}

async function repairDiagram() {
  const block = $('#doc .sec[data-n="4"] .mermaid-block[data-error]');
  if (!block) return;
  status('Fixing the flow diagram…');
  const code = extractMermaid(S.sections[4]) || S.sections[4];
  try {
    const out = await askBA(fixMermaidPrompt(code, block.dataset.error), { maxTokens: 1200 });
    const fixed = extractMermaid(out) || ensureMermaidFence(stripOuterFence(out));
    S.sections[4] = fixed.startsWith('```') ? fixed : '```mermaid\n' + fixed + '\n```';
    await save();
    await renderSection(4);
  } catch (e) {}
}

// ---------- website access: asked once per site, when first needed ----------
async function ensureSiteAccess(url) {
  let u;
  try { u = new URL(url); } catch (e) { throw new Error('That does not look like a web link.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('SpecWhisper can only open normal web pages (http or https).');
  const origins = [`${u.origin}/*`];
  // request() is called straight from the click so Chrome still sees the user's press;
  // if the site is already allowed it returns true at once without a prompt.
  status(`Chrome may ask to let SpecWhisper read ${u.hostname} - choose Allow.`);
  const ok = await chrome.permissions.request({ origins });
  if (!ok) throw new Error(`SpecWhisper needs your permission to open ${u.hostname}. Press the button again and choose Allow when Chrome asks.`);
  return true;
}

// ---------- start panel: three clear choices ----------
const BIG_BUTTONS = ['#go-new', '#go-jira', '#go-record'];

function setMode(mode, focus = true) {
  S.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.setAttribute('aria-selected', b.dataset.mode === mode);
  });
  document.querySelectorAll('.start .pane').forEach((p) => (p.hidden = p.dataset.pane !== mode));
  if (focus) ({ new: $('#input'), jira: $('#jira-link'), record: $('#app-link') })[mode]?.focus();
  save();
}
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

const DESIGN_HOST = /(^|\.)(figma\.com|xd\.adobe\.com|miro\.com|invisionapp\.com|zeplin\.io|framer\.com)$/i;

// If someone pastes a single link into the notes, move it where it belongs.
function autoRoute() {
  const intent = detectIntent(S.input, S.images.length);
  if (intent.kind === 'jira') {
    $('#jira-link').value = S.jiraLink = intent.link;
    $('#input').value = S.input = '';
    setMode('jira');
    toast('That is a Jira link - switched to "Improve a Jira ticket".');
  } else if (intent.kind === 'url') {
    let host = '';
    try { host = new URL(intent.url).hostname; } catch (e) {}
    $('#input').value = S.input = '';
    if (DESIGN_HOST.test(host)) {
      const el = $('#design-links');
      el.value = S.designLinks = [S.designLinks, intent.url].filter(Boolean).join(' ');
      el.dispatchEvent(new Event('input'));
      toast('Design link moved to the Design link box.');
    } else {
      $('#app-link').value = S.appLink = intent.url;
      setMode('record');
      toast('That is an app link - switched to "Record app flow".');
    }
  }
  return intent;
}

async function run(fn) {
  if (busyNow) {
    toast('Please wait - or press Stop to end the current AI step.');
    return;
  }
  busyNow = true;
  aiCtrl = new AbortController();
  BIG_BUTTONS.forEach((b) => ($(b).disabled = true));
  $('#stop-ai').hidden = false;
  document.body.classList.add('ai-busy');
  try {
    await fn();
  } catch (e) {
    if (e.name === 'AbortError' || aiCtrl?.signal.aborted) {
      status('Stopped. Everything already written is kept.');
    } else {
      if (!e.quiet) {
        console.error(e);
        toast(e.message || String(e), true);
      }
      status(e.message || String(e), true);
    }
  } finally {
    busyNow = false;
    aiCtrl = null;
    BIG_BUTTONS.forEach((b) => ($(b).disabled = false));
    $('#stop-ai').hidden = true;
    document.body.classList.remove('ai-busy');
    // Never leave loading bars behind after a stop or an error.
    const left = S.pending || [];
    S.pending = [];
    for (const n of left) await renderSection(n);
    renderReadiness();
  }
}
$('#stop-ai').addEventListener('click', () => {
  aiCtrl?.abort();
  status('Stopping…');
});

$('#go-new').addEventListener('click', () =>
  run(async () => {
    if (!S.input.trim() && !S.images.length) throw new Error('Add your notes or a screenshot first.');
    if (!engine) needSetup();
    return createTicket();
  })
);
$('#go-jira').addEventListener('click', () =>
  run(async () => {
    const link = $('#jira-link').value.trim();
    if (!link) throw new Error('Paste the Jira ticket link first.');
    if (!parseJiraLink(link)) throw new Error('That is not a Jira ticket link. It should look like …/browse/ABC-123.');
    await ensureSiteAccess(parseJiraLink(link).origin); // Chrome asks once for this Jira site
    if (!engine) needSetup();
    return reviewJira(link);
  })
);
$('#go-record').addEventListener('click', () =>
  run(async () => {
    let url = $('#app-link').value.trim();
    if (!url) throw new Error('Paste the app or website link first.');
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    await ensureSiteAccess(url); // Chrome asks once for this app's site
    return startRecording(url);
  })
);
$('#jira-link').addEventListener('input', (e) => { S.jiraLink = e.target.value; save(); });
$('#app-link').addEventListener('input', (e) => { S.appLink = e.target.value; save(); });
['#jira-link', '#app-link'].forEach((id) =>
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(id === '#jira-link' ? '#go-jira' : '#go-record').click(); })
);

async function createTicket() {
  if (hasTicket(S.sections) && !confirm('Replace the current ticket with a new one from these notes?')) return;
  S.sections = {};
  S.collapsed = {};
  S.review = '';
  S.original = '';
  $('#review').hidden = true;
  $('#doc').innerHTML = '';
  await writeParts(WRITE_PARTS, inputBlock());
  status('Main sections written. Open any other section and click ✨ Fill with AI to write it.');
}

// ---------- Jira review ----------
async function fetchIssue(base, key) {
  for (const url of issueApiUrls(base, key)) {
    const res = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
    const json = (res.headers.get('content-type') || '').includes('json');
    if (res.ok && json) return normalizeIssue(await res.json());
    if (res.status === 401 || res.status === 403 || (res.ok && !json)) break;
  }
  return null;
}

async function fetchIssueInTab(tabId, base, key) {
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [issueApiUrls(base, key)],
    func: async (urls) => {
      for (const u of urls) {
        try {
          const r = await fetch(u, { credentials: 'include', headers: { Accept: 'application/json' } });
          if (r.ok && (r.headers.get('content-type') || '').includes('json')) return await r.json();
        } catch (e) {}
      }
      return null;
    }
  });
  return result ? normalizeIssue(result) : null;
}

async function readJira(link) {
  const p = parseJiraLink(link);
  let issue = await fetchIssue(p.base, p.key).catch(() => null);
  if (issue) return issue;
  for (const t of await chrome.tabs.query({ url: `${p.origin}/*` })) {
    issue = await fetchIssueInTab(t.id, p.base, p.key).catch(() => null);
    if (issue) return issue;
  }
  throw new Error('Could not read that ticket. Make sure you are logged in to Jira in this browser, then try again.');
}

async function reviewJira(link) {
  status('Reading the Jira ticket…');
  const issue = await readJira(link);
  S.original = issueToText(issue);
  const before = checkReadiness(S.original);
  $('#review').hidden = false;
  $('#orig-score').textContent = `Original: ${before.verdict} · ${before.score}%`;
  $('#orig-score').className = 'pill ' + (before.score >= 85 ? 'good' : before.score >= 55 ? 'warn' : 'bad');
  await renderMd($('#orig-body'), S.original);
  $('#review-body').innerHTML = '<div class="skeleton"></div><div class="skeleton w80"></div>';
  status(`Reviewing ${issue.key}…`);
  S.review = stripOuterFence(await askBA(reviewPrompt(S.original), { maxTokens: 2000 }));
  await renderMd($('#review-body'), S.review);
  await save();
  S.sections = {};
  S.collapsed = {};
  $('#doc').innerHTML = '';
  await writeParts(
    WRITE_PARTS,
    `EXISTING TICKET:\n${S.original}\n\nREVIEW FINDINGS:\n${S.review}`,
    'Rewrite part of this existing Jira ticket in the standard format. Keep every fact from the existing ticket and fix the gaps from the review.'
  );
  status(`Done. The improved version of ${issue.key} is on the right.`);
}

// ---------- Fix gaps ----------
$('#ai-note-close').addEventListener('click', () => {
  S.noteClosed = true;
  $('#ai-note').hidden = true;
  save();
});

// Fix gaps: improve at most 2 sections that already have text, in one short AI call.
// Gaps in empty sections are not filled here (too slow on local AI) - the BA uses
// ✨ Fill with AI on those, one by one.
const FIX_MAX = 2;
function gapPlan() {
  const r = checkReadiness(readinessText(S.sections));
  const failed = r.checks.filter((c) => !c.pass);
  const filled = (n) => (S.sections[n] || '').trim() && !isNotApplicable(S.sections[n]);
  const bySection = new Map();
  for (const c of failed) {
    if (c.id === 'vague') {
      // only the sections that actually contain the vague words
      for (let n = 1; n <= TITLES.length; n++) {
        if (n !== SEC.flow && filled(n) && findVagueWords(S.sections[n]).length) {
          bySection.set(n, [...(bySection.get(n) || []), `${c.name}: ${c.hint}`]);
        }
      }
      continue;
    }
    const n = CHECK_TO_SECTION[c.id];
    if (n && n !== SEC.flow && filled(n)) bySection.set(n, [...(bySection.get(n) || []), `${c.name}: ${c.hint}`]);
  }
  const fixable = [...bySection.keys()].sort((x, y) => x - y);
  const emptyGaps = failed.filter((c) => c.id !== 'vague' && CHECK_TO_SECTION[c.id] && !filled(CHECK_TO_SECTION[c.id]));
  return { failed, fixable, now: fixable.slice(0, FIX_MAX), bySection, emptyGaps };
}

function updateFixButton() {
  const btn = $('#fix');
  if (!btn || busyNow) return;
  const plan = gapPlan();
  btn.hidden = !plan.failed.length;
  btn.textContent = plan.fixable.length ? `Fix gaps (${plan.fixable.length})` : 'Fix gaps';
  btn.title = plan.fixable.length
    ? `Improves ${plan.now.map((n) => TITLES[n - 1]).join(' and ')}${plan.fixable.length > FIX_MAX ? ' - press again for the next ones' : ''}`
    : 'The remaining gaps are in empty sections - use ✨ Fill with AI on them';
}

$('#fix').addEventListener('click', () =>
  run(async () => {
    if (!engine) needSetup();
    const plan = gapPlan();
    if (!plan.failed.length) return toast('No gaps left.');
    if (!plan.now.length) {
      const n = CHECK_TO_SECTION[plan.emptyGaps[0]?.id];
      if (n) {
        if (isClosed(n)) setClosed(n, false);
        $(`#doc .sec[data-n="${n}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const where = [...new Set(plan.emptyGaps.map((c) => CHECK_TO_SECTION[c.id]))].slice(0, 3).map((x) => TITLES[x - 1]).join(', ');
      status(`The written sections have no gaps. The rest are in empty sections (${where}…) - click ✨ Fill with AI on each one.`);
      toast('The remaining gaps are in empty sections. Click ✨ Fill with AI on each one.');
      return;
    }
    const gaps = plan.now.map((n) => `${TITLES[n - 1]}:\n${plan.bySection.get(n).map((g) => `- ${g}`).join('\n')}`).join('\n\n');
    // Small input: the notes, the story, and only the sections being improved.
    const current = plan.now.map((n) => `## ${n}. ${TITLES[n - 1]}\n${S.sections[n]}`).join('\n\n');
    const input = `NOTES:\n${S.input.trim().slice(0, 1200) || '(none)'}\n\nTITLE: ${(S.sections[SEC.title] || '').split('\n')[0]}\nSTORY: ${(S.sections[SEC.story] || '').slice(0, 300)}\n\nCURRENT TEXT OF THESE SECTIONS:\n${current}\n\nGAPS TO FIX:\n${gaps}`;
    const names = plan.now.map((n) => TITLES[n - 1]).join(' and ');
    await writeParts(
      [{ id: 'fix', label: `fixing ${names}`, sections: plan.now }],
      input,
      'Improve these sections of a Jira ticket so the listed gaps are fixed. Keep everything that is already correct and only add what is missing.'
    );
    const after = gapPlan();
    status(after.fixable.length
      ? `Improved ${names}. Press Fix gaps again for the next ${Math.min(after.fixable.length, FIX_MAX)} section${after.fixable.length > 1 ? 's' : ''}.`
      : after.failed.length
        ? `Improved ${names}. The remaining gaps are in empty sections - use ✨ Fill with AI on them.`
        : `Improved ${names}. No gaps left.`);
  })
);

// ---------- Copy for Jira / diagram / download ----------
async function svgToPng(svg) {
  const clone = svg.cloneNode(true);
  const vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
  const w = vb[2] || svg.getBoundingClientRect().width || 600;
  const h = vb[3] || svg.getBoundingClientRect().height || 400;
  clone.setAttribute('width', w);
  clone.setAttribute('height', h);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(clone));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * 2);
  c.height = Math.ceil(h * 2);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

async function copyDiagram(container) {
  const svg = container.querySelector('.mermaid-block svg');
  if (!svg) throw new Error('There is no diagram to copy yet.');
  const canvas = await svgToPng(svg);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  toast('Diagram copied as an image. Paste it into Jira with Ctrl+V.');
}

$('#copy').addEventListener('click', () =>
  run(async () => {
    const md = stripMarkers(ticketToMarkdown(S.sections));
    // Rich copy: Jira keeps headings, lists and tables when HTML is pasted.
    const parts = [];
    for (let n = 1; n <= TITLES.length; n++) {
      const box = document.createElement('div');
      box.innerHTML = renderMarkdown(stripMarkers(S.sections[n] || ''));
      for (const b of box.querySelectorAll('.mermaid-block')) {
        const live = $(`#doc .sec[data-n="${n}"] .mermaid-block svg`);
        if (live) {
          const canvas = await svgToPng(live);
          b.outerHTML = `<p><img src="${canvas.toDataURL('image/png')}" alt="Flow diagram"></p><p><em>Flow diagram: if the picture does not appear, press "Copy diagram" in SpecWhisper and paste it here.</em></p>`;
        } else {
          b.outerHTML = `<pre>${esc(b.dataset.code || '')}</pre>`;
        }
      }
      parts.push(`<h2>${n}. ${esc(TITLES[n - 1])}</h2>${box.innerHTML}`);
    }
    const html = parts.join('');
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([md], { type: 'text/plain' })
      })
    ]);
    toast('Copied. In Jira, click into Description and press Ctrl+V.');
  })
);

$('#copy-img').addEventListener('click', () => run(() => copyDiagram($('#doc .sec[data-n="4"]'))));

$('#download').addEventListener('click', () => {
  const md = stripMarkers(ticketToMarkdown(S.sections));
  const title = (S.sections[1] || 'ticket').split('\n')[0].replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'ticket';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  a.download = `${title}.md`;
  a.click();
});

// ---------- Recording ----------
let lastRec = null;

async function startRecording(url) {
  const tab = await chrome.tabs.create({ url, active: true });
  await chrome.runtime.sendMessage({ sw: 'rec-start', tabId: tab.id, url });
  S.flowFor = url;
  await save();
  status('Recording in the new tab. Click through the journey, then press Stop on that page.');
}

$('#rec-stop').addEventListener('click', () => chrome.runtime.sendMessage({ sw: 'rec-stop' }));
// Chrome only allows screenshots of a page with all-sites access, so it is asked
// for here, when the BA wants screenshots - never at install.
$('#shots-allow').addEventListener('click', async () => {
  const ok = await chrome.permissions.request({ origins: ['<all_urls>'] });
  $('#shots-ask').hidden = ok;
  toast(ok ? 'Screenshots allowed. The next steps you click will include a screenshot.' : 'Screenshots not allowed - the recording continues without them.', !ok);
});

async function renderRecording(rec, justStopped) {
  lastRec = rec;
  const has = rec?.steps?.length;
  $('#rec-live').hidden = !rec?.active;
  const shotsMissing = !!rec?.steps?.some((x) => x.shotError);
  $('#shots-ask').hidden = !(rec?.active && shotsMissing);
  if (rec?.active) {
    $('#rec-count').textContent = `Recording in the other tab… ${rec.steps.length} step${rec.steps.length === 1 ? '' : 's'}` +
      (rec.injectError ? ' - a page on another website could not be recorded' : '');
  }
  $('#flow').hidden = !(has && !rec.active);
  if (!has || rec.active) return;

  await renderMd($('#flow-diagram'), '```mermaid\n' + stepsToMermaid(rec.steps) + '\n```');
  const ol = $('#flow-steps');
  ol.innerHTML = '';
  for (const s of rec.steps) {
    const li = document.createElement('li');
    const t = document.createElement('div');
    t.textContent = stepText(s);
    const m = document.createElement('div');
    m.className = 'meta';
    m.textContent = s.type === 'navigate' ? s.url : s.selector || '';
    li.append(t, m);
    if (s.shot) {
      const img = document.createElement('img');
      img.src = s.shot;
      img.addEventListener('click', () => openLightbox(s.shot));
      li.appendChild(img);
    }
    ol.appendChild(li);
  }
  if (S.compare) await renderMd($('#flow-compare'), S.compare);
  else $('#flow-compare').innerHTML = '';

  if (justStopped) {
    if (!ticketHasContent()) {
      status('Recording saved. Press "📝 Write ticket from this recording" to turn it into a ticket.');
      $('#flow').scrollIntoView({ behavior: 'smooth' });
      $('#flow-write').classList.add('pulse');
      return;
    }
    status('Recording saved.');
    if (engine) {
      run(async () => {
        status('Comparing the recorded flow with your ticket…');
        $('#flow-compare').innerHTML = '<div class="skeleton"></div><div class="skeleton w80"></div>';
        S.compare = stripOuterFence(await ask(engine, {
          system: SYSTEM_BA,
          signal: aiCtrl?.signal,
          user: comparePrompt(ticketToMarkdown(S.sections), stepsToMarkdown(rec.steps), rec.startUrl),
          images: engine.mode === 'cloud' ? tidySteps(rec.steps).filter((s) => s.shot).slice(-4).map((s) => s.shot) : [],
          maxTokens: 2500
        }));
        await save();
        await renderMd($('#flow-compare'), S.compare);
        status('Compared. See "Current vs expected" under Recorded flow.');
        $('#flow').scrollIntoView({ behavior: 'smooth' });
      });
    } else {
      $('#flow').scrollIntoView({ behavior: 'smooth' });
    }
  }
}

// More than just a diagram? (title, story, criteria…)
const ticketHasContent = () => TITLES.length - emptySections().length - ((S.sections[SEC.flow] || '').trim() ? 1 : 0) >= 2;

$('#flow-write').addEventListener('click', () => {
  $('#flow-write').classList.remove('pulse');
  run(async () => {
    if (!lastRec?.steps?.length) throw new Error('Record a flow first.');
    if (!engine) needSetup();
    if (ticketHasContent() && !confirm('Replace the current ticket with one written from this recording?')) return;
    S.sections = { [SEC.flow]: '```mermaid\n' + stepsToMermaid(lastRec.steps) + '\n```' };
    S.collapsed = {};
    S.review = '';
    S.original = '';
    $('#review').hidden = true;
    $('#doc').innerHTML = '';
    const links = parseLinks(S.designLinks);
    const input = `RECORDED USER FLOW on the real app (start page ${lastRec.startUrl || ''}):\n${stepsToMarkdown(lastRec.steps)}` +
      (S.input.trim() ? `\n\nBA NOTES:\n${S.input.trim()}` : '') +
      (links.length ? `\n\nDESIGN LINKS:\n${links.join('\n')}` : '');
    extraImages = engine.mode === 'cloud' ? tidySteps(lastRec.steps).filter((x) => x.shot).slice(0, 4).map((x) => x.shot) : null;
    try {
      await writeParts(
        WRITE_PARTS.filter((p) => p.id !== 'flow'),
        input,
        'Write part of a Jira ticket for the user journey shown in this recording of the real app. Describe the expected behaviour from what the app did. Values shown as •••• were masked on purpose. Anything not visible in the recording must be marked "(assumed)".'
      );
    } finally {
      extraImages = null;
    }
    status('Ticket written from the recording. Check the highlighted "assumed" parts, then press Copy for Jira.');
    $('#doc-wrap').scrollIntoView({ behavior: 'smooth' });
  });
});

$('#flow-use').addEventListener('click', async () => {
  if (!lastRec) return;
  S.sections[4] = '```mermaid\n' + stepsToMermaid(lastRec.steps) + '\n```';
  await save();
  await renderDoc();
  toast('The recorded flow is now the ticket\'s flow diagram.');
});
$('#flow-tc').addEventListener('click', () => {
  if (!lastRec) return;
  const first = tidySteps(lastRec.steps).find((s) => s.type === 'navigate');
  const name = first?.title || 'recorded flow';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([stepsToTestCase(lastRec.steps, name)], { type: 'text/markdown' }));
  a.download = `tc-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`;
  a.click();
});

// ---------- input: text, pasted / dropped screenshots ----------
async function addImageFile(file) {
  const url = await new Promise((r) => {
    const fr = new FileReader();
    fr.onload = () => r(fr.result);
    fr.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, 1400 / img.width);
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  S.images.push(c.toDataURL('image/jpeg', 0.82));
  await save();
  renderThumbs();
}

function renderThumbs() {
  const box = $('#thumbs');
  box.innerHTML = '';
  S.images.forEach((src, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = `<img alt="Screenshot ${i + 1}"><button title="Remove">✕</button>`;
    d.querySelector('img').src = src;
    d.querySelector('img').addEventListener('click', () => openLightbox(src));
    d.querySelector('button').addEventListener('click', async () => {
      S.images.splice(i, 1);
      await save();
      renderThumbs();
    });
    box.appendChild(d);
  });
}

attachGhost($('#input'), ghostOpts(null));
$('#input').addEventListener('input', (e) => {
  S.input = e.target.value;
  save();
});
$('#input').addEventListener('paste', (e) => {
  setTimeout(autoRoute, 0); // a pasted Jira, app or design link goes to the right place
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (files.length) {
    e.preventDefault();
    files.forEach(addImageFile);
    toast('Screenshot added');
  }
});
const drop = $('#drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')).forEach(addImageFile);
});

function addText(text, from, url) {
  const ta = $('#input');
  const head = from ? `\n\n--- From: ${from}${url ? ` (${url})` : ''} ---\n` : '\n\n';
  ta.value = (ta.value.trim() ? ta.value.trimEnd() + head : '') + text.trim();
  S.input = ta.value;
  save();
}

// ---------- header: AI chip, new ticket, one-time setup ----------
$('#ai-chip').addEventListener('click', async () => {
  const menu = $('#ai-menu');
  if (!menu.hidden) return (menu.hidden = true);
  menu.hidden = false;
  const cur = engine?.mode || (aiCfg.choice === 'auto' ? 'builtin' : aiCfg.choice);
  menu.querySelectorAll('input[name=ai]').forEach((r) => (r.checked = r.value === cur));
  $('#ac-on').checked = aiCfg.autocomplete !== false;
  $('#key-in').value = '';
  $('#key-in').placeholder = detectProvider(aiCfg.key) ? 'Key saved - paste a new one to replace it' : 'sk-ant-…, sk-… or AIza…';
  const [bi, models] = await Promise.all([builtInStatus(), ollamaModels(aiCfg.ollamaUrl)]);
  const biOk = bi !== 'unavailable';
  $('#opt-builtin').disabled = !biOk;
  $('#opt-builtin-note').textContent = biOk ? 'Free · private · slower (about 10-60 s per answer)' : 'Not available on this computer (needs Chrome 138+ and 16 GB RAM)';
  const sel = $('#ollama-model');
  sel.innerHTML = (models || []).map((m) => `<option>${esc(m)}</option>`).join('');
  if (aiCfg.ollamaModel && models?.includes(aiCfg.ollamaModel)) sel.value = aiCfg.ollamaModel;
  $('#opt-ollama').disabled = !models?.length;
  sel.hidden = !models?.length;
  $('#opt-ollama-note').textContent = models === null ? 'Not running on this computer' : models.length ? 'Free · uses a model you installed' : 'Running, but no models installed';
  // SpecWhisper can't install Ollama: show where the short set-up steps are
  $('#ollama-help').hidden = Boolean(models?.length);
});
$('#ai-save').addEventListener('click', async () => {
  try {
    const choice = $('#ai-menu input[name=ai]:checked')?.value || 'auto';
    const newKey = $('#key-in').value.trim();
    if (newKey && !detectProvider(newKey)) throw new Error('That key was not recognised. Use a Claude (sk-ant-…), OpenAI (sk-…) or Gemini (AIza…) key.');
    if (choice === 'cloud' && !newKey && !detectProvider(aiCfg.key)) throw new Error('Paste your AI key first.');
    await saveAi({
      choice,
      key: newKey || aiCfg.key,
      ollamaModel: $('#ollama-model').value || aiCfg.ollamaModel,
      autocomplete: $('#ac-on').checked
    });
    $('#ai-menu').hidden = true;
    $('#setup').hidden = !!engine || $('#setup').hidden;
    toast(engine ? `Using ${engineLabel(engine).replace('AI: ', '')}` : 'That AI is not available - pick another one.', !engine);
  } catch (e) {
    toast(e.message, true);
  }
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#ai-menu, #ai-chip')) $('#ai-menu').hidden = true;
});
$('#setup-save').addEventListener('click', async () => {
  try {
    const k = $('#setup-key').value.trim();
    if (!detectProvider(k)) throw new Error('That key was not recognised. Use a Claude (sk-ant-…), OpenAI (sk-…) or Gemini (AIza…) key.');
    await saveAi({ choice: 'cloud', key: k });
    $('#setup').hidden = true;
    status('');
    $(`#go-${S.mode || 'new'}`).click();
  } catch (e) { toast(e.message, true); }
});
$('#new').addEventListener('click', async () => {
  if (hasTicket(S.sections) && !confirm('Start a new ticket? The current one will be cleared.')) return;
  S = EMPTY();
  await save();
  $('#input').value = '';
  $('#design-links').value = '';
  $('#jira-link').value = '';
  $('#app-link').value = '';
  setMode('new');
  $('#review').hidden = true;
  $('#doc').innerHTML = '';
  renderThumbs();
  status('');
  await renderDoc();
  $('#input').focus();
});

function openLightbox(src) {
  $('#lightbox img').src = src;
  $('#lightbox').hidden = false;
}
$('#lightbox').addEventListener('click', () => ($('#lightbox').hidden = true));

// ---------- live updates from the background ----------
async function drainInbox() {
  const { [KEY.inbox]: inbox = [] } = await chrome.storage.local.get(KEY.inbox);
  if (!inbox.length) return;
  await chrome.storage.local.set({ [KEY.inbox]: [] });
  inbox.forEach((i) => addText(i.text, i.from, i.url));
  toast('Selected text added');
}
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch[KEY.inbox]?.newValue?.length) drainInbox();
  if (ch[KEY.rec]) {
    const was = ch[KEY.rec].oldValue;
    const now = ch[KEY.rec].newValue || { active: false, steps: [] };
    const justStopped = was?.active && !now.active;
    if (justStopped) S.compare = '';
    renderRecording(now, justStopped);
  }
});

// ---------- start ----------
(async () => {
  const stored = await chrome.storage.local.get([KEY.draft, KEY.rec]);
  const saved = stored[KEY.draft] || {};
  S = { ...EMPTY(), ...saved, sections: migrateSections(saved.sections, saved.v), v: 3, pending: [] };
  if (saved.v !== 3 && hasTicket(S.sections)) save();
  $('#input').value = S.input || '';
  $('#design-links').value = S.designLinks || '';
  $('#design-links').dispatchEvent(new Event('input'));
  $('#jira-link').value = S.jiraLink || '';
  $('#app-link').value = S.appLink || '';
  setMode(S.mode || 'new', false);
  renderThumbs();
  await loadEngine();
  if (S.original) {
    $('#review').hidden = false;
    await renderMd($('#orig-body'), S.original);
    if (S.review) await renderMd($('#review-body'), S.review);
    const b = checkReadiness(S.original);
    $('#orig-score').textContent = `Original: ${b.verdict} · ${b.score}%`;
    $('#orig-score').className = 'pill ' + (b.score >= 85 ? 'good' : b.score >= 55 ? 'warn' : 'bad');
  }
  await renderDoc();
  await renderRecording(stored[KEY.rec] || { active: false, steps: [] }, false);
  await drainInbox();
  $('#input').focus();
})();
