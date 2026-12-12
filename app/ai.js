// AI engines. Three choices, picked in the AI menu (default: automatic):
//   builtin - Chrome's built-in AI (Gemini Nano): free, on this computer, no key
//   ollama  - Ollama on this computer: free, uses a model you installed
//   cloud   - your own key; the provider is worked out from the key
//             (sk-ant-… = Claude, AIza… = Gemini, sk-… = OpenAI)

export const CLOUD = {
  anthropic: { label: 'Claude', model: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5', test: (k) => /^sk-ant-/.test(k) },
  gemini: { label: 'Gemini', model: 'gemini-2.5-flash', fast: 'gemini-2.5-flash', test: (k) => /^AIza/.test(k) },
  openai: { label: 'OpenAI', model: 'gpt-4.1-mini', fast: 'gpt-4.1-mini', test: (k) => /^sk-/.test(k) }
};

export function detectProvider(key) {
  const k = String(key || '').trim();
  for (const [id, p] of Object.entries(CLOUD)) if (p.test(k)) return id;
  return null;
}

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';

// "Thinking" models (qwen3, deepseek-r1…) may still wrap reasoning in <think> tags.
export function stripThinking(text) {
  return String(text || '').replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/^\s+/, '');
}

const LM_OPTS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }]
};

export async function builtInStatus() {
  if (typeof self.LanguageModel === 'undefined') return 'unavailable';
  try {
    return await self.LanguageModel.availability(LM_OPTS);
  } catch (e) {
    return 'unavailable';
  }
}

// Returns the installed Ollama models, or null if Ollama is not reachable.
export async function ollamaModels(url = DEFAULT_OLLAMA_URL) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${url.replace(/\/$/, '')}/api/tags`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const j = await res.json();
    return (j.models || []).map((m) => m.name).filter(Boolean);
  } catch (e) {
    return null;
  }
}

const BUILTIN_MAX_CHARS = 7000;
const trimFor = (engine, text) =>
  engine.mode === 'builtin' && text.length > BUILTIN_MAX_CHARS ? text.slice(0, BUILTIN_MAX_CHARS) + '\n…(trimmed)' : text;

// Built-in sessions are cached per system prompt and cloned per request (much faster).
const baseSessions = new Map();
async function builtInSession(system, onProgress) {
  if (!baseSessions.has(system)) {
    baseSessions.set(system, self.LanguageModel.create({
      ...LM_OPTS,
      initialPrompts: [{ role: 'system', content: system }],
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => onProgress && onProgress(e.loaded));
      }
    }).catch((e) => {
      baseSessions.delete(system);
      throw e;
    }));
  }
  const base = await baseSessions.get(system);
  return base.clone ? base.clone() : base;
}

const splitDataUrl = (d) => {
  const m = /^data:([^;]+);base64,(.*)$/.exec(d || '');
  return m ? { mime: m[1], b64: m[2] } : null;
};

async function readError(res, engine) {
  let detail = '';
  try {
    const j = await res.json();
    detail = j.error?.message || j.error || j.message || '';
  } catch (e) {}
  if (engine.mode === 'ollama') {
    if (res.status === 403) return 'Ollama blocked SpecWhisper. Reload SpecWhisper on chrome://extensions and try again. If it still fails, start Ollama with OLLAMA_ORIGINS="chrome-extension://*".';
    if (res.status === 404) return 'That Ollama model is not installed. Pick another one in the AI menu.';
  }
  if (res.status === 401 || res.status === 403) return 'The AI key was not accepted. Open the AI menu at the top to paste a new key.';
  if (res.status === 429) return 'The AI key has no credit left or is busy. Try again in a minute.';
  return `The AI service returned an error (${res.status}). ${typeof detail === 'string' ? detail : ''}`;
}

function ollamaBody(engine, system, text, fast, stream) {
  return {
    model: engine.model,
    stream,
    think: false, // no hidden reasoning: much faster on qwen3 / deepseek-r1
    keep_alive: '30m', // keep the model loaded between clicks
    options: fast ? { num_predict: 40, temperature: 0.2 } : { temperature: 0.3, num_ctx: 8192 },
    messages: [{ role: 'system', content: system }, { role: 'user', content: text }]
  };
}

// One request to any engine.
//   fast: short replies (autocomplete) - uses the provider's quick model and few tokens
export async function ask(engine, { system, user, images = [], maxTokens = 3000, onProgress, signal, fast = false }) {
  if (!engine) throw new Error('No AI available yet.');
  const text = trimFor(engine, user);

  if (engine.mode === 'builtin') {
    const s = await builtInSession(system, onProgress);
    try {
      return await s.prompt(text, signal ? { signal } : undefined);
    } finally {
      if (s.destroy && s !== (await baseSessions.get(system))) s.destroy();
    }
  }

  try {
    if (engine.mode === 'ollama') {
      const res = await fetch(`${(engine.url || DEFAULT_OLLAMA_URL).replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(ollamaBody(engine, system, text, fast, false))
      });
      if (!res.ok) throw new Error(await readError(res, engine));
      const j = await res.json();
      return stripThinking(j.message?.content || '');
    }

    const provider = detectProvider(engine.key);
    const model = fast ? CLOUD[provider]?.fast : CLOUD[provider]?.model;
    const imgs = fast ? [] : images.map(splitDataUrl).filter(Boolean).slice(0, 4);
    const tokens = fast ? 60 : maxTokens;
    let res;
    if (provider === 'anthropic') {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': engine.key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model, max_tokens: tokens, system,
          messages: [{ role: 'user', content: [
            ...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.b64 } })),
            { type: 'text', text }
          ] }]
        })
      });
      if (!res.ok) throw new Error(await readError(res, engine));
      const j = await res.json();
      return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    }
    if (provider === 'openai') {
      res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${engine.key}` },
        body: JSON.stringify({
          model,
          max_tokens: tokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: [{ type: 'text', text }, ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.b64}` } }))] }
          ]
        })
      });
      if (!res.ok) throw new Error(await readError(res, engine));
      const j = await res.json();
      return j.choices?.[0]?.message?.content || '';
    }
    if (provider === 'gemini') {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', 'x-goog-api-key': engine.key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          generationConfig: { maxOutputTokens: tokens },
          contents: [{ role: 'user', parts: [{ text }, ...imgs.map((i) => ({ inline_data: { mime_type: i.mime, data: i.b64 } }))] }]
        })
      });
      if (!res.ok) throw new Error(await readError(res, engine));
      const j = await res.json();
      return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    }
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    if (e instanceof TypeError) {
      throw new Error(engine.mode === 'ollama'
        ? 'Could not reach Ollama. Is it running on this computer?'
        : 'Could not reach the AI service. Check your internet connection.');
    }
    throw e;
  }
  throw new Error('That AI key was not recognised. Use a Claude (sk-ant-…), OpenAI (sk-…) or Gemini (AIza…) key.');
}

