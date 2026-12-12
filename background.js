// SpecWhisper background service worker
// - the toolbar icon opens SpecWhisper as a full page (one tab, reused)
// - right-click "Send to SpecWhisper"
// - keeps the flow recording (steps + screenshots) in chrome.storage.local

const REC_KEY = 'sw_rec';
const INBOX_KEY = 'sw_inbox';
const MAX_STEPS = 150;
const APP_URL = chrome.runtime.getURL('app/app.html');

async function openApp() {
  const [existing] = await chrome.tabs.query({ url: APP_URL + '*' });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return existing;
  }
  return chrome.tabs.create({ url: APP_URL });
}

chrome.action.onClicked.addListener(() => openApp());

// Ollama refuses requests that carry a chrome-extension:// Origin header (403).
// Remove that header for SpecWhisper's own calls to the local Ollama, so BAs
// do not have to restart Ollama with OLLAMA_ORIGINS.
async function allowOllama() {
  const condition = (host) => ({
    urlFilter: `|http://${host}:11434/`,
    initiatorDomains: [chrome.runtime.id],
    resourceTypes: ['xmlhttprequest', 'other']
  });
  const action = { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] };
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [11434, 11435],
      addRules: [
        { id: 11434, priority: 1, action, condition: condition('localhost') },
        { id: 11435, priority: 1, action, condition: condition('127.0.0.1') }
      ]
    });
  } catch (e) {
    console.warn('[SpecWhisper] could not set the Ollama rule', e);
  }
}
allowOllama();

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'sw-send-selection', title: 'Send to SpecWhisper', contexts: ['selection'] });
  });
  if (details.reason === 'install') openApp();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'sw-send-selection' || !info.selectionText) return;
  const { [INBOX_KEY]: inbox = [] } = await chrome.storage.local.get(INBOX_KEY);
  inbox.push({ text: info.selectionText, from: tab?.title || '', url: tab?.url || '', ts: Date.now() });
  await chrome.storage.local.set({ [INBOX_KEY]: inbox });
  openApp();
});

// ---------- Flow recording ----------

let queue = Promise.resolve();
const run = (fn) => (queue = queue.then(fn).catch((e) => console.warn('[SpecWhisper]', e)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getRec() {
  const { [REC_KEY]: rec } = await chrome.storage.local.get(REC_KEY);
  return rec || { active: false, steps: [] };
}
async function setRec(rec) {
  await chrome.storage.local.set({ [REC_KEY]: rec });
}

async function inject(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['recorder.js'] });
    return true;
  } catch (e) {
    return false;
  }
}

// Chrome allows about 2 screenshots per second, and a screenshot taken while
// a page is changing can hang - so space them out and never wait more than 2.5s.
let lastShotAt = 0;
async function shot(windowId) {
  const wait = 650 - (Date.now() - lastShotAt);
  if (wait > 0) await sleep(wait);
  lastShotAt = Date.now();
  try {
    return await Promise.race([
      chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 55 }),
      sleep(2500).then(() => null)
    ]);
  } catch (e) {
    return null;
  }
}

// Screenshots run on their own queue so they never delay recording the next
// click or re-attaching the recorder after a page change.
let shotQueue = Promise.resolve();
function addShot(stepN, windowId, delay) {
  shotQueue = shotQueue
    .then(async () => {
      await sleep(delay);
      const img = await shot(windowId);
      await run(async () => {
        const rec = await getRec();
        const st = rec.steps.find((s) => s.n === stepN);
        if (!st) return;
        if (img) st.shot = img;
        else st.shotError = true;
        await setRec(rec);
      });
    })
    .catch((e) => console.warn('[SpecWhisper]', e));
}

async function pushStep(rec, step) {
  if (rec.steps.length >= MAX_STEPS) {
    rec.full = true;
    return null;
  }
  const s = { ...step, n: rec.steps.length + 1 };
  rec.steps.push(s);
  return s;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.sw) return;

  if (msg.sw === 'step') {
    run(async () => {
      const rec = await getRec();
      if (!rec.active || sender.tab?.id !== rec.tabId) return;
      const s = await pushStep(rec, msg.step);
      await setRec(rec);
      const prev = rec.steps[rec.steps.length - 2];
      const submitAfterClick = s && s.type === 'submit' && prev && prev.type === 'click' && s.ts - prev.ts < 1500;
      if (s && (s.type === 'click' || (s.type === 'submit' && !submitAfterClick))) {
        addShot(s.n, sender.tab.windowId, 500);
      }
    });
    return;
  }

  if (msg.sw === 'rec-start') {
    run(async () => {
      const tab = await chrome.tabs.get(msg.tabId);
      const rec = {
        active: true,
        tabId: tab.id,
        windowId: tab.windowId,
        startedAt: Date.now(),
        startUrl: msg.url || tab.url,
        steps: []
      };
      const first = await pushStep(rec, {
        type: 'navigate',
        url: msg.url || tab.url,
        title: tab.title || '',
        ts: Date.now()
      });
      await setRec(rec);
      if (tab.status === 'complete') {
        const ok = await inject(tab.id);
        if (!ok) {
          rec.injectError = true;
          await setRec(rec);
        }
        addShot(first.n, tab.windowId, 200);
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.sw === 'rec-stop') {
    run(async () => {
      const rec = await getRec();
      const tabId = rec.tabId;
      rec.active = false;
      rec.stoppedAt = Date.now();
      await setRec(rec);
      if (tabId) {
        chrome.scripting
          .executeScript({ target: { tabId }, func: () => window.__swRecorder && window.__swRecorder.stop() })
          .catch(() => {});
      }
      if (msg.fromPage) openApp();
      sendResponse({ ok: true });
    });
    return true;
  }
});

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (!info.url && info.status !== 'complete') return;
  run(async () => {
    const rec = await getRec();
    if (!rec.active || rec.tabId !== tabId) return;
    if (info.url) {
      const prevNav = [...rec.steps].reverse().find((s) => s.type === 'navigate');
      if (!prevNav || prevNav.url !== info.url) {
        // The title is filled in when the page finishes loading.
        await pushStep(rec, { type: 'navigate', url: info.url, title: '', ts: Date.now() });
        await setRec(rec);
      }
    }

    if (info.status === 'complete') {
      const nav = [...rec.steps].reverse().find((s) => s.type === 'navigate');
      if (nav && nav.url === tab.url && tab.title && !tab.url.includes(tab.title)) nav.title = tab.title;
      const ok = await inject(tabId);
      if (!ok) rec.injectError = true;
      await setRec(rec);
      if (nav && !nav.shot && !nav.shotError) {
        addShot(nav.n, tab.windowId, 400);
      }
    }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  run(async () => {
    const rec = await getRec();
    if (rec.active && rec.tabId === tabId) {
      rec.active = false;
      rec.stoppedAt = Date.now();
      rec.tabClosed = true;
      await setRec(rec);
    }
  });
});
