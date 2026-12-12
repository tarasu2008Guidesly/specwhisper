// Definition of Ready checker - runs locally, no AI needed.
// Follows the team's DoR template: story, context + traceability, acceptance criteria
// (happy / negative / roles), rules + validations, UI/UX, data + analytics, NFRs,
// scope and dependencies - plus flow, test data and open questions.

export const VAGUE_WORDS = [
  'properly', 'user-friendly', 'user friendly', 'fast', 'quickly', 'easy', 'easily', 'intuitive',
  'etc', 'as needed', 'should work', 'appropriate', 'appropriately', 'robust', 'seamless',
  'seamlessly', 'tbd', 'and so on', 'nice to have', 'standard behaviour',
  'standard behavior', 'as usual', 'if possible'
];

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function countAcceptanceCriteria(text) {
  const t = text || '';
  const labelled = new Set((t.match(/\bAC-?\s?\d+\b/gi) || []).map((s) => s.replace(/\s|-/g, '').toUpperCase()));
  if (labelled.size) return labelled.size;
  return (t.match(/\bgiven\b[\s\S]{0,400}?\bwhen\b[\s\S]{0,400}?\bthen\b/gi) || []).length;
}

export function findVagueWords(text) {
  const t = text || '';
  return VAGUE_WORDS.filter((w) => new RegExp(`(^|[^\\w-])${escRe(w)}([^\\w-]|$)`, 'i').test(t));
}

export const MAX_AC = 10;