// Same as ask(), but calls onText(textSoFar) while the answer is being written.
// Chrome built-in AI streams word by word; other engines deliver once at the end.
export async function askStream(engine, opts) {
  const { system, user, onText, signal, onProgress } = opts;
  if (engine?.mode === 'ollama') return ollamaStream(engine, opts);
  if (engine?.mode !== 'builtin') {
    const out = await ask(engine, opts);
    onText && onText(out);
    return out;
  }
  const s = await builtInSession(system, onProgress);
  const base = await baseSessions.get(system);
  try {
    if (!s.promptStreaming) {
      const out = await s.prompt(trimFor(engine, user), signal ? { signal } : undefined);
      onText && onText(out);
      return out;
    }
    let text = '';
    const stream = s.promptStreaming(trimFor(engine, user), signal ? { signal } : undefined);
    for await (const chunk of stream) {
      // Chrome sends small pieces; very old versions sent the whole text so far.
      text = chunk.startsWith(text) && text ? chunk : text + chunk;
      onText && onText(text);
    }
    return text;
  } finally {
    if (s.destroy && s !== base) s.destroy();
  }
}

async function ollamaStream(engine, { system, user, onText, signal, fast }) {
  let res;
  try {
    res = await fetch(`${(engine.url || DEFAULT_OLLAMA_URL).replace(/\/$/, '')}/api/chat`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ollamaBody(engine, system, user, fast, true))
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('Could not reach Ollama. Is it running on this computer?');
  }
  if (!res.ok) throw new Error(await readError(res, engine));
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const j = JSON.parse(line);
        if (j.error) throw new Error(`Ollama: ${j.error}`);
        text += j.message?.content || '';
        onText && onText(stripThinking(text));
      } catch (e) {
        if (String(e.message).startsWith('Ollama:')) throw e;
      }
    }
  }
  return stripThinking(text);
}

// Get Chrome's built-in model ready in the background so the first click is quicker.
export function warmUp(engine, systems) {
  if (engine?.mode !== 'builtin') return;
  for (const sys of systems) {
    builtInSession(sys)
      .then(async (s) => { if (s.destroy && s !== (await baseSessions.get(sys))) s.destroy(); })
      .catch(() => {});
  }
}

export function engineLabel(engine) {
  if (!engine) return 'AI: not set up';
  if (engine.mode === 'builtin') return 'AI: Chrome built-in';
  if (engine.mode === 'ollama') return `AI: Ollama · ${engine.model}`;
  return `AI: ${CLOUD[detectProvider(engine.key)]?.label || 'your'} key`;
}
