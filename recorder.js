// SpecWhisper flow recorder - injected into the tab being recorded.
// Records clicks, field changes and form submits. Passwords and other
// sensitive fields are always masked. Nothing is sent anywhere except
// to the SpecWhisper extension itself.
(() => {
  if (window.__swRecorder) return;

  const SENSITIVE = /pass|pwd|otp|cvv|cvc|card.?num|cc-|pin\b|secret|token|ssn|iban|account.?num|security.?code/i;
  const TEXT_INPUTS = ['text', 'email', 'search', 'tel', 'url', 'number', 'password', 'date', 'datetime-local', 'month', 'time', 'week'];
  const clean = (s, n = 70) => (s || '').replace(/\s+/g, ' ').trim().slice(0, n);

  function fieldLabel(el) {
    if (!el) return '';
    if (el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) return clean(l.innerText);
      } catch (e) {}
    }
    const wrap = el.closest('label');
    if (wrap) return clean(wrap.innerText);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.innerText || '').join(' ');
      if (clean(t)) return clean(t);
    }
    return clean(el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.id || el.type || el.tagName.toLowerCase());
  }

  function isSensitive(el) {
    if (!el) return false;
    if (el.type === 'password') return true;
    const hay = [el.name, el.id, el.autocomplete, el.getAttribute('aria-label'), el.getAttribute('placeholder'), fieldLabel(el)].join(' ');
    return SENSITIVE.test(hay);
  }

  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    const tid = el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-qa');
    if (tid) return `[data-testid="${tid}"]`;
    if (el.id && !/\d{4,}/.test(el.id)) return `#${el.id}`;
    if (el.name) return `${el.tagName.toLowerCase()}[name="${el.name}"]`;
    const parts = [];
    let cur = el;
    for (let i = 0; cur && cur.nodeType === 1 && i < 3; i++) {
      let p = cur.tagName.toLowerCase();
      const cls = [...cur.classList].filter((c) => !/\d{3,}|^css-|^sc-/.test(c)).slice(0, 2);
      if (cls.length) p += '.' + cls.join('.');
      parts.unshift(p);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function describe(target) {
    const el = target.closest(
      'button,a,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],input,select,textarea,summary,label,[onclick]'
    ) || target;
    let text = '';
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) text = el.value;
    else if (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') text = fieldLabel(el);
    else text = el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || el.getAttribute('alt') || '';
    if (!clean(text)) {
      const img = el.querySelector && el.querySelector('img[alt],svg[aria-label]');
      text = img ? img.getAttribute('alt') || img.getAttribute('aria-label') : el.getAttribute('title') || el.tagName.toLowerCase();
    }
    return { el, label: clean(text), role: el.getAttribute('role') || el.tagName.toLowerCase(), selector: selectorFor(el) };
  }

  function send(step) {
    try {
      chrome.runtime.sendMessage({
        sw: 'step',
        step: { ...step, url: location.href, title: document.title, ts: Date.now() }
      });
    } catch (e) {
      // extension reloaded - stop quietly
      api.stop();
    }
  }

  const onClick = (e) => {
    if (badge.contains(e.target)) return;
    const d = describe(e.target);
    const el = d.el;
    if (el.tagName === 'INPUT' && TEXT_INPUTS.includes(el.type)) return; // typing is captured on change
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      send({ type: 'click', action: el.checked ? 'check' : 'uncheck', label: fieldLabel(el), role: el.type, selector: d.selector });
      return;
    }
    send({ type: 'click', action: 'click', label: d.label, role: d.role, selector: d.selector });
  };

  const onChange = (e) => {
    const el = e.target;
    if (!el || !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
    if (el.tagName === 'INPUT' && ['checkbox', 'radio', 'button', 'submit'].includes(el.type)) return;
    let value = '';
    if (el.tagName === 'SELECT') value = clean(el.options[el.selectedIndex]?.text || el.value, 80);
    else if (el.type === 'file') value = `${el.files?.length || 0} file(s)`;
    else value = isSensitive(el) ? '••••' : clean(el.value, 80);
    send({ type: 'input', action: el.tagName === 'SELECT' ? 'select' : 'type', label: fieldLabel(el), value, masked: value === '••••', selector: selectorFor(el) });
  };

  const onSubmit = (e) => {
    const f = e.target;
    send({ type: 'submit', action: 'submit', label: clean(f.getAttribute('aria-label') || f.getAttribute('name') || f.id || 'form'), selector: selectorFor(f) });
  };

  const badge = document.createElement('div');
  badge.setAttribute('data-specwhisper', 'badge');
  Object.assign(badge.style, {
    position: 'fixed', right: '12px', bottom: '12px', zIndex: '2147483647',
    display: 'flex', alignItems: 'center', gap: '8px',
    background: '#1f1b3a', color: '#fff', font: '600 12px system-ui, sans-serif',
    padding: '6px 6px 6px 12px', borderRadius: '999px', boxShadow: '0 2px 10px rgba(0,0,0,.3)'
  });
  const label = document.createElement('span');
  label.textContent = '● Recording · SpecWhisper';
  const stopBtn = document.createElement('button');
  stopBtn.type = 'button';
  stopBtn.textContent = 'Stop';
  Object.assign(stopBtn.style, {
    font: '700 12px system-ui, sans-serif', color: '#fff', background: '#d93a2b',
    border: '0', borderRadius: '999px', padding: '5px 12px', cursor: 'pointer'
  });
  stopBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { chrome.runtime.sendMessage({ sw: 'rec-stop', fromPage: true }); } catch (err) {}
    api.stop();
  });
  badge.append(label, stopBtn);
  (document.body || document.documentElement).appendChild(badge);

  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange, true);
  document.addEventListener('submit', onSubmit, true);

  const api = {
    stop() {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('submit', onSubmit, true);
      badge.remove();
      delete window.__swRecorder;
    }
  };
  window.__swRecorder = api;
})();