export function checkReadiness(text) {
  const t = text || '';
  const ac = countAcceptanceCriteria(t);
  const has = (re) => re.test(t);
  const vague = findVagueWords(t);
  const c = (id, group, name, pass, hint) => ({ id, group, name, pass: !!pass, hint });
  const checks = [
    c('story', 'Story', 'User story (As a… I want… so that…)',
      has(/\bas an?\b[\s\S]{1,200}?\bi (want|need|can)\b[\s\S]{1,300}?\bso that\b/i),
      'Say who the user is, what they want and why it matters.'),
    c('context', 'Context', 'Business context',
      has(/business context|background|summary:|current (problem|process|workflow)|business driver/i),
      'Add 2-3 sentences on the current problem or business driver.'),
    c('trace', 'Context', 'Traceability (Epic / BRD / roadmap)',
      has(/\bepic\b|\bbrd\b|roadmap|parent (story|ticket|issue)|\b[A-Z][A-Z0-9]+-\d+\b/),
      'Link the parent Epic, BRD or roadmap item.'),
    c('flow', 'Story', 'Flow diagram',
      has(/```\s*mermaid|\bflowchart\s+(td|lr|tb|rl|bt)\b|\bgraph\s+(td|lr|tb)\b|flow diagram|process flow/i),
      'Add a flowchart with the happy, alternate and error paths.'),
    c('ac', 'Acceptance criteria', 'Acceptance criteria (Given / When / Then)',
      has(/\bgiven\b[\s\S]{0,400}?\bwhen\b[\s\S]{0,400}?\bthen\b/i) || /^\s*[-*]\s.{10,}/m.test(t) && has(/acceptance criteria/i),
      'Write each criterion as Given / When / Then with a clear pass or fail.'),
    c('happy', 'Acceptance criteria', 'Happy path covered',
      has(/happy path|main (flow|scenario)|success(ful)? (case|scenario)/i),
      'Add the standard behaviour when everything goes right.'),
    c('negative', 'Acceptance criteria', 'Negative and edge cases',
      has(/negative|edge case|invalid|empty|timeout|time out|boundary|max(imum)? (length|limit|characters)|error (message|state|case)/i),
      'Cover invalid inputs, empty states, timeouts and limits.'),
    c('roles', 'Acceptance criteria', 'Permissions and roles',
      has(/permission|\broles?\b|admin|\bguest\b|logged[- ]in|logged[- ]out|unauthori[sz]ed|(can|cannot|can't) (view|see|edit|delete|access)/i),
      'Say who can view, edit or trigger this action.'),
    c('acsize', 'Acceptance criteria', `Small enough (${MAX_AC} or fewer criteria)`,
      ac <= MAX_AC,
      `${ac} criteria found. Split this into smaller stories.`),
    c('rules', 'Rules', 'Business rules',
      has(/business rules?|\bBR-?\d+\b/i),
      'List each rule as condition → expected result, with exact numbers.'),
    c('validations', 'Rules', 'Field validations and error messages',
      has(/field validations?|mandatory|required field|error message|validation/i),
      'For each field: mandatory or optional, format, and the exact error message.'),
    c('ui', 'UI/UX', 'Design links (Figma, XD, wireframes)',
      has(/figma\.com|adobe xd|xd\.adobe|wireframe|prototype|mockup|screenshot|design link/i),
      'Link the Figma / XD screens or attach screenshots.'),
    c('responsive', 'UI/UX', 'Responsive behaviour (desktop / mobile)',
      has(/responsive|mobile|tablet|desktop|breakpoint/i),
      'Say how it behaves on desktop, tablet and mobile.'),
    c('api', 'Data', 'Data and API notes',
      has(/\bapi\b|endpoint|payload|database|\bdb\b|table|integration|third[- ]party|source/i),
      'Say where the data comes from and where it goes.'),
    c('analytics', 'Data', 'Analytics / tracking events',
      has(/analytics|tracking|mixpanel|google analytics|\bga4?\b|segment|event name|events? (fired|to fire)/i),
      'List the analytics events to fire, or write "No tracking needed".'),
    c('perf', 'NFR', 'Performance target',
      has(/performance|load time|response time|\bsla\b|under \d+\s*(ms|s|sec|seconds)|\d+\s*(ms|seconds)/i),
      'Give a load or response time target with a number.'),
    c('security', 'NFR', 'Security and compliance',
      has(/security|\bpii\b|personal data|mask|encrypt|audit log|gdpr|compliance/i),
      'Cover PII, masking, encryption or audit logging - or say none apply.'),
    c('a11y', 'NFR', 'Accessibility (WCAG)',
      has(/accessib|wcag|screen reader|keyboard|aria|colour contrast|color contrast/i),
      'State the WCAG level, screen reader and keyboard needs.'),
    c('release', 'Release', 'Feature flag & rollback plan',
      has(/feature flag|feature toggle|launchdarkly|rollback|roll back|phased rollout|a\/b test/i),
      'Say if a feature flag is needed and what happens when it is turned off - or "Not applicable".'),
    c('migration', 'Release', 'Existing data & default values',
      has(/migration|backfill|existing (data|records|users)|legacy|default value/i),
      'Say how existing records and users behave - or "Not applicable".'),
    c('notify', 'Release', 'Notifications (email / SMS / push / in-app)',
      has(/notification|e-?mail|\bsms\b|push|in-app alert|in-app message/i),
      'List triggers and exact message copy with {{variables}} - or "Not applicable".'),
    c('audit', 'Release', 'Audit trail & reporting impact',
      has(/audit|reporting|dashboard|csv export|scheduled report|\bbi\b/i),
      'Say what must be logged and which reports change - or "Not applicable".'),
    c('data', 'Testing', 'Test data',
      has(/test data|test account|sample data/i),
      'Add accounts, roles and sample values for each scenario.'),
    c('env', 'Testing', 'Environment needs (personas, mocks, sandbox)',
      has(/environment needs|sandbox|mock|persona|staging|\bstage\b|\bqa environment|test environment/i),
      'Say which personas, mock APIs or sandbox setups QA needs.'),
    c('scope', 'Scope', 'Out of scope',
      has(/out of scope|not in scope|not included/i),
      'Say what this story does not cover.'),
    c('deps', 'Scope', 'Dependencies',
      has(/dependenc|depends on|blocked by|none known|vendor approval|environment set ?up/i),
      'List blocking stories, vendor approvals or environment setups - or "None known".'),
    c('assumptions', 'Scope', 'Assumptions listed',
      has(/assumptions?\b|assuming/i),
      'Write down what you assumed while writing the story.'),
    c('questions', 'Scope', 'Open questions with owners',
      has(/open questions?|decisions? log|questions for/i) && has(/\b(owner|PO|product owner|dev|qa|design|business)\b/i),
      'List unknowns, each with an owner and a due date.'),
    c('meta', 'Jira', 'Labels, components, priority, story points',
      has(/labels?|components?/i) && has(/priority|story points?|estimate/i),
      'Set labels and components, priority, and story points (or "to be sized").'),
    c('signoff', 'Jira', 'UAT sign-off owner',
      has(/sign-?off|\buat\b|user acceptance|approver|stakeholders?/i),
      'Name the Product Owner or stakeholder who approves UAT.'),
    c('vague', 'Language', 'No vague words',
      vague.length === 0,
      vague.length ? `Replace vague words: ${vague.join(', ')}.` : '')
  ];
  const passed = checks.filter((x) => x.pass).length;
  const score = Math.round((passed / checks.length) * 100);
  const verdict = score >= 85 ? 'Ready' : score >= 55 ? 'Needs work' : 'Not ready';
  return { score, verdict, checks, acCount: ac, vague };
}
