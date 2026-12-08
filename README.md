# Apna Expert Audit

A small web app for the support team to audit Apna Expert (support bot) chats from a MongoDB export of the `supportPostChat` collection, until the analytics tables are ready.

- Drop a MongoDB export (JSON/NDJSON) or a transcripts CSV downloaded from BlueMachines and it shows 9 audit queues, headline numbers, and every chat with its transcript and the evaluator's turn-by-turn notes.
- The **Dashboard** tab is the reporting view: total handled, agent handoff, bot-resolved, OOO chats, bot-resolved chats where a human was asked for but no agent joined, and bot CSAT sent/Yes/No split by inactivity timer vs after the query was addressed. CSAT tiles include chats where a CSAT No then brought an agent. By-day table and CSV.
- The **Transcript generator** tab lists every loaded chat with user/conversation filters, handoff and CSAT filters, sorting, a formatted transcript view, and individual or bulk plain-text downloads.
- The **Agent CSAT** tab splits every BlueMachines human-support transcript into agent chats (one per handoff request) and shows, per agent and per day: chats credited and involved, outcomes, how often the feedback (CSAT) question was sent, Yes/No answers from the button or a typed reply (a Yes share only with at least 20 answers), coverage and not-asked reasons, chats where the agent asked for a Yes, quiet time before the question, employers who came back, and first-reply, handle and wait times. Typed replies that are not yes/no sit in their own column (Typed something else). Every agent chat is listed with the employer, agents, IST times and the answer text, with CSV downloads for the agent summary and the chat list. Click an agent's name to open their page with their numbers and every chat they were part of; each chat can show its agent messages in place.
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
| Human Agent Requests | Employer asked for a human, agent, call or support team. **⚠** when the next reply did not hand off, or only *said* it would connect with no handoff call. A call about plans answered with the Sales lead line is correct (it goes to Sales, not support) | Escalation recognised immediately |
| Unresolved Queries (Resolve = No) | From prompt v124, the employer answered No to the platform's "Was your query resolved?". Older chats: no to "Did this resolve your query?", CSAT no, or evaluator outcome `unresolved`. Checked: was it passed to support? | Handoff integrity |
| Early Drop-off | Employer left after ≥ 3 bot replies (welcome not counted) and ≤ 5 messages of their own, last message from the bot, no resolution, no handoff | Answers too long, irrelevant or unhelpful |
| High-Volume Abandonment | Employer sent > 5 messages, no resolution, no handoff | Complex queries the bot could not solve |
| Support Team Escalations | Marked in the app (detail page) or imported from a CSV with a `conversation_id` column (optional `note`, `by`) | Issues reported by the support team |
| Chat Flow & Handoff Checks | Missing replies, handoff calls with no reply, requested handoffs with no agent during support hours, fake connect lines, premature closing, and language: a message with Devanagari or a clear Hindi word should get Hinglish and any other full message English (short words such as "ji" or "h" do not count), a short reply ("ok", "ye", "?", an attachment) keeps the chat's language, "speak in Hindi" or "English please" holds for the rest of the chat, and one reply never mixes both; Sales leads: "which plan should I take" makes the lead in the same turn, and a yes to the Sales Team question makes one unless it was made earlier | Broken flow and operational handoff failures |

"Resolution" means the employer answered the resolve question with yes (older chats), answered Yes to the platform CSAT, the closing line was sent, or agent/eval CSAT was yes.

Handoff **requests** are built from `agent_handoff` tool calls, a platform CSAT No with no tool call, and leftover agent sessions. Each request has one reason (first match in the list below) and a result: agent joined, support closed, Freshchat failed, no agent, employer left, not sent, waiting, or other. Handoff status on filters is still **Agent joined** if any request joined; **Support closed** if every request was closed; **Requested** when there were requests; **Said only** when the bot promised a connection without a real call; otherwise **None**.

All thresholds, keyword lists and fixed bot lines are in **`js/config.js`**.

## Headline numbers

