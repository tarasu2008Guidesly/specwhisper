// All prompts in one place. The ticket is written in 5 small parts so it also
// works with Chrome's small built-in model, and so sections appear as they are ready.

export const SYSTEM_BA = `You are a senior Business Analyst who writes clear, testable Jira tickets.
- Use simple, plain English and short sentences.
- Never invent business rules, numbers, limits, roles or system behaviour. If something is not in the input, still write a sensible value but add "(assumed)" right after it.
- Every acceptance criterion must have a clear pass or fail.
- Do not use vague words such as "properly", "user-friendly", "fast", "intuitive", "seamless", "etc", "as needed".`;

// The ticket template: the team's Definition of Ready sections plus the
// operational, rollout and governance details a BA should cover.
export const TITLES = [
  'Title',
  'User story',
  'Business context & background',
  'Flow diagram',
  'Acceptance criteria',
  'Business rules & validations',
  'UI/UX & design assets',
  'Data, API & integration notes',
  'Non-functional requirements',
  'Feature flag & release strategy',
  'Data migration & backfill',
  'Notifications & communications',
  'Audit logging & reporting',
  'Test data & environment needs',
  'Out of scope',
  'Dependencies',
  'Assumptions & open questions',
  'Jira fields & sign-off',
  'Comments / Additional notes'
];

// Section numbers by name - use these instead of bare numbers.
export const SEC = {
  title: 1, story: 2, context: 3, flow: 4, ac: 5, rules: 6, ui: 7, data: 8, nfr: 9,
  release: 10, migration: 11, notify: 12, audit: 13, testdata: 14,
  scope: 15, deps: 16, questions: 17, meta: 18, comments: 19
};

// Sections that often do not apply: the AI writes "Not applicable" and they start closed.
export const OPTIONAL = [SEC.release, SEC.migration, SEC.notify, SEC.audit, SEC.meta, SEC.comments];

const NA = 'If it clearly does not apply to this story, write only "Not applicable - <one short reason>".';

