# Apna Expert Audit

A small web app for the support team to audit Apna Expert (support bot) chats from a MongoDB export of the `supportPostChat` collection, until the analytics tables are ready.

- Drop a MongoDB export (JSON/NDJSON) or a transcripts CSV downloaded from BlueMachines and it shows 9 audit queues, headline numbers, and every chat with its transcript and the evaluator's turn-by-turn notes.
- The **Reports** tab (`#/dashboard`) is the daily report. The top block is Total Chats, Chats where employer responded, OOO chat count, and Working hours chat count. The date table uses the sheet names under Bot Resolved, Handshake, Bot CSAT, and Human connect CSAT, one row per day plus Total. Every number opens those chats in Review. **Download report (CSV)** is that table. **Detailed metrics** is the split that is not a column (CSAT after inactivity and after acknowledgement, Handshake failed working hrs Count by reason, the out-of-hours message, and Human CSAT not sent by reason) and its CSV uses those names.
- The **Review** tab (`#/list`) is the daily audit list, with an Audit | Report layout switch. Saved views (Needs a check, Not reviewed, Handoff didn't happen, CSAT No, Out of hours, All) sit above the Audit list with counts for the current date range; the last view is remembered in this browser. A report number opens `#/list?report=<day|total>:<key>` on the Report layout and hides the saved views until it is cleared. Search (name, phone, user id, conversation id) is always visible on the Audit list; other filters sit under More filters and show as removable chips. Compact rows, review status, and downloads: **Export for audit**, **Full data export**, **Download transcripts (.txt)**, and on the Report layout **Export these rows (CSV)**. `#/transcripts` redirects here.
- Review status is stored in this browser (Pass · Minor issue · Major issue · Critical, with an issue owner and note). **Export for audit** fills `audit_result`, `issue_owner`, `auditor_notes`, `audited_by`, `audit_date` from saved reviews, and leaves them empty when a chat has not been reviewed. ⋯ → Import reviews / Export reviews shares that work as a CSV; a newer `audit_date` wins on import. Chat page shortcuts: J / K next / previous, 1–4 for Pass / Minor / Major / Critical (not while typing).
- The **Agents** tab splits every BlueMachines human-support transcript into agent sessions (one per handoff request) and shows a compact table (More columns for the rest). Slowest 20% first reply / handle time and top 20% came back (agents with at least 5 sessions) get a small highlight. Click an agent for their page; each session row shows review status. The outcome filter includes Agent didn't resolve (no CSAT sent).
- **Data never leaves the browser.** Files are read locally. Nothing is uploaded or stored on a server, so the Vercel deployment holds no chat data. Refreshing the tab clears the loaded chats.
- No build step, no dependencies: plain HTML, CSS and JavaScript modules.

## Deploy to Vercel

**Option A: from GitHub (recommended)**
1. Create a GitHub repo and push this folder (from Cursor: *Source Control → Publish to GitHub*).
2. In Vercel: *Add New → Project → Import* the repo.
3. Framework preset: **Other**. Leave Build Command and Install Command empty. Output Directory: `.` (the root).
4. Deploy. Every push to `main` redeploys.

**Option B: from your machine**
```bash
npm i -g vercel
cd apna-expert-audit
vercel          # first time: link or create the project (preview URL)
vercel --prod   # production URL to share
```

`vercel.json` sets security headers: no outside scripts or connections, no indexing by search engines, and the page cannot be framed.

**Who can open it:** the app holds no data, so a public link exposes no chats. If you still want only your team to open it, turn on *Deployment Protection* in the Vercel project settings (what is available depends on your Vercel plan).

## Run it locally

Any static server works; ES modules do not load from `file://`.
```bash
cd apna-expert-audit
python3 -m http.server 8000      # or: npx serve .
```
Open http://localhost:8000. For quick testing, `http://localhost:8000/?file=my-export.json` loads a file placed in this folder on start (this only works on localhost). Do not commit export files: `.gitignore` excludes `*.json` exports and CSVs.

Check the rules against an export from the command line (Node 18+):
```bash
node test/check.mjs path/to/supportPostChat.json
node test/export-check.mjs path/to/bluemachines-export.csv
```

## Getting the data out of MongoDB

- **Compass:** open `supportPostChat`, filter if needed (for example `{ createdAt: { $gte: ISODate("2026-10-14") } }`), then *Export Data → Export the full collection* (or the query results) *→ JSON*.
- **Command line:**
  ```bash
  mongoexport --uri "<connection string>" --collection supportPostChat --jsonArray --out chats.json
  ```

The app reads a JSON array, one document per line, or a single document, with Mongo extended JSON (`$oid`, `$date`). It also reads the transcripts CSV downloaded directly from BlueMachines, including its embedded evaluation JSON, bot transcript, human-support transcript and handoff status. Several files can be added at once (select or drop them together) or one after another; chats are merged by conversation id, keeping the most complete copy of each chat (a later export where the agent chat had finished wins over an earlier one), with the evaluation carried over when only the shorter copy had one. The Overview lists every loaded file with its records, new chats, updated chats and dates. Other CSV files are treated as support-escalation lists.

It understands both record shapes in the collection:
1. **Raw post-chat records** (`payload.agentInteractionData.transcript`, `eval` / `payload.eval` with `turn_by_turn`), including older ones with no evaluation.
2. **Flattened rows** written from 14 Oct 2026 (`conversation_id`, `chat_date_ist`, `turns`, `transcript_json`, `metadata`, …).

## The audit queues

| Queue | Rule in this app | What the auditor checks |
|---|---|---|
| Eval Bot Flagged | Evaluator set `flag_for_review`, or the chat or any turn scored 2/5 or lower | System anomalies, factual errors, low-confidence answers |
| Frustration & Negative Sentiment | Employer used a frustration, abuse, legal or social-media word (English or Hinglish), typed `!!`/`???` or all caps, or the evaluator rated end sentiment negative | Pain points, tone, broken experience |
| Repetitive Answers & Loops | Two consecutive bot replies ≥ 85% similar, the closing line is sent twice in succession, or the evaluator reports a loop. Lines the bot may repeat on purpose (waiting for an agent, support closed, handoff failed, the platform's handback message) are not counted | Dead ends where the bot does not progress |
| Employer asked for a person | Employer asked for a human, agent, call or support team. **⚠** when the next reply did not hand off, or only *said* it would connect with no handoff call. A call about plans answered with the Sales lead line is correct (it goes to Sales, not support) | Escalation recognised immediately |
| Bot CSAT No | From prompt v124, the employer answered No to the platform's "Was your query resolved?". Older chats: no to "Did this resolve your query?", CSAT no, or evaluator outcome `unresolved`. Checked: was it passed to support? | Handoff integrity |
| Early Drop-off | Employer left after ≥ 3 bot replies (welcome not counted) and ≤ 5 messages of their own, last message from the bot, no resolution, no handoff | Answers too long, irrelevant or unhelpful |
| High-Volume Abandonment | Employer sent > 5 messages, no resolution, no handoff | Complex queries the bot could not solve |
| Support Team Escalations | Marked in the app (detail page) or imported from a CSV with a `conversation_id` column (optional `note`, `by`) | Issues reported by the support team |
| Chat Flow & Handoff Checks | Missing replies, handoff calls with no reply, requested handoffs with no agent in hours or Freshchat failed, fake connect lines, premature closing, and language: a message with Devanagari or a clear Hindi word should get Hinglish and any other full message English (short words such as "ji" or "h" do not count), a short reply ("ok", "ye", "?", an attachment) keeps the chat's language, "speak in Hindi" or "English please" holds for the rest of the chat, and one reply never mixes both; Sales leads: "which plan should I take" makes the lead in the same turn, and a yes to the Sales Team question makes one unless it was made earlier. Support offers out of hours use the evaluator's out-of-hours rule broken tag, or the chat-start clock when there is no evaluation. Not counted as a missing reply: "ok", "thanks" or "resolved" answered by the platform's own CSAT question (v133 on), and messages sent while waiting for an agent who then joined. Privacy line where it does not apply: the employer's own number, no other number or account named, or (v134 on) a bare number. From v134: the open-chat line sent twice, or a handoff call after it. From v135 (ask before every handoff): in support hours, an agent_handoff call with no support offer and no yes first is flagged ("Handoff without asking"), unless the employer asked for a person before, asked for one about a refund or with an escalation word, or answered the platform's offer after a CSAT No; a first request for a person answered with "Could you tell me what it's about first?" or a support offer is correct; the review-delayed offer for a fresh review counts as a handoff for it. The tool also flags, from v135, a support offer or "what is it about" question in a chat that started outside support hours (even when the evaluator missed it; a chat started 8:30 to 9 AM only when support answered closed), the platform CSAT question repeated right after an answer (End Chat button), and the bot's CSAT question straight after a handback. "agent" meaning someone else ("mentioned by agent") or the bot ("agent to speak in English") is not a request for a person | Broken flow and operational handoff failures |

"Resolution" on the Overview (the older combined meaning) is: the employer answered the resolve question with yes (older chats), answered Yes to the platform CSAT, the closing line was sent, or the human or evaluator CSAT was yes.

On the **audit and full exports**, `explicitly_resolved` is only the platform "Was your query resolved?" question: **CSAT** (Yes, clicked or typed), **DSAT** (No, clicked or typed), or **Not captured** (asked with no answer, the employer wrote something else, or never asked). If that platform question was never asked, the employer's answer to the bot's older "Did this resolve your query?" is used the same way.

Handoff **requests** are built from `agent_handoff` tool calls, a platform CSAT No with no tool call, and leftover agent sessions. Screens, filters and overview metrics use the **disposition** on each chat: needed, requested, happened, why requested (topic + trigger), why it didn't happen, and out-of-hours handling. **Support closed** comes only from the platform's reply, because hours vary. Outcome on Review is Agent joined, Resolved by bot, Partly resolved by bot, No query, Not resolved, Not resolved: handoff didn't happen, or Not evaluated — never the raw evaluator values `handed_off` / `handoff_closed_hours`.

All thresholds, keyword lists and fixed bot lines are in **`js/config.js`**.

**Prompt version** (filter and Bot quality table) is the prompt the bot ran on. Web chat runs on BlueMachines' Text tab, and prompts v126 to v131 went only into the Voice tab, so until 16 Dec 2026 12:40 IST (`BOT_PROMPT_SYNCED`) a chat scored by a v126 or later evaluator is shown as **Old Text prompt** and judged by its date, not by the newer rules. After that, a chat scored by an evaluator newer than the Text-tab prompt live at the time counts as the live prompt (`TEXT_PROMPT_LIVE`: v133 from 16 Dec 12:40 IST, v134 from 16 Dec 6:30 PM IST, v135 from 16 Dec 7:30 PM IST, v136 from 16 Dec 11:07 PM IST, v137 from 17 Dec 1:46 PM IST). v137 shipped with the v136 evaluator, so after its go-live a v136-scored chat counts as v137. From v135 the reason for a handoff made on the employer's yes comes from the turn that got the offer.

**CSAT No from 17 Dec (prod V342).** BlueMachines no longer hands the chat over on a CSAT "No": it sends "Sorry about that. Would you like me to connect you with our support team?" and the bot handles the reply. The tool reads that line as a platform support offer: the No alone is not a handoff request, a bot call on the employer's yes gets the reason "Said No to 'Was your query resolved?'", and it counts in CSAT No passed to human when an agent joined. The older "Let me connect you" line is still read for earlier chats. The full export's `handoff_reason_codes` column lists the reason the bot passed to agent_handoff (refund, payment_issue, review_delay, verification_issue, bot_could_not_answer, customer_request).

## Headline numbers

| Number | Definition |
|---|---|
| Chats where employer responded | The employer typed at least one message or clicked a CSAT button (bot CSAT or human connect CSAT, Yes or No), shown as "of N Total Chats". Platform lines (timers, idle timeout) do not count. Total Chats also includes chats the employer opened and never responded in |
| No. of Handshake done working hrs | A human agent joined |
| Handshake failed working hrs Count | A person was needed or requested, no human agent joined, and it is not Handshake / Handshake needed Count OOO. Base: of N needed or requested. Inside Total Bot Resolved |
| Handshake funnel | Handshake needed or requested → Handshake requested → No. of Handshake done working hrs. Not done is Handshake / Handshake needed Count OOO plus Handshake failed working hrs Count split by reason, and those parts sum to needed or requested minus done |
| Bot quality | By topic (chats, avg bot score, Handshake needed or requested %, No. of Handshake done working hrs %, Unresolved by bot %, Bot CSAT Yes %, most common failure), failure types with a Review link, and prompt versions when the range has two or more |
| Handshake / Handshake needed Count OOO | Chats where the platform said support was closed and no agent joined, how many got the correct out-of-hours message, and each issue type. Support closed is from the platform reply, not the clock |
| Bot CSAT Yes % (after ok / thanks) | The Overview headline: CSAT Yes ÷ (Yes + No) for the question asked after the employer says "ok", "thanks" or needs nothing else. The inactivity-timer question mostly reaches employers who never asked anything and the End Chat question mostly reaches employers who are leaving, so they are left out; the tile shows the all-triggers share beside it, and the prompt-version table shows both. A share needs 20 answers; below that the tile shows counts |
| Bot CSAT Yes %, all triggers | CSAT Yes ÷ (CSAT Yes + CSAT No) on chats where the employer responded. A share needs 20 answers; below that the tile shows counts. The bot's own resolve question never counts |
| Human connect CSAT | CSAT Yes · CSAT No after the agent feedback question, counted in chats. The question is sent only when the agent resolves the chat. When it was not sent the reasons are customer ended, agent didn't resolve, no agent, still open, and timed out |
| Needs a check | Chats with a ⚠ audit alert |
| Median chat length | BlueMachines duration; includes waiting for an agent and idle time |
| Avg bot score | 100 × sum of turn scores ÷ (5 × turns), averaged over evaluated chats |

Disposition labels — **needed:** Employer asked for a person; Needed by a rule; Not needed. **Requested:** Bot requested; Platform requested (CSAT No); Agent session only; Bot said 'connecting' but didn't request; Needed, not requested; Not requested. **Why it didn't happen:** Support closed (out of hours); No agent picked up (support hours); Freshchat failed; Chat closed before an agent joined; Handoff notice not accepted; Still waiting at export; Needed, but the bot didn't request it; Bot said 'connecting' but didn't request it; Other. **Out-of-hours handling:** Correct out-of-hours message; Sent the raw platform text; Out-of-hours message in the wrong language; No message after support was closed; Said an agent will join; Out-of-hours message without a handoff call; Offered support out of hours; Other reply after support was closed.

## Daily report

Reports uses the chat start date in IST. Test chats follow the Hide test chats filter. **Total Chats** is every chat in the range, including chats the employer opened and never responded in. **Chats where employer responded** is the rest of the report.

**OOO chat count** and **Working hours chat count** use the clock, 9:00–19:00 IST, by chat start, and only count chats where the employer responded. The clock is not the platform's "support closed" reply.

| Column | What it counts |
|---|---|
| Total Chats | Every chat in the range, including chats where the employer never responded |
| Chats where employer responded | The employer typed at least one message or clicked a CSAT button. Equals Total Bot Resolved + No. of Handshake done working hrs, and OOO chat count + Working hours chat count |
| Total Bot Resolved | No human agent joined. Includes Handshake / Handshake needed Count OOO and Handshake failed working hrs Count |
| Total Bot Resolved OOO / Working hrs | That split of Total Bot Resolved, by the chat-start clock |
| Total Handshake / Handshake needed Count | Handshake / Handshake needed Count OOO + No. of Handshake done working hrs |
| Handshake / Handshake needed Count OOO | No human agent joined, and the platform said support was closed. Also inside Total Bot Resolved |
| No. of Handshake done working hrs | A human agent joined |
| Total CSAT triggered for bot conversation | Platform CSAT was sent, on every chat where the employer responded |
| CSAT Yes (Bot CSAT) | Clicked Yes, typed yes, or a typed affirmation |
| CSAT No (Bot CSAT) | Clicked or typed No. CSAT No passed to human Count is part of this |
| CSAT No passed to human Count | The employer said No, the platform passed the chat to a human, and an agent joined |
| CSAT NA (Bot CSAT) | Sent, then no answer or some other reply |
| Human connect CSAT triggered | Chats where the agent feedback question was sent. It is sent only when the agent resolves the chat. Dated by the chat date |
| CSAT Yes / CSAT No / CSAT NA (Human connect CSAT) | Clicked or typed Yes (including an affirmation), No, or no answer / another reply |

The same identities hold for each day and for Total, and Total is the sum of the days. A cell’s count is the number of chats that open from it. On chats where an agent joined, Human connect CSAT triggered plus the not-sent reasons equals No. of Handshake done working hrs. The not-sent reasons are Customer ended, Agent didn't resolve, No agent, Still open, and Timed out.

The Report layout in Review is that cell (or the current list, if you switch layout yourself). Columns, the sheet headers: conversation_id, date_ist, time_ist, conversation_seconds, employer_name, employer_number, apna_employer_id, company_name, entry_page, handoff, Transcript, Chat type (Working hours or Non Working hours), BOT CSAT Sent (Sent or Not Sent), BOT CSAT response (Yes, No, or NA; — if not sent), Human CSAT Triggered, Human CSAT Response, and Human CSAT not sent reason (— when the question was sent). The conversation id opens the chat. Transcript shows the first line, then Show for the rest. A typed CSAT answer shows the typed text on hover. **Export these rows (CSV)** uses the same headers with the full transcript.

handoff on that row, first match: **Agent joined**; **Handshake needed - OOO**; **Edge case (Handshake failure: …)** when a person was needed or requested, no human agent joined, and the reason is not the out-of-hours handshake; **Edge case (API failure)** when a lookup failed (a system issue other than the handoff itself, or an evaluator lookup or session error — an AI model fallback alone is not a failure); **Edge case (Unresolved by bot)** when the evaluator outcome is unresolved; otherwise **BOT resolved**.

## CSAT

Bot CSAT is the platform "Was your query resolved?" question (Total CSAT triggered for bot conversation). Human connect CSAT is the `feedback_prompt`, sent only after a support agent resolves the chat. Each counts an answer whether the employer clicked Yes/No or typed it, and is shown as **one value** everywhere (filters, chat page, Agents list, Review, export).

- **Button wins.** If a Yes/No click is in the same question window, that is the answer even if they also typed.
- **Typed "ok" = Yes.** Whole-message yes also includes ok, okay, okk, k, done, solved, ho gaya, hogaya, thanks, thank you, thankyou, yes it is, yes done, plus the existing yes/y/haan/👍 list. No adds not solved, not done, still not, abhi bhi nahi, nahi hua hai, plus the existing no/nahi/not resolved list. Short messages (≤ 6 words) that start with a yes/no term, or that contain "not resolved", "not done", "still not", "nahi hua" or "nhi hua", also count. No is checked before yes, so "ok but not resolved" is No. Anything else is not an answer (the employer asked something else).
- **Seven display values:** Yes · Yes (typed) · No · No (typed) · Asked, no answer · Asked, employer asked something else · Not asked. Filters for Yes/No match both button and typed.

## Audit export

Review → **Export for audit** downloads the filtered chats as `apna-expert-audit-<queue>-<date>-audit.csv`. **Full data export** is the same chats with every column the tool already had, plus the disposition as plain labels (no `disp_` prefix) and the same readable transcript.

`conversation_seconds` is the BlueMachines duration, including time waiting for an agent and idle time (`—` when missing). Every other missing field is `—`. The five auditor columns come from saved reviews, or stay empty when the chat has not been reviewed:

| Column | Values |
|---|---|
| audit_result | Pass · Minor issue · Major issue · Critical |
| issue_owner | Bot prompt · Handoff & routing · Agent · Platform or system · Policy or process |
| auditor_notes | Free text |
| audited_by | Free text |
| audit_date | Free text |

`handoff` is Yes when an agent joined, No when a human was needed or requested and none joined, otherwise Not needed.

`agent_csat_reason` is from the last agent session where the feedback question was sent: Clicked Yes/No (and after N min from the question to the click), Typed "…", Employer wrote something else, Asked, no answer, or Not asked (with the session outcome in plain words). `—` when the chat had no agent session. If the agent asked the employer to click Yes, the cell ends with ` · agent asked for a Yes`.

Check a BlueMachines or Mongo export with `node test/export-check.mjs <file.csv|file.json>`.

## What changed on this branch

This `tool/handoff-disposition` branch is the handoff and CSAT work before it lands on `main`.

- **Disposition.** Each chat now has needed / requested / happened, why a human was asked (topic + trigger), why it didn't happen, and out-of-hours handling. Support closed comes only from the platform reply, never the clock. Screens, filters, the Overview funnel and Dashboard use these fields. Outcome never shows the raw evaluator values `handed_off` / `handoff_closed_hours`.
- **Typed CSAT.** Bot and agent CSAT count a button click or a typed yes/no (typed "ok" is Yes). Shown as Yes, Yes (typed), No, No (typed), Asked, no answer, Asked, employer asked something else, or Not asked.
- **Two exports** of the currently filtered chats: **Export for audit** (the auditor sheet) and **Full data export** (every column plus the disposition as plain labels). Both start with a UTF-8 BOM, guard formula injection, use the readable transcript, and never emit raw codes. Temporary `disp_*` columns are gone.
- **UI-1.** One METRICS registry. Sheet names are the labels on every screen, CSV and Help. Failure tags, intents, evaluator checks, reply types and tool results are plain words. Shared sticky filter bar (All · Today · Yesterday · 7 days · 30 days). Tiles: label, value, one base line, optional previous-period change, ⓘ help.
- **UI-2.** Conversations is now Review: saved views, compact rows, review status in this browser, import/export of reviews, chat-page shortcuts (J/K, 1–4). The Transcript generator tab is gone; `#/transcripts` redirects to Review.
- **UI-3.** Overview: six tiles, CSS funnel bars, CSAT panel, bot quality tables, compact out-of-hours and queues. Dashboard is Reports (same CSV). How it works is Help (daily routine, METRICS glossary).

Column definitions (audit export; labels only, `—` if not applicable; only the five auditor columns may be empty):

| Column | Meaning |
|---|---|
| conversation_seconds | BlueMachines duration, including waiting for an agent and idle time |
| outcome | Agent joined / Resolved by bot / Partly resolved by bot / No query / Not resolved / Not resolved: handoff didn't happen / Not evaluated |
| handoff | Yes (agent joined) · No (needed or requested, none joined) · Not needed |
| explicitly_resolved | CSAT / DSAT / Not captured (platform "Was your query resolved?"; older bot resolve question only if that was never asked) |
| bot_csat / agent_csat_response | The seven CSAT display values; agent columns are `—` with no agent session |
| bot_csat_reason / agent_csat_reason | How CSAT was asked and answered, in plain words |
| handoff_results | Each request in order: Agent joined or why it didn't happen, joined with `; ` |
| handoff_reason | Topic (Trigger), consecutive repeats collapsed (`×2`); Needed, not requested; or `—` |
| not_happened_reason / ooo_handling | Why the handshake was not done / how out-of-hours was handled |
| transcript | Readable Employer/Bot lines, platform events in brackets, then `--- Human support ---` |
| audit_result | Pass · Minor issue · Major issue · Critical |
| issue_owner | Bot prompt · Handoff & routing · Agent · Platform or system · Policy or process |

## Where things are (for editing in Cursor)

| File | What it does |
|---|---|
| `index.html` | Page shell and top bar |
| `styles.css` | All styling; light and dark mode follow the system setting |
| `js/config.js` | Thresholds, keyword lists, bot line patterns, queue names and rule text |
| `js/csat.js` | Typed CSAT classifier and the seven display strings |
| `js/version.js` | Build stamp shown in the page footer |
| `js/versions.js` | Prompt version helpers: `onOrAfter` and `promptVersionOf` (the prompt the bot ran on) |
| `js/data.js` | Reads exports and turns both record shapes into one conversation object |
| `js/handoffs.js` | Handoff requests, disposition and outcome labels |
| `js/audit.js` | The 9 queue rules and the reasons shown for each chat |
| `js/metrics.js` | Metric registry (sheet names), headline helpers, daily volume, top intents and failure tags |
| `js/report.js` | Daily report counts, the chat behind each cell, and the Report-layout row |
| `js/exports.js` | Audit and full CSV rows, plus the readable transcript (no DOM) |
| `js/main.js` | Screens (upload, overview, dashboard, conversations, transcript generator, chat detail, how it works), routing, downloads, escalations |
| `js/chart.js` | Daily stacked bar chart (SVG) |
| `js/ui.js` | HTML escaping, CSV helpers, download, toast |
| `test/check.mjs` | Command-line check of the rules against an export |
| `test/export-check.mjs` | Identity check of the audit and full exports against an export |
| `test/validate-dashboard.mjs` | Identity check of dashboard KPIs against an export |
| `test/rules.mjs` | Synthetic BlueMachines regression tests for handoff, flow rules and exports |

## Known limits

- **Escalations are saved per browser** (localStorage). To share them, use *Help → Download escalations CSV*, and import that CSV on another machine.
- **Test chats** are hidden when their conversation id matches `TEST_CONVERSATION_PATTERNS`, their Apna employer id is in `TEST_USER_IDS`, or their phone number matches one associated with those test users in the loaded data.
- **When the analytics tables are ready**, replace the file upload with a fetch from the analytics API: `loadText()` in `js/main.js` already takes the raw text of an export, so an API that returns the same documents plugs in there.