| Number | Definition |
|---|---|
| Engaged chats | Chats where the employer typed at least one message. Platform lines (timers, CSAT clicks, idle timeout) do not count |
| Deflection | Engaged chats where no agent joined. Sub-line: share with no handoff requested, and share with an agent |
| Handoffs | Requests in chats (bot tool call, CSAT No, or an unmatched agent session), how many happened (an agent joined), share in support hours, support closed, failed or dropped |
| Bot CSAT | Yes share of platform "Was your query resolved?" answers (button or typed), only when the view has at least 20 answers. Asked with no employer message is counted separately. Answer rate by trigger (after "ok" or timer), not sent because an earlier CSAT was unanswered, and answers after support was closed. The bot's own resolve question never counts |
| Agent CSAT | Yes share of Yes/No answers after the feedback question (button or typed), only when the view has at least 20 answers. Coverage, not-asked reasons, Yes split by whether the agent asked for a Yes, and median quiet time before the question |
| Avg conversation time | Average BlueMachines interaction duration where `durationSeconds` is available |
| Avg bot score | 100 × sum of turn scores ÷ (5 × turns), averaged over evaluated chats |

Handoff reasons, first match: CSAT No; anger or threat; refund or payment; asked for a person or a call; job stuck in review or not live (bot delay line); bot had no answer; answer did not help (skipped when the message has a job-review or candidate word); account change or hold; verification or documents; job stuck in review or not live (employer text); candidates or applications (or a pushback after the job tips); file or screenshot; something not working; plans or credits. If nothing matched and the last bot line was a which-job question or a connect, the employer message before it is classified with the same rules (shown as follow-up); if that is still not clear, the previous request's reason is used. Then the topic of the last bot reply or last apna_chat_query lookup (also follow-up); not clear.

## CSAT

Bot CSAT is the platform "Was your query resolved?" question. Agent CSAT is the `feedback_prompt` after a support agent resolves the chat. Each counts an answer whether the employer clicked Yes/No or typed it, and is shown as **one value** everywhere (filters, chat detail, Agent CSAT list, transcript generator, export).

- **Button wins.** If a Yes/No click is in the same question window, that is the answer even if they also typed.
- **Typed "ok" = Yes.** Whole-message yes also includes ok, okay, okk, k, done, solved, ho gaya, hogaya, thanks, thank you, thankyou, yes it is, yes done, plus the existing yes/y/haan/👍 list. No adds not solved, not done, still not, abhi bhi nahi, nahi hua hai, plus the existing no/nahi/not resolved list. Short messages (≤ 6 words) that start with a yes/no term, or that contain "not resolved", "not done", "still not", "nahi hua" or "nhi hua", also count. No is checked before yes, so "ok but not resolved" is No. Anything else is not an answer (the employer asked something else).
- **Seven display values:** Yes · Yes (typed) · No · No (typed) · Asked, no answer · Asked, employer asked something else · Not asked. Filters for Yes/No match both button and typed.

## Where things are (for editing in Cursor)

| File | What it does |
|---|---|
| `index.html` | Page shell and top bar |
| `styles.css` | All styling; light and dark mode follow the system setting |
| `js/config.js` | Thresholds, keyword lists, bot line patterns, queue names and rule text |
| `js/csat.js` | Typed CSAT classifier and the seven display strings |
| `js/versions.js` | Prompt version helper (`onOrAfter`) |
| `js/data.js` | Reads exports and turns both record shapes into one conversation object |
| `js/handoffs.js` | Handoff requests, results and reasons |
| `js/audit.js` | The 9 queue rules and the reasons shown for each chat |
| `js/metrics.js` | Headline numbers, dashboard KPIs, daily volume, top intents and failure tags |
| `js/main.js` | Screens (upload, overview, dashboard, conversations, transcript generator, chat detail, how it works), routing, exports, escalations |
| `js/chart.js` | Daily stacked bar chart (SVG) |
| `js/ui.js` | HTML escaping, CSV helpers, download, toast |
| `test/check.mjs` | Command-line check of the rules against an export |
| `test/validate-dashboard.mjs` | Identity check of dashboard KPIs against an export |
| `test/rules.mjs` | Synthetic BlueMachines regression tests for handoff and flow rules |

## Known limits

- **Escalations are saved per browser** (localStorage). To share them, use *How it works → Download escalations CSV*, and import that CSV on another machine.
- **Test chats** are hidden when their conversation id matches `TEST_CONVERSATION_PATTERNS`, their Apna employer id is in `TEST_USER_IDS`, or their phone number matches one associated with those test users in the loaded data.
- **When the analytics tables are ready**, replace the file upload with a fetch from the analytics API: `loadText()` in `js/main.js` already takes the raw text of an export, so an API that returns the same documents plugs in there.