export const RULES = {
  1: 'Title: short action + area, for example "Checkout: apply promo code". One line.',
  2: 'User story: one sentence "As a <specific role or persona>, I want to <action or goal>, so that <business value>."',
  3: 'Business context & background: a line "**Summary:**" with 2-3 sentences on the current problem, business driver or user workflow; then a line "**Traceability:**" listing the parent Epic, BRD and roadmap item with any links from the input (write "Epic: to be linked (assumed)" when not given).',
  4: 'Flow diagram: one Mermaid flowchart inside a ```mermaid code block, starting with "flowchart TD". Show the happy path, alternate paths and error paths. Use simple node ids (A, B, C1) and put every label in double quotes, for example A["Open cart"] --> B{"Code valid?"} and B -- "No" --> E["Show error"]. Labels: 6 words or fewer, with no brackets, quotes or semicolons inside.',
  5: 'Acceptance criteria: three groups, each starting with a bold line: "**Happy path**", "**Negative and edge cases**", "**Permissions and roles**". Under them, numbered lines "**AC-1** Given … When … Then …", numbering continuing across the groups. Happy path: 1-3. Negative and edge cases: 2-4 covering invalid inputs, empty states, timeouts and boundary limits (for example maximum length). Permissions and roles: 1-2 saying who can view, edit or trigger the action. Each one pass or fail. At most 10 in total.',
  6: 'Business rules & validations: a bold line "**Rules**" then a Markdown table | ID | Rule | Condition | Expected result | with IDs BR-1, BR-2… and exact formulas, amounts and currency (for example "Discount applies only if cart value > ₹1,000"). Then a bold line "**Field validations**" and a Markdown table | Field | Mandatory | Type / format | Validation | Error message | with the exact error message text.',
  7: 'UI/UX & design assets: three bold lines with short lists under each: "**Designs**" (Figma / Adobe XD / wireframe / prototype links from the input and each attached screenshot as "Screenshot N: <what it shows>"; write "Designs to be linked (assumed)" if none), "**Content and copy**" (labels, button text, tooltips, localization), "**Responsive behaviour**" (desktop vs tablet vs mobile).',
  8: 'Data, API & integration notes: a bold line "**Data and APIs**" with a short list of where data comes from and goes to (database fields, internal or third-party APIs, payload fields); then a bold line "**Analytics events**" and a Markdown table | Event name | Fired when | Properties | (Google Analytics, Mixpanel or similar).',
  9: 'Non-functional requirements: three bold lines with short lists: "**Performance**" (load or response times with numbers, for example "page loads in under 2 seconds"), "**Security and compliance**" (data masking, PII handling, encryption, audit logging), "**Accessibility**" (WCAG 2.1 AA, screen reader labels, keyboard navigation). Mark numbers not given in the input "(assumed)".',
  10: `Feature flag & release strategy: a line "**Feature flag:**" with the flag name (for example "promo_codes_checkout") and the tool if known (LaunchDarkly or similar), a line "**Rollout:**" (phased rollout, % of users, A/B test or all users) and a line "**Rollback plan:**" saying what happens if the flag is turned off in production (for example whether existing data still shows correctly). ${NA}`,
  11: `Data migration & backfill: a line "**Existing data:**" saying how existing records behave - one-time script or backfill, or the rule only applies to new records after release - and a line "**Default values:**" for existing users who have not set the new setting yet. ${NA}`,
  12: `Notifications & communications: a Markdown table | Trigger | Channel (email / SMS / push / in-app) | Recipient | Subject / title | Message (with {{variables}}) | with exact copy and dynamic variables such as {{User_First_Name}}. ${NA}`,
  13: `Audit logging & reporting: a line "**Audit trail:**" saying what must be logged (for example "user ID, timestamp, old and new value whenever a record is updated") and a line "**Reporting impact:**" for BI dashboards, CSV exports or scheduled reports that need new columns. ${NA}`,
  14: 'Test data & environment needs: a Markdown table | Scenario | Account / role | Data values | Environment |, one row per main acceptance criterion, with clearly fake values and never real passwords. Then a bold line "**Environment needs**" with a short list: user personas or test accounts, mock API responses, sandbox setups or credentials QA needs (credentials are supplied at run time, never written in the ticket).',
  15: 'Out of scope: a short list of what this story does not cover, to prevent scope creep.',
  16: 'Dependencies: a short list of upstream or downstream stories, external vendor approvals and environment setups needed before work starts. Write "None known" if none.',
  17: 'Assumptions & open questions: a bold line "**Assumptions**" with a list of everything assumed while writing the story (every "(assumed)" item); then a bold line "**Open questions / decisions log**" and a Markdown table | # | Question | Owner | Due | Status | with owner PO, Dev, QA, Design or Business, due "Before grooming" unless a date is given, and status "Open".',
  18: 'Jira fields & sign-off: a Markdown table | Field | Value | with rows Labels, Components (system modules such as frontend, payments, auth), Priority, Story points (write "To be sized in refinement" unless given), Fix version, UAT sign-off (the Product Owner or business stakeholder who approves UAT) and Stakeholders. Mark guesses "(assumed)".',
  19: 'Comments / Additional notes: any useful details from the input that do not fit the sections above (decisions, meeting notes, links, reminders). Write "None" if there is nothing.'
};

export const PARTS = [
  { id: 'core', label: 'story, context and rules', sections: [1, 2, 3, 6] },
  { id: 'flow', label: 'flow diagram', sections: [4] },
  { id: 'ac', label: 'acceptance criteria and test data', sections: [5, 14] },
  { id: 'design', label: 'UI, data and non-functional needs', sections: [7, 8, 9] },
  { id: 'ops', label: 'release, migration, notifications and audit', sections: [10, 11, 12, 13] },
  { id: 'rest', label: 'scope, questions and Jira fields', sections: [15, 16, 17, 18, 19] }
];

