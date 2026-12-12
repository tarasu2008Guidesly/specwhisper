import assert from 'node:assert/strict';
import { checkReadiness, countAcceptanceCriteria, findVagueWords } from '../app/dor.js';
import { parseJiraLink, adfToText, normalizeIssue, issueToText, issueApiUrls } from '../app/jira.js';
import { renderMarkdown, stripOuterFence, extractMermaid, inline } from '../app/markdown.js';
import { stepsToMermaid, stepsToTestCase, tidySteps, stepText } from '../app/flow.js';
import { detectProvider, stripThinking } from '../app/ai.js';
import { flowFromCriteria, parseFlow, flowToMermaid, addAfter, addDecision, connect, rename, removeNode, cloneFlow, cleanLabel } from '../app/diagram.js';
import { cleanCompletion, localSuggestion, parseSuggestions, addSuggestion } from '../app/complete.js';
import { completePrompt, suggestPrompt } from '../app/prompts.js';
import { partPrompt, PARTS, WRITE_PARTS, RULES, RULES_LOCAL, SYSTEM_BA, TITLES, SEC, OPTIONAL, SUGGESTABLE, reviewPrompt } from '../app/prompts.js';
import { parseSections, ticketToMarkdown, readinessText, detectIntent, ensureMermaidFence, hasTicket, migrateSections, isNotApplicable, parseLinks, ensureDesignLinks, compactContext, stripMarkers } from '../app/ticket.js';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

// ---- Jira links
t('cloud browse link', () => {
  assert.deepEqual(parseJiraLink('https://acme.atlassian.net/browse/SB-1414'), { key: 'SB-1414', base: 'https://acme.atlassian.net', origin: 'https://acme.atlassian.net' });
});
t('board link with selectedIssue', () => {
  const p = parseJiraLink('https://acme.atlassian.net/jira/software/projects/SB/boards/3?selectedIssue=sb-12');
  assert.equal(p.key, 'SB-12');
  assert.equal(p.base, 'https://acme.atlassian.net');
});
t('server link with context path', () => {
  const p = parseJiraLink('https://jira.corp.local/jira/browse/WD_X-99?focus=1');
  assert.equal(p.key, 'WD_X-99');
  assert.equal(p.base, 'https://jira.corp.local/jira');
});
t('not a jira link', () => {
  assert.equal(parseJiraLink('https://google.com/search?q=abc'), null);
  assert.equal(parseJiraLink('not a url'), null);
  assert.equal(parseJiraLink('javascript:alert(1)'), null);
});
t('api urls', () => {
  assert.deepEqual(issueApiUrls('https://a.net', 'AB-1'), ['https://a.net/rest/api/3/issue/AB-1?expand=names', 'https://a.net/rest/api/2/issue/AB-1?expand=names']);
});

