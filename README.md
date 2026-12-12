<p align="center"><img src="docs/logo.svg" width="96" alt="SpecWhisper logo"></p>

# SpecWhisper - BA Ticket Writer

**Rough notes in. Jira-ready ticket out.** A free Chrome extension that helps business analysts write tickets that are ready for grooming: user story, Given/When/Then acceptance criteria, business rules, a flow diagram and a Definition of Ready check.

- 🌐 Website: https://www.whisperstudio.pro/specwhisper/
- 🧩 Chrome Web Store: install "SpecWhisper - BA Ticket Writer" from the store
- 🔒 Privacy: https://www.whisperstudio.pro/specwhisper/privacy
- ✉️ Contact: tarasu2008@gmail.com

![SpecWhisper writing a ticket](docs/screenshots/screenshot-1-write.png)

## Start here - three clear choices

| Choice | What you give it | Button |
|---|---|---|
| 📝 **New ticket** | Notes, an email, screenshots (Ctrl+V), and an optional **Design link** | ✨ Write the ticket |
| 🔍 **Improve a Jira ticket** | The Jira ticket link | Review & improve |
| 🎬 **Record app flow** | The app or website link | Start recording (press **Stop** on the app page) |

## The ticket - 19 sections

1. Title · 2. User story · 3. Business context & background (summary, traceability) · 4. Flow diagram
5. Acceptance criteria (Happy path / Negative & edge cases / Permissions & roles) · 6. Business rules & validations (rules + field validations with error text)
7. UI/UX & design assets (designs, copy & localization, responsive) · 8. Data, API & integration notes (+ analytics events) · 9. Non-functional requirements (performance, security & compliance, accessibility)
10. Feature flag & release strategy · 11. Data migration & backfill · 12. Notifications & communications · 13. Audit logging & reporting
14. Test data & environment needs · 15. Out of scope · 16. Dependencies · 17. Assumptions & open questions (decisions log) · 18. Jira fields & sign-off (labels, components, priority, story points, UAT owner) · 19. Comments / Additional notes

- Sections that don't apply say **"Not applicable - reason"** and are shown muted.
- **▾ / ▸** opens and closes each section (a one-line preview shows when closed). **Expand all / Collapse all** in the toolbar. Rollout, Jira-fields and comment sections start closed.
- Click a section to edit it. Anything the AI guessed is highlighted as **assumed** on the page; Copy for Jira and Download leave that word out.
- **Readiness** score checks ~30 points from the team's DoR (story, traceability, happy/negative/roles, validations, responsive, analytics, performance, security, WCAG, flag & rollback, migration, notifications, audit, environment, assumptions, decision owners, labels/priority/points, UAT sign-off). Click a missing chip to jump there.
- **Auto-save** on every field as you type ("✓ Saved" at the top). Nothing is lost if the tab closes.


## AI help

- **✨ Write the ticket** writes the main sections; text appears as it is written.
- **✨ Fill with AI** on any empty section writes just that section.
- **✨ Suggest more / Suggest better** on every section: extra acceptance criteria, validations, NFRs, test data, questions… or better titles and story statements. Click a suggestion to add it, numbered and formatted.
- **Fix gaps** improves up to 2 written sections per click (press again for the next ones).
- **Autocomplete**: grey ghost text while you type in notes or any section. **Tab** accepts, **Esc** dismisses. Some suggestions are instant (e.g. the next "**AC-4** Given").
- **Flow diagram tools**: click a box, then **+ Step**, **+ Decision** (Yes/No), **Connect**, **Rename** (or double-click), **Delete**, **Undo**, **↓/→** direction, **Change with AI** ("add an OTP check after login"), or **Edit as text**.


## Record → ticket

Record the flow first, press **Stop**, then **📝 Write ticket from this recording**: the recorded steps become the flow diagram and the AI writes the other sections from what the app did (guesses are marked *assumed* on the page).


## Which AI? (click the AI badge at the top)

| Option | Cost | Notes |
|---|---|---|
| Chrome built-in (default) | Free | Runs on the laptop, no key. Needs Chrome 138+ and about 16 GB RAM. Slower (about 10-60 s per answer; the first use downloads the model once), simpler output, cannot read screenshots. Suggestions appear one by one with a timer and a **Cancel** button. |
| Ollama | Free | Local models; SpecWhisper lists the ones you installed. No special start-up needed. Thinking models (qwen3, deepseek-r1) run with thinking off. |
| Your own key | Paid per use | Claude (`sk-ant-…`), OpenAI (`sk-…`) or Gemini (`AIza…`) - detected from the key. Best quality, reads screenshots. Autocomplete uses the provider's faster model. |

The same menu turns **Autocomplete** on or off.


## Jira, copy and recording

- Jira is read with your own browser login (Cloud `/rest/api/3`, Server/Data Center `/rest/api/2`). No API token or admin.
- **Copy for Jira** keeps headings, tables and the diagram as a picture - click into Description and press Ctrl+V.
- Recording masks passwords, OTP, card, CVV, PIN and token fields (••••). **Use as ticket flow** and **Download test case** (testwhisper `.md`) work from the recording.


## Screenshots

| | |
|---|---|
| ![Acceptance criteria](docs/screenshots/screenshot-2-criteria.png) | ![Flow diagram](docs/screenshots/screenshot-3-diagram.png) |
| ![Improve a Jira ticket](docs/screenshots/screenshot-4-review.png) | ![Record app flow](docs/screenshots/screenshot-5-record.png) |

## Install

**From the Chrome Web Store** (recommended): search for "SpecWhisper - BA Ticket Writer" and click **Add to Chrome**.

**From this repo** (for development):
1. Download or clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the repo folder.
3. Click the SpecWhisper icon or press **Alt+Shift+S**.

Needs Chrome 138 or later. SpecWhisper asks for one site at a time: when you link a Jira ticket or record an app, Chrome asks you to allow that site. Screenshots in a recording need one more permission, asked only when you press **Allow screenshots**.

## Privacy

No server, no account, no tracking. Drafts, recordings and the optional key stay in your browser. Text goes only to the AI you choose; Chrome built-in AI and Ollama never leave your computer. Full policy: https://www.whisperstudio.pro/specwhisper/privacy

## For developers

```
manifest.json      MV3 manifest
background.js      opens the page, right-click menu, recording state
recorder.js        injected into the recorded tab (badge + Stop)
app/app.html|css|js  the page
app/prompts.js     template (19 sections), all prompts
app/dor.js         readiness checks
app/ticket.js      sections, links, old-draft conversion
app/complete.js    autocomplete + suggestions
app/diagram.js     diagram editing
app/ai.js          Chrome built-in / Ollama / key
app/jira.js, markdown.js, flow.js
lib/mermaid.min.js Mermaid 11.16.1 (MIT)
tests/run.mjs      node --experimental-default-type=module tests/run.mjs
```

## Contributing

Issues and pull requests are welcome. Please run the tests before opening a pull request:

```
node --experimental-default-type=module tests/run.mjs
```

## License

[MIT](LICENSE) © 2026 Thennarasu Dinamani (Whisper Studio). Bundles Mermaid (MIT), see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Jira is a trademark of Atlassian. SpecWhisper is an independent tool and is not affiliated with Atlassian.