// Short rules for local AI (Chrome built-in, Ollama): one line each with a tiny
// example. Long instructions make small models slow, and they copy them into the ticket.
export const RULES_LOCAL = {
  1: 'One short line: action + area. Example: Checkout: apply promo code',
  2: 'One sentence. Example: As a shopper, I want to apply a promo code, so that I pay less.',
  3: 'Two lines. Example:\n**Summary:** Shoppers cannot use campaign codes today.\n**Traceability:** Epic: to be linked (assumed)',
  4: 'A Mermaid flowchart in a ```mermaid block. Example:\n```mermaid\nflowchart TD\n  A["Open cart"] --> B{"Code valid?"}\n  B -- "Yes" --> C["Show discount"]\n  B -- "No" --> D["Show error"]\n```',
  5: '3 groups with bold headings. Example:\n**Happy path**\n**AC-1** Given a valid code When I apply it Then the total drops by 10%.\n**Negative and edge cases**\n**AC-2** Given an expired code When I apply it Then I see "Code expired".\n**Permissions and roles**\n**AC-3** Given a guest When they open the cart Then the promo field is hidden.\nWrite 4 to 7 different criteria. Never repeat one.',
  6: 'Two tables. Example:\n**Rules**\n| ID | Rule | Condition | Expected result |\n|---|---|---|---|\n| BR-1 | 10% off | Cart over ₹1,000 | Discount applied |\n**Field validations**\n| Field | Mandatory | Type / format | Validation | Error message |\n|---|---|---|---|---|\n| Promo code | Yes | Text | 4-12 letters | "Enter a valid code" |',
  7: 'Three short lists. Example:\n**Designs**\n- Designs to be linked (assumed)\n**Content and copy**\n- Button text: Apply\n**Responsive behaviour**\n- Mobile: field shown under the total',
  8: 'Example:\n**Data and APIs**\n- POST /api/promo/apply (assumed)\n**Analytics events**\n| Event name | Fired when | Properties |\n|---|---|---|\n| promo_applied | Code accepted | code, amount |',
  9: 'Example:\n**Performance**\n- Responds in under 1 second (assumed)\n**Security and compliance**\n- No personal data stored\n**Accessibility**\n- WCAG 2.1 AA, works with keyboard and screen reader',
  10: 'Example:\n**Feature flag:** promo_codes_checkout\n**Rollout:** 10% of users, then all\n**Rollback plan:** hide the field; old orders still show the discount\nOr: Not applicable - <reason>',
  11: 'Example:\n**Existing data:** only new orders use codes\n**Default values:** no code applied\nOr: Not applicable - <reason>',
  12: 'Example:\n| Trigger | Channel | Recipient | Subject / title | Message |\n|---|---|---|---|---|\n| Code applied | Email | Shopper | Your discount | Hi {{User_First_Name}}, you saved {{Amount}}. |\nOr: Not applicable - <reason>',
  13: 'Example:\n**Audit trail:** log user ID, code and time\n**Reporting impact:** add a Promo code column to the sales report\nOr: Not applicable - <reason>',
  14: 'Example:\n| Scenario | Account / role | Data values | Environment |\n|---|---|---|---|\n| Valid code | shopper@test.com | SAVE10 | Stage |\n**Environment needs**\n- Stage with a mock promo API',
  15: 'A short list. Example:\n- Gift cards\n- Stacking two codes',
  16: 'A short list, or "None known".',
  17: 'Example:\n**Assumptions**\n- One code per order\n**Open questions / decisions log**\n| # | Question | Owner | Due | Status |\n|---|---|---|---|---|\n| 1 | What is the maximum discount? | PO | Before grooming | Open |',
  18: 'Example:\n| Field | Value |\n|---|---|\n| Labels | checkout |\n| Components | payments |\n| Priority | High (assumed) |\n| Story points | To be sized in refinement |\n| UAT sign-off | Product Owner (assumed) |',
  19: 'Other useful notes from the input, or "None".'
};

// "Write the ticket" writes only the main sections; the BA fills the rest one by one.
export const WRITE_PARTS = [
  { id: 'core', label: 'title, story and context', sections: [1, 2, 3] },
  { id: 'ac', label: 'acceptance criteria', sections: [5] },
  { id: 'flow', label: 'flow diagram', sections: [4] }
];

export function partPrompt(part, inputBlock, instruction, ticketSoFar, { short = false } = {}) {
  const heads = part.sections.map((n) => `## ${n}. ${TITLES[n - 1]}`).join('\n');
  if (short) {
    const rules = part.sections.map((n) => `## ${n}. ${TITLES[n - 1]}\n${RULES_LOCAL[n]}`).join('\n\n');
    return `${instruction || 'Write part of a Jira ticket from the notes below.'}
Write ONLY these sections, each starting with its heading. Use the facts from the notes, not the examples. Mark guesses "(assumed)". No other text.

${rules}

NOTES:
${String(inputBlock).slice(0, 3000)}
${ticketSoFar ? `\nTICKET SO FAR:\n${ticketSoFar}\n` : ''}`;
  }
  const rules = part.sections.map((n) => `- ${RULES[n]}`).join('\n');
  return `${instruction || 'Write part of a Jira ticket from the input below.'}

Write ONLY these sections, each starting with its exact heading:
${heads}

Rules:
${rules}

Return only the Markdown for these sections. No introduction and no closing remarks.

INPUT:
${inputBlock}
${ticketSoFar ? `\nTICKET WRITTEN SO FAR (stay consistent with it):\n${ticketSoFar}\n` : ''}`;
}

