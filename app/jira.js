// Jira helpers: parse links, turn Jira's document format (ADF) into text,
// and turn an issue JSON into a readable ticket text.

const KEY_RE = /^[A-Z][A-Z0-9_]*-\d+$/i;

export function parseJiraLink(input) {
  if (!input) return null;
  let url;
  try {
    url = new URL(String(input).trim());
  } catch (e) {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  let key = null;
  let base = null;
  const m = url.pathname.match(/^(.*?)\/browse\/([A-Z][A-Z0-9_]*-\d+)/i);
  if (m) {
    key = m[2].toUpperCase();
    base = url.origin + m[1];
  } else {
    const q = url.searchParams.get('selectedIssue') || url.searchParams.get('issueKey');
    if (q && KEY_RE.test(q)) {
      key = q.toUpperCase();
      const ctx = url.pathname.match(/^(.*?)\/(jira|secure|projects|issues)\//);
      base = url.origin + (ctx ? ctx[1] : '');
    }
  }
  if (!key) return null;
  return { key, base: base.replace(/\/$/, ''), origin: url.origin };
}

export function issueApiUrls(base, key) {
  const k = encodeURIComponent(key);
  return [`${base}/rest/api/3/issue/${k}?expand=names`, `${base}/rest/api/2/issue/${k}?expand=names`];
}

export function adfToText(node, ctx = { depth: 0 }) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((n) => adfToText(n, ctx)).join('');
  const kids = (n = node) => (n.content || []).map((c) => adfToText(c, ctx)).join('');
  switch (node.type) {
    case 'doc':
      return kids().replace(/\n{3,}/g, '\n\n').trim();
    case 'text': {
      let t = node.text || '';
      const link = (node.marks || []).find((m) => m.type === 'link');
      if (link?.attrs?.href && link.attrs.href !== t) t = `${t} (${link.attrs.href})`;
      if ((node.marks || []).some((m) => m.type === 'strong')) t = `**${t}**`;
      if ((node.marks || []).some((m) => m.type === 'code')) t = '`' + t + '`';
      return t;
    }
    case 'hardBreak':
      return '\n';
    case 'paragraph':
      return kids() + '\n\n';
    case 'heading':
      return '#'.repeat(node.attrs?.level || 2) + ' ' + kids() + '\n\n';
    case 'bulletList':
    case 'orderedList': {
      const ordered = node.type === 'orderedList';
      const pad = '  '.repeat(ctx.depth);
      ctx.depth++;
      const items = (node.content || []).map((li, i) => {
        const body = adfToText(li, ctx).trim().replace(/\n+/g, '\n' + pad + '  ');
        return `${pad}${ordered ? i + 1 + '.' : '-'} ${body}`;
      });
      ctx.depth--;
      return items.join('\n') + '\n\n';
    }
    case 'listItem':
      return kids();
    case 'taskList':
      return (node.content || []).map((t) => `- [${t.attrs?.state === 'DONE' ? 'x' : ' '}] ${kids(t).trim()}`).join('\n') + '\n\n';
    case 'blockquote':
      return kids().trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n';
    case 'codeBlock':
      return '```' + (node.attrs?.language || '') + '\n' + kids() + '\n```\n\n';
    case 'rule':
      return '---\n\n';
    case 'table': {
      const rows = (node.content || []).map((r) =>
        '| ' + (r.content || []).map((c) => adfToText(c, ctx).trim().replace(/\n+/g, ' ').replace(/\|/g, '/')).join(' | ') + ' |'
      );
      if (rows.length) {
        const cols = (node.content[0].content || []).length;
        rows.splice(1, 0, '|' + ' --- |'.repeat(cols));
      }
      return rows.join('\n') + '\n\n';
    }
    case 'tableRow':
    case 'tableCell':
    case 'tableHeader':
      return kids();
    case 'mention':
      return node.attrs?.text || '@user';
    case 'emoji':
      return node.attrs?.text || node.attrs?.shortName || '';
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return node.attrs?.url || '';
    case 'status':
      return `[${node.attrs?.text || ''}]`;
    case 'date':
      return node.attrs?.timestamp ? new Date(Number(node.attrs.timestamp)).toISOString().slice(0, 10) : '';
    case 'mediaSingle':
    case 'mediaGroup':
      return kids() + '\n';
    case 'media':
      return `[attachment${node.attrs?.alt ? ': ' + node.attrs.alt : ''}]`;
    case 'panel':
    case 'expand':
    case 'nestedExpand':
      return (node.attrs?.title ? node.attrs.title + '\n' : '') + kids();
    default:
      return kids();
  }
}

export function fieldToText(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(fieldToText).filter(Boolean).join(', ');
  if (v.type === 'doc') return adfToText(v);
  return v.value || v.name || v.displayName || v.key || '';
}

const EXTRA_FIELD_RE = /acceptance|criteria|test data|definition of (done|ready)|business rule|requirement/i;

export function normalizeIssue(json) {
  const f = json.fields || {};
  const names = json.names || {};
  const extra = [];
  for (const [id, name] of Object.entries(names)) {
    if (!EXTRA_FIELD_RE.test(name) || id === 'description') continue;
    const text = fieldToText(f[id]).trim();
    if (text) extra.push({ name, text });
  }
  const comments = (f.comment?.comments || []).slice(-15).map((c) => ({
    author: c.author?.displayName || 'Someone',
    text: fieldToText(c.body).trim()
  }));
  return {
    key: json.key,
    summary: f.summary || '',
    type: f.issuetype?.name || '',
    status: f.status?.name || '',
    priority: f.priority?.name || '',
    labels: f.labels || [],
    description: fieldToText(f.description).trim(),
    extra,
    comments,
    attachments: (f.attachment || []).map((a) => a.filename)
  };
}

export function issueToText(issue) {
  const out = [];
  out.push(`# ${issue.key ? issue.key + ': ' : ''}${issue.summary || '(no title)'}`);
  const meta = [issue.type && `Type: ${issue.type}`, issue.status && `Status: ${issue.status}`, issue.priority && `Priority: ${issue.priority}`, issue.labels?.length && `Labels: ${issue.labels.join(', ')}`].filter(Boolean);
  if (meta.length) out.push(meta.join(' · '));
  out.push('## Description\n' + (issue.description || '(empty)'));
  for (const e of issue.extra || []) out.push(`## ${e.name}\n${e.text}`);
  if (issue.attachments?.length) out.push('## Attachments\n' + issue.attachments.map((a) => '- ' + a).join('\n'));
  if (issue.comments?.length) out.push('## Comments\n' + issue.comments.map((c) => `- ${c.author}: ${c.text.replace(/\n+/g, ' ')}`).join('\n'));
  if (issue.pageText) out.push('## Page text\n' + issue.pageText);
  return out.join('\n\n');
}