// ---- ADF
const adf = {
  type: 'doc', version: 1, content: [
    { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Acceptance' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'As a guest ' }, { type: 'text', text: 'I want', marks: [{ type: 'strong' }] }, { type: 'hardBreak' }, { type: 'text', text: 'docs', marks: [{ type: 'link', attrs: { href: 'https://x.io' } }] }] },
    { type: 'bulletList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }] },
    { type: 'table', content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }, { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }] },
      { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '1' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '2' }] }] }] }] },
    { type: 'mediaSingle', content: [{ type: 'media', attrs: { alt: 'cart.png' } }] }
  ]
};
t('adf to text', () => {
  const s = adfToText(adf);
  assert.match(s, /^### Acceptance/);
  assert.match(s, /As a guest \*\*I want\*\*\ndocs \(https:\/\/x\.io\)/);
  assert.match(s, /- one\n- two/);
  assert.match(s, /\| A \| B \|\n\| --- \| --- \|\n\| 1 \| 2 \|/);
  assert.match(s, /\[attachment: cart\.png\]/);
});
t('normalize issue with custom AC field', () => {
  const issue = normalizeIssue({
    key: 'SB-1',
    names: { summary: 'Summary', description: 'Description', customfield_100: 'Acceptance Criteria', customfield_200: 'Story Points' },
    fields: {
      summary: 'Apply promo', description: adf, customfield_100: 'Given x When y Then z', customfield_200: 3,
      issuetype: { name: 'Story' }, status: { name: 'To Do' }, labels: ['checkout'],
      comment: { comments: [{ author: { displayName: 'Raj' }, body: 'What about expiry?' }] },
      attachment: [{ filename: 'cart.png' }]
    }
  });
  assert.equal(issue.summary, 'Apply promo');
  assert.equal(issue.extra.length, 1);
  assert.equal(issue.extra[0].name, 'Acceptance Criteria');
  const text = issueToText(issue);
  assert.match(text, /# SB-1: Apply promo/);
  assert.match(text, /Type: Story · Status: To Do/);
  assert.match(text, /## Acceptance Criteria\nGiven x When y Then z/);
  assert.match(text, /- Raj: What about expiry\?/);
});
t('v2 wiki description string', () => {
  const issue = normalizeIssue({ key: 'A-1', fields: { summary: 's', description: 'h3. Title\n* item' } });
  assert.equal(issue.description, 'h3. Title\n* item');
});

// ---- Readiness (team DoR template)
const good = `## 1. Title
Checkout: apply promo code
## 2. User story
As a shopper, I want to apply a promo code, so that I pay less.
## 3. Business context & background
**Summary:** Marketing runs a December campaign.
**Traceability:** Epic SHOP-100, BRD v2.
## 4. Flow diagram
\`\`\`mermaid
flowchart TD
  A["Open cart"] --> B{"Code valid?"}
\`\`\`
## 5. Acceptance criteria
**Happy path**
**AC-1** Given a valid code When I apply it Then the total drops by 10%.
**Negative and edge cases**
**AC-2** Given an expired code When I apply it Then I see "Code expired".
**Permissions and roles**
**AC-3** Given a guest user When they open the cart Then the promo field is hidden.
## 6. Business rules & validations
**Rules**
| ID | Rule | Condition | Expected result |
| BR-1 | One code per order | Second code | First replaced |
**Field validations**
| Field | Mandatory | Type / format | Validation | Error message |
## 7. UI/UX & design assets
**Designs** https://www.figma.com/file/abc
**Responsive behaviour** Mobile: field under the total.
## 8. Data, API & integration notes
**Data and APIs** POST /api/promo/apply
**Analytics events** promo_applied
## 9. Non-functional requirements
**Performance** Responds in under 500 ms.
**Security and compliance** No PII stored.
**Accessibility** WCAG 2.1 AA, keyboard reachable.
## 10. Feature flag & release strategy
**Feature flag:** promo_codes_checkout. **Rollback plan:** hide the field.
## 11. Data migration & backfill
Not applicable - new records only, no existing data changes.
## 12. Notifications & communications
Not applicable - no notification is sent.
## 13. Audit logging & reporting
**Audit trail:** log user ID and code. **Reporting impact:** none.
## 14. Test data & environment needs
| Scenario | Account / role | Data values | Environment |
**Environment needs** Stage sandbox, mock promo API.
## 15. Out of scope
Gift cards.
## 16. Dependencies
None known
## 17. Assumptions & open questions
**Assumptions** One code per order.
| # | Question | Owner | Due | Status |
| 1 | Max discount? | PO | Before grooming | Open |
## 18. Jira fields & sign-off
| Labels | checkout | Components | payments | Priority | High | Story points | 3 | UAT sign-off | Priya (PO) |`;
t('good ticket scores 100', () => {
  const r = checkReadiness(good);
  assert.equal(r.score, 100, JSON.stringify(r.checks.filter((c) => !c.pass).map((c) => c.id)));
  assert.equal(r.verdict, 'Ready');
  assert.equal(r.acCount, 3);
});
t('readiness covers every DoR area', () => {
  const ids = checkReadiness('').checks.map((c) => c.id);
  for (const id of ['story', 'context', 'trace', 'flow', 'ac', 'happy', 'negative', 'roles', 'rules', 'validations', 'ui', 'responsive', 'api', 'analytics', 'perf', 'security', 'a11y', 'release', 'migration', 'notify', 'audit', 'data', 'env', 'scope', 'deps', 'assumptions', 'questions', 'meta', 'signoff', 'vague']) {
    assert.ok(ids.includes(id), id);
  }
});
t('weak ticket scores low', () => {
  const r = checkReadiness('Promo code should work properly and be fast, etc.');
  assert.ok(r.score < 55, String(r.score));
  assert.deepEqual(r.vague.sort(), ['etc', 'fast', 'properly', 'should work'].sort());
});
t('too many criteria flagged', () => {
  const many = Array.from({ length: 11 }, (_, i) => `AC-${i + 1} Given a When b Then c`).join('\n');
  assert.equal(countAcceptanceCriteria(many), 11);
  assert.equal(checkReadiness(many).checks.find((c) => c.id === 'acsize').pass, false);
});
t('vague words: no false hit inside words', () => {
  assert.deepEqual(findVagueWords('breakfast settings, sometimes, fastener'), []);
});

// ---- Markdown
t('markdown escapes html', () => {
  const h = renderMarkdown('<img src=x onerror=alert(1)> **b**');
  assert.ok(!h.includes('<img'));
  assert.match(h, /&lt;img/);
  assert.match(h, /<strong>b<\/strong>/);
});
t('markdown blocks javascript links', () => {
  const h = inline('[x](javascript:alert(1))');
  assert.ok(!h.includes('href="javascript'));
});
t('markdown table, list, mermaid', () => {
  const h = renderMarkdown('# T\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```mermaid\nflowchart TD\n A["x"] --> B\n```');
  assert.match(h, /<table>.*<th>A<\/th>.*<td>2<\/td>/s);
  assert.match(h, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(h, /class="mermaid-block" data-code="flowchart TD\n A\[&quot;x&quot;\] --&gt; B"/);
});
t('strip outer fence and extract mermaid', () => {
  assert.equal(stripOuterFence('```markdown\n## Hi\n```'), '## Hi');
  assert.equal(extractMermaid(good).split('\n')[0], 'flowchart TD');
});

// ---- Flow
const steps = [
  { n: 1, type: 'navigate', url: 'https://stage.shop.com/login', title: 'Login' },
  { n: 2, type: 'navigate', url: 'https://stage.shop.com/login', title: '' },
  { n: 3, type: 'input', action: 'type', label: 'Email', value: 'q', url: 'https://stage.shop.com/login' },
  { n: 4, type: 'input', action: 'type', label: 'Email', value: 'qa@test.com', url: 'https://stage.shop.com/login' },
  { n: 5, type: 'input', action: 'type', label: 'Password', value: '••••', masked: true, url: 'https://stage.shop.com/login' },
  { n: 6, type: 'click', action: 'click', label: 'Sign in [beta] "now"', role: 'button' },
  { n: 7, type: 'navigate', url: 'https://stage.shop.com/cart', title: 'Cart (2)' },
  { n: 8, type: 'submit', action: 'submit', label: 'promo-form' }
];
t('tidy steps merges duplicates', () => {
  const s = tidySteps(steps);
  assert.equal(s.length, 6);
  assert.equal(s[1].value, 'qa@test.com');
});
t('mermaid from steps is safe', () => {
  const m = stepsToMermaid(steps);
  assert.match(m, /^flowchart TD/);
  assert.match(m, /S1\(\["1\. Open page: Login"\]\)/);
  assert.ok(!/\[beta\]/.test(m), 'brackets removed from labels');
  assert.match(m, /S6\{\{"6\. Submit promo-form"\}\}/);
  assert.match(m, /S5 --> S6/);
});
t('test case keeps masking note', () => {
  const tc = stepsToTestCase(steps, 'Login and promo');
  assert.match(tc, /# Test case: Login and promo/);
  assert.match(tc, /password supplied at run time/);
  assert.match(tc, /2\. Enter "qa@test.com" in Email/);
  assert.match(tc, /ends on: Cart \(2\)/);
});
t('step text', () => {
  assert.equal(stepText({ type: 'click', action: 'check', label: 'Terms' }), 'Tick Terms');
});

// ---- AI key detection (no provider dropdown)
t('provider from key', () => {
  assert.equal(detectProvider('sk-ant-api03-abc'), 'anthropic');
  assert.equal(detectProvider('sk-proj-abc'), 'openai');
  assert.equal(detectProvider('AIzaSyB123'), 'gemini');
  assert.equal(detectProvider('hello'), null);
});

// ---- smart input
t('intent from pasted input', () => {
  assert.equal(detectIntent('').kind, 'empty');
  assert.equal(detectIntent('https://acme.atlassian.net/browse/SB-1414').kind, 'jira');
  assert.deepEqual(detectIntent('  https://stage.shop.com/login ').kind, 'url');
  assert.equal(detectIntent('stage.shop.com/login').url, 'https://stage.shop.com/login');
  assert.equal(detectIntent('Marketing wants promo codes. See https://acme.atlassian.net/browse/SB-1').kind, 'notes');
  assert.equal(detectIntent('https://stage.shop.com', 1).kind, 'notes', 'link + screenshot = notes');
  assert.equal(detectIntent('3.14').kind, 'notes');
});

// ---- sections
t('parse sections from AI output', () => {
  const out = 'Here you go\n## 1. Title\nCheckout: promo\n\n## 2. User story\nAs a shopper…\n### 5) Business rules\n| ID |\n## 20. Extra\nignored';
  const s = parseSections(out);
  assert.equal(s[1], 'Checkout: promo');
  assert.equal(s[2], 'As a shopper…');
  assert.equal(s[5], '| ID |');
  assert.equal(s[20], undefined);
});
t('flow section gets a mermaid fence', () => {
  assert.equal(parseSections('## 4. Flow diagram\nflowchart TD\n A --> B')[4], '```mermaid\nflowchart TD\n A --> B\n```');
  assert.equal(ensureMermaidFence('```\ngraph TD\nA-->B\n```'), '```mermaid\ngraph TD\nA-->B\n```');
  assert.equal(ensureMermaidFence('No diagram'), 'No diagram');
});
t('ticket markdown round trip', () => {
  const md = ticketToMarkdown({ 1: 'T', 4: '```mermaid\nflowchart TD\nA-->B\n```', 17: '- q', 19: 'None' });
  assert.match(md, /^## 1\. Title\nT/);
  assert.match(md, /## 17\. Assumptions & open questions\n- q/);
  assert.match(md, /## 19\. Comments \/ Additional notes\nNone$/);
  const back = parseSections(md);
  assert.equal(back[4], '```mermaid\nflowchart TD\nA-->B\n```');
  assert.equal(back[19], 'None');
  assert.ok(hasTicket(back));
  assert.ok(!hasTicket({}));
});
t('empty sections do not count as ready', () => {
  const half = { 1: 'T', 2: 'As a shopper, I want x, so that y.', 5: '**AC-1** Given a When b Then c' };
  const r = checkReadiness(readinessText(half));
  assert.ok(r.score < 55, `score ${r.score} should be low`);
  assert.equal(r.checks.find((c) => c.id === 'data').pass, false);
  assert.ok(!readinessText(half).includes('Test data'));
});
t('template has all 19 sections in 6 parts', () => {
  assert.equal(TITLES.length, 19);
  assert.equal(PARTS.flatMap((p) => p.sections).sort((a, b) => a - b).join(','), Array.from({ length: 19 }, (_, i) => i + 1).join(','));
  assert.ok(PARTS.every((p) => p.sections.length <= 5), 'small parts for the built-in model');
  assert.equal(SEC.flow, 4);
  assert.equal(TITLES[SEC.release - 1], 'Feature flag & release strategy');
  assert.equal(TITLES[SEC.meta - 1], 'Jira fields & sign-off');
  assert.ok(OPTIONAL.includes(SEC.notify) && !OPTIONAL.includes(SEC.ac));
});
t('part prompts ask only for their sections', () => {
  const p = partPrompt(PARTS.find((x) => x.id === 'ac'), 'NOTES-XYZ', '', 'SO-FAR');
  assert.match(p, /## 5\. Acceptance criteria\n## 14\. Test data & environment needs/);
  assert.match(p, /Happy path.*Negative and edge cases.*Permissions and roles/s);
  assert.ok(!p.includes('## 1. Title'));
  assert.match(p, /NOTES-XYZ/);
  assert.match(p, /SO-FAR/);
  const ops = partPrompt(PARTS.find((x) => x.id === 'ops'), 'N', '', '');
  assert.match(ops, /Not applicable/);
  assert.match(ops, /\{\{User_First_Name\}\}/);
  assert.match(reviewPrompt('T'), /## Gaps/);
});
t('old 12-section drafts are converted', () => {
  const old = { 1: 'T', 5: 'rules', 6: 'ac', 7: 'data', 8: 'ui', 12: 'q' };
  assert.deepEqual(migrateSections(old, undefined), { 1: 'T', 6: 'rules', 5: 'ac', 14: 'data', 7: 'ui', 17: 'q' });
  assert.deepEqual(migrateSections({ 5: 'x' }, 3), { 5: 'x' });
});
t('not applicable detection', () => {
  assert.ok(isNotApplicable('Not applicable - no emails are sent.'));
  assert.ok(isNotApplicable('N/A'));
  assert.ok(!isNotApplicable('**Feature flag:** promo'));
  assert.ok(!isNotApplicable('None of the users can…\nmore lines'));
});
t('design links always land in UI/UX', () => {
  assert.deepEqual(parseLinks('see https://www.figma.com/file/abc, and https://xd.adobe.com/view/1). dup https://www.figma.com/file/abc'), ['https://www.figma.com/file/abc', 'https://xd.adobe.com/view/1']);
  const body = '**Designs**\n- Designs to be linked (assumed)\n\n**Responsive behaviour**\n- Mobile';
  const out = ensureDesignLinks(body, ['https://www.figma.com/file/abc']);
  assert.match(out, /\*\*Designs\*\*\n- \[Figma design\]\(https:\/\/www\.figma\.com\/file\/abc\)/);
  assert.ok(!/to be linked/.test(out));
  assert.equal(ensureDesignLinks(out, ['https://www.figma.com/file/abc']), out, 'no duplicates');
  assert.match(ensureDesignLinks('', ['https://proto.io/x']), /^\*\*Designs\*\*\n- \[proto\.io design\]/);
});

// ---- diagram editor
const chart = `flowchart TD
  A["Open cart"] --> B["Enter code"]
  B --> C{"Code valid?"}
  C -- "Yes" --> D["Discount applied"]
  C -->|No| E["Show error"]
  S1(["Start"]) --> A
  classDef hot fill:#f00`;
t('parse flowchart', () => {
  const g = parseFlow(chart);
  assert.equal(g.dir, 'TD');
  assert.deepEqual([...g.nodes.keys()], ['A', 'B', 'C', 'D', 'E', 'S1']);
  assert.equal(g.nodes.get('C').shape, 'decision');
  assert.equal(g.nodes.get('S1').shape, 'round');
  assert.deepEqual(g.edges.map((e) => `${e.from}>${e.to}:${e.label}`), ['A>B:', 'B>C:', 'C>D:Yes', 'C>E:No', 'S1>A:']);
  assert.deepEqual(g.extra, ['classDef hot fill:#f00']);
});
t('round trip keeps the chart', () => {
  const g = parseFlow(chart);
  const g2 = parseFlow(flowToMermaid(g));
  assert.equal(flowToMermaid(g2), flowToMermaid(g));
});
t('recorded-flow charts parse too', () => {
  const g = parseFlow(stepsToMermaid(steps));
  assert.ok(g && g.nodes.size === 6, String(g && g.nodes.size));
});
t('unsupported charts fall back to text editing', () => {
  assert.equal(parseFlow('sequenceDiagram\n A->>B: hi'), null);
  assert.equal(parseFlow('flowchart TD\nsubgraph X\nA-->B\nend'), null);
});
t('add step in between', () => {
  const g = parseFlow(chart);
  const id = addAfter(g, 'A', 'Check stock');
  assert.ok(g.edges.some((e) => e.from === 'A' && e.to === id));
  assert.ok(g.edges.some((e) => e.from === id && e.to === 'B'));
  assert.ok(!g.edges.some((e) => e.from === 'A' && e.to === 'B'));
});
t('add decision makes yes/no branches', () => {
  const g = parseFlow('flowchart LR\n A["Login"]');
  const d = addDecision(g, 'A', 'OTP correct?');
  const outs = g.edges.filter((e) => e.from === d).map((e) => e.label).sort();
  assert.deepEqual(outs, ['No', 'Yes']);
  assert.match(flowToMermaid(g), /\{"OTP correct\?"\}/);
});
t('connect, rename, delete with bridging', () => {
  const g = parseFlow(chart);
  assert.ok(connect(g, 'E', 'B', 'Try again'));
  assert.ok(!connect(g, 'E', 'E'));
  rename(g, 'B', 'Type "promo" [code]');
  assert.equal(g.nodes.get('B').label, "Type 'promo' code");
  removeNode(g, 'A');
  assert.ok(g.edges.some((e) => e.from === 'S1' && e.to === 'B'), 'S1 now goes straight to B');
  assert.ok(!g.nodes.has('A'));
  const copy = cloneFlow(g); removeNode(copy, 'B');
  assert.ok(g.nodes.has('B'), 'clone is independent');
  assert.ok(parseFlow(flowToMermaid(g)));
});

// ---- autocomplete helpers
t('clean completion', () => {
  assert.equal(cleanCompletion('When I apply it Then I see an error', 'Given an expired code'), ' When I apply it Then I see an error');
  assert.equal(cleanCompletion('"expired code When I apply it"', 'Given an expired code'), ' When I apply it');
  assert.equal(cleanCompletion('…, so that I pay less.\nextra', 'As a shopper, I want promo codes'), ', so that I pay less.');
  assert.equal(cleanCompletion('Then the total drops', 'Given x When y '), 'Then the total drops');
  assert.equal(cleanCompletion('', 'abc'), '');
});
t('instant local suggestions', () => {
  assert.equal(localSuggestion(SEC.ac, '**AC-1** Given a When b Then c\n**AC-2** Given d When e Then f\n'), '**AC-3** Given ');
  assert.equal(localSuggestion(SEC.ac, ''), '**AC-1** Given ');
  assert.equal(localSuggestion(SEC.ac, '**AC-1** Given a'), '');
  assert.equal(localSuggestion(SEC.story, ''), 'As a ');
  assert.equal(localSuggestion(SEC.rules, '| ID | Rule |\n|---|---|\n| BR-1 | x |\n'), '| BR-2 | ');
  assert.equal(localSuggestion(SEC.nfr, '- Empty code\n'), '- ');
});
t('parse and add suggestions', () => {
  const ac = parseSuggestions('Here are some:\n- Given an empty code When I press Apply Then I see "Enter a code"\n2. Given a used code When I apply it Then I see "Already used"', SEC.ac);
  assert.equal(ac.length, 2);
  const grouped = '**Happy path**\n**AC-1** Given a When b Then c\n**Negative and edge cases**\n**AC-2** Given d When e Then f\n**Permissions and roles**\n**AC-3** Given g When h Then i';
  const added = addSuggestion(SEC.ac, grouped, ac[0]);
  assert.match(added, /\*\*AC-2\*\* Given d When e Then f\n\*\*AC-4\*\* Given an empty code[^\n]*\n\*\*Permissions and roles\*\*/);
  const rows = parseSuggestions('| Scenario | Account / role | Data values | Environment |\n|---|---|---|---|\n| Expired | qa@test.com | OLD5 | Stage |', SEC.testdata);
  assert.deepEqual(rows, ['| Expired | qa@test.com | OLD5 | Stage |']);
  const td = '| Scenario | Account / role | Data values | Environment |\n|---|---|---|---|\n| Valid | a | b | c |\n\n**Environment needs**\n- Stage';
  assert.match(addSuggestion(SEC.testdata, td, rows[0]), /\| Valid \| a \| b \| c \|\n\| Expired[^\n]*\n\n\*\*Environment needs\*\*/);
  assert.equal(addSuggestion(SEC.nfr, '- Empty code', 'Network failure'), '- Empty code\n- Network failure');
  assert.equal(addSuggestion(SEC.release, 'Not applicable - nothing to roll out.', '**Feature flag:** x'), '- **Feature flag:** x');
});
t('rules and validations rows go to the right table', () => {
  const body = '**Rules**\n| ID | Rule | Condition | Expected result |\n|---|---|---|---|\n| BR-1 | a | b | c |\n\n**Field validations**\n| Field | Mandatory | Type / format | Validation | Error message |\n|---|---|---|---|---|\n| Code | Yes | text | 6 chars | "Enter a code" |';
  const withRule = addSuggestion(SEC.rules, body, '| BR-2 | d | e | f |');
  assert.match(withRule, /\| BR-1 \| a \| b \| c \|\n\| BR-2 \| d \| e \| f \|\n\n\*\*Field validations\*\*/);
  const withField = addSuggestion(SEC.rules, body, '| Email | Yes | email | valid | "Enter a valid email" |');
  assert.match(withField, /"Enter a code" \|\n\| Email/);
});
t('title and story suggestions replace', () => {
  assert.equal(addSuggestion(SEC.title, 'Old title', 'Checkout: apply promo code'), 'Checkout: apply promo code');
  assert.equal(addSuggestion(SEC.story, 'As a user…', 'As a shopper, I want x, so that y.'), 'As a shopper, I want x, so that y.');
});
t('open question suggestions become decisions-log rows', () => {
  const body = '**Assumptions**\n- One code per order\n\n**Open questions / decisions log**\n| # | Question | Owner | Due | Status |\n|---|---|---|---|---|\n| 1 | Max discount? | PO | Before grooming | Open |';
  assert.match(addSuggestion(SEC.questions, body, 'Can codes stack with sale prices? (Business)'), /\| 2 \| Can codes stack with sale prices\? \| Business \| Before grooming \| Open \|$/);
});
t('autocomplete and suggestion prompts', () => {
  const p = completePrompt({ sectionN: SEC.ac, title: 'Promo', story: 'As a…', before: 'Given an expired code' });
  assert.match(p, /Section 5\. Acceptance criteria/);
  assert.match(p, /Given an expired code<cursor>$/);
  assert.match(suggestPrompt(SEC.testdata, 'T'), /Markdown table row/);
  assert.match(suggestPrompt(SEC.notify, 'T'), /\{\{variables\}\}/);
  assert.equal(SUGGESTABLE[SEC.flow], undefined, 'diagram has its own AI box');
  assert.equal(cleanLabel('A [b] "c";'), "A b 'c'");
});

t('compact context for local AI stays small', () => {
  const big = { 1: 'Checkout: promo', 2: 'As a shopper…', 6: 'x'.repeat(9000), 10: 'flag', 14: 'y'.repeat(5000) };
  const c = compactContext(big, 10, 'z'.repeat(5000));
  assert.ok(c.length < 3500, String(c.length));
  assert.match(c, /Title: Checkout: promo/);
  assert.match(c, /Current "Feature flag & release strategy" section:\nflag/);
  assert.ok(!c.includes('yyyy'), 'other big sections left out');
  assert.match(compactContext({}, 1), /\(empty\)/);
});

t('thinking text is removed (qwen3, deepseek-r1)', () => {
  assert.equal(stripThinking('<think>long reasoning…</think>\n## 1. Title\nX'), '## 1. Title\nX');
  assert.equal(stripThinking('<think>still thinking'), '');
  assert.equal(stripThinking('plain'), 'plain');
});
t('Write the ticket covers only the main sections', () => {
  assert.deepEqual(WRITE_PARTS.flatMap((p) => p.sections).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
});
t('local prompts are much shorter', () => {
  assert.equal(Object.keys(RULES_LOCAL).length, 19);
  for (const p of PARTS) {
    const long = partPrompt(p, 'notes', '', '').length;
    const short = partPrompt(p, 'notes', '', '', { short: true }).length;
    assert.ok(short < long * 0.8, `${p.id}: ${short} vs ${long}`);
  }
  const huge = partPrompt(PARTS[0], 'x'.repeat(20000), '', '', { short: true });
  assert.ok(huge.length < 5000, 'notes are capped for local AI');
});

t('"assumed" shows on the page but never in Copy for Jira or Download', () => {
  const md = '## 3. Business context & background\n**Traceability:** Epic: to be linked (assumed)\n## 7. UI\n- Designs to be linked (assumed)\n| Priority | High (assumed) |\n- Page opens in under 2 seconds (to confirm).';
  const out = stripMarkers(md);
  assert.ok(!/assumed|to confirm/i.test(out), out);
  assert.match(out, /Epic: to be linked$/m);
  assert.match(out, /^- Designs to be linked$/m);
  assert.match(out, /\| Priority \| High \|/);
  assert.match(out, /under 2 seconds\.$/m);
  const prompts = JSON.stringify([RULES, RULES_LOCAL]);
  assert.match(prompts, /\(assumed\)/, 'the AI still marks its guesses for the page');
});
t('a diagram is found even after a sentence', () => {
  assert.equal(ensureMermaidFence('Here is the flow:\nflowchart TD\n  A["x"] --> B["y"]'), '```mermaid\nflowchart TD\n  A["x"] --> B["y"]\n```');
});
t('labels with & still work with the diagram buttons', () => {
  const g = parseFlow('flowchart TD\n  A["Open Trips & Rates"] --> B["Done"]');
  assert.ok(g && g.nodes.get('A').label === 'Open Trips & Rates');
  assert.equal(parseFlow('flowchart TD\n  A & B --> C'), null, 'real & syntax still goes to text editing');
});
t('fallback diagram from acceptance criteria', () => {
  const ac = '**Happy path**\n**AC-1** Given I am on the home page When I click "Trips & Rates" in the menu Then the Trips & Rates page opens.\n**AC-2** Given the page is open When it loads Then each trip shows its price.\n**Negative and edge cases**\n**AC-3** Given the trips service is down When the page loads Then I see a retry message.';
  const code = flowFromCriteria(ac, 'Trips & Rates');
  const g = parseFlow(code);
  assert.ok(g, 'fallback diagram works with the buttons');
  assert.ok([...g.nodes.values()].some((x) => x.label === 'the Trips & Rates page opens'));
  assert.ok(g.edges.some((e) => e.label === 'the trips service is down'), 'error path drawn as a branch');
  assert.ok(![...g.nodes.values()].some((x) => / (in|the)$/.test(x.label)), 'no dangling words');
  assert.ok(parseFlow(flowFromCriteria('', 'X')), 'works with no criteria too');
});

console.log(`\n${n} tests passed`);