export function fixMermaidPrompt(code, error) {
  return `This Mermaid flowchart does not render. Error: ${String(error).slice(0, 200)}

Rewrite it as a valid Mermaid flowchart with the same steps. Start with "flowchart TD". Use simple node ids (A, B, C1) and put every label in double quotes. No brackets, quotes or semicolons inside labels.
Return only the code inside a \`\`\`mermaid code block.

${code}`;
}

export function reviewPrompt(issueText) {
  return `Review this existing Jira ticket as a senior Business Analyst preparing it for sprint grooming.

Return Markdown with exactly these sections:
## Verdict
One of: Ready / Needs work / Not ready - then one sentence.
## Gaps
A table | # | Gap | Why it matters | Suggested fix | with the 3 to 8 most important gaps: unclear user or value, missing business rules, vague or untestable acceptance criteria, missing error and edge cases, missing test data, missing flow, missing designs, story too big, unclear scope, hidden dependencies.

TICKET:
${issueText}`;
}

export function comparePrompt(storyText, stepsText, startUrl) {
  return `Compare what a Jira story expects with what the app actually did in a recorded user flow.
Judge only from the recorded steps. If the story expects something that was not part of the recording, say "Not recorded". Values shown as •••• were masked on purpose.

Return Markdown with these sections:
## Summary
Two sentences.
## Current vs expected
A table | # | Story expects | App does (recorded) | Result | where Result is one of: Match, Different, Missing in app, Not recorded.
## Possible bugs
A list, or "None found".
## Missing from the story
Behaviour seen in the app that the story does not describe.

STORY:
${storyText}

RECORDED FLOW (start: ${startUrl || 'unknown'}):
${stepsText}`;
}

// Which part of the ticket to rewrite for each failed readiness check.
export const CHECK_TO_PART = {
  story: 'core', context: 'core', trace: 'core', rules: 'core', validations: 'core',
  flow: 'flow',
  ac: 'ac', happy: 'ac', negative: 'ac', roles: 'ac', acsize: 'ac', data: 'ac', env: 'ac',
  ui: 'design', responsive: 'design', api: 'design', analytics: 'design', perf: 'design', security: 'design', a11y: 'design',
  release: 'ops', migration: 'ops', notify: 'ops', audit: 'ops',
  scope: 'rest', deps: 'rest', assumptions: 'rest', questions: 'rest', meta: 'rest', signoff: 'rest',
  vague: null
}

// ---------- autocomplete ----------
export const COMPLETE_SYSTEM = `You are an autocomplete for a Business Analyst writing a Jira ticket.
Reply with ONLY the words that should come next at the cursor: at most 15 words, on one line.
Do not repeat the text before the cursor. No quotes, no explanation, no Markdown headings.
If you have nothing useful, reply with an empty line.`;

export function completePrompt({ sectionN, title, story, before }) {
  const where = sectionN
    ? `Section ${sectionN}. ${TITLES[sectionN - 1]} - format: ${RULES[sectionN]}`
    : 'Rough notes that will be turned into a Jira ticket.';
  return `${title ? `Ticket: ${title}\n` : ''}${story ? `Story: ${story}\n` : ''}Writing: ${where}

Text so far (continue right after the last character):
${String(before).slice(-1500)}<cursor>`;
}

// ---------- test suggestions ----------
// Every section except the diagram can get AI suggestions.
// kind "replace": alternatives to pick one; kind "add": items to add.
export const SUGGESTABLE = {
  1: { kind: 'replace', what: 'better titles' },
  2: { kind: 'replace', what: 'better user story statements' },
  3: { kind: 'add', what: 'context and traceability details' },
  5: { kind: 'add', what: 'acceptance criteria' },
  6: { kind: 'add', what: 'business rules and field validations' },
  7: { kind: 'add', what: 'UI/UX details' },
  8: { kind: 'add', what: 'data, API and analytics notes' },
  9: { kind: 'add', what: 'non-functional requirements' },
  10: { kind: 'add', what: 'release and rollback details' },
  11: { kind: 'add', what: 'migration and default-value details' },
  12: { kind: 'add', what: 'notifications' },
  13: { kind: 'add', what: 'audit and reporting needs' },
  14: { kind: 'add', what: 'test data rows' },
  15: { kind: 'add', what: 'out-of-scope items' },
  16: { kind: 'add', what: 'dependencies' },
  17: { kind: 'add', what: 'open questions' },
  19: { kind: 'add', what: 'useful notes' }
};

const SUGGEST_ASK = {
  1: 'Suggest 3 better titles for this ticket: short action + area, for example "Checkout: apply promo code".',
  2: 'Suggest 3 better user story statements, each "As a <specific role>, I want to <action>, so that <business value>." Keep the same meaning, make it clearer and more specific.',
  3: 'Suggest 3 missing details for the business context: the current problem, the business driver, or traceability (parent Epic, BRD, roadmap item). Short sentences.',
  5: 'Suggest 3 more acceptance criteria that are NOT already covered - especially negative and edge cases (invalid inputs, empty states, timeouts, boundary limits) and permission cases. Each written as Given … When … Then ….',
  6: 'Suggest 3 more rows that are NOT already covered: business rules as | BR-n | Rule | Condition | Expected result | (continue the BR numbering) and field validations as | Field | Mandatory | Type / format | Validation | Error message | with the exact error text. One Markdown table row per line, nothing else.',
  7: 'Suggest 3 missing UI/UX details: content and copy (labels, tooltips, error text, localization) and responsive behaviour on desktop, tablet and mobile. Start each with a bold label, for example "**Mobile:** …".',
  8: 'Suggest 3 missing data, API or analytics notes: data source and destination, API endpoints or payload fields, and analytics events to fire (event name, when, properties). Start each with a bold label, for example "**Event:** …".',
  9: 'Suggest 3 more non-functional requirements that are NOT already listed - performance (with numbers), security and compliance (PII, masking, encryption, audit logging) and accessibility (WCAG, screen reader, keyboard). Start each with a bold label, for example "**Performance:** …".',
  10: 'Suggest 3 release details: a feature flag name, a rollout approach (phased %, A/B test) and what happens on rollback when the flag is turned off. Start each with a bold label, for example "**Rollback:** …".',
  11: 'Suggest 3 data migration details: how existing records behave (backfill script or new records only) and default values for existing users. Start each with a bold label.',
  12: 'Suggest 3 notifications this story may need: trigger, channel (email, SMS, push, in-app), recipient and the exact message with {{variables}}. Start each with a bold label, for example "**Email:** …".',
  13: 'Suggest 3 audit or reporting needs: what to log (user ID, timestamp, old and new value) and which dashboards, CSV exports or scheduled reports need new columns. Start each with a bold label.',
  14: 'Suggest 3 more test data rows that are NOT already covered - include invalid, boundary and different-role cases. One per line, each a Markdown table row: | Scenario | Account / role | Data values | Environment |. Clearly fake values only.',
  15: 'Suggest 3 things that should be clearly OUT of scope for this story, to prevent scope creep.',
  16: 'Suggest 3 likely dependencies: upstream or downstream stories, vendor approvals, or environment setups needed before work starts.',
  17: 'Suggest 3 open questions the BA should ask before grooming. End each with the owner in brackets: (PO), (Dev), (QA), (Design) or (Business).',
  19: 'Suggest 3 useful notes for the team that do not fit the other sections - for example support, training or go-live communication notes.'
};

export function suggestPrompt(sectionN, ticketMd) {
  const table = sectionN === 6 || sectionN === 14;
  return `${SUGGEST_ASK[sectionN]}
${table ? 'Reply with only the table rows, one per line.' : 'Reply with only the suggestions, one per line, each starting with "- ", each under 25 words.'} Do not repeat what the ticket already says. Mark anything not supported by the ticket with "(assumed)".

TICKET:
${ticketMd}`;
}

// ---------- diagram change with words ----------
export function diagramChangePrompt(code, request) {
  return `Here is a Mermaid flowchart for a Jira ticket. Change it as requested.
Keep existing node ids and labels unless the request changes them. Use simple node ids (A, B, N1) and put every label in double quotes. Labels: 6 words or fewer, no brackets, quotes or semicolons inside.
Return only the full new chart inside a \`\`\`mermaid code block.

REQUEST: ${request}

CHART:
${code}`;
}
