// One-off: node test/validate-dashboard.mjs path/to/export.csv
import { readFileSync } from 'node:fs';
import { parseBlueMachinesExport, parseExport, mergeConversations } from '../js/data.js';
import { runAudit } from '../js/audit.js';
import { agentJoinedChat } from '../js/metrics.js';
import { dashboardKpis, reportIdentityErrors, REPORT_COUNT_KEYS } from '../js/report.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node test/validate-dashboard.mjs path/to/export.csv');
  process.exit(1);
}

const text = readFileSync(file, 'utf8');
const docs = /\.csv$/i.test(file) ? parseBlueMachinesExport(text) : parseExport(text);
const { conversations, skipped } = mergeConversations([], docs);
runAudit(conversations, {});
const live = conversations.filter((c) => !c.isTest);
const d = dashboardKpis(live);

const engaged = live.filter((c) => c.engaged);
const joined = engaged.filter(agentJoinedChat);
const bot = engaged.filter((c) => !agentJoinedChat(c));
const sent = engaged.filter((c) => c.botCsatState && c.botCsatState !== 'not_asked');
const yes = engaged.filter((c) => c.botCsatState === 'yes');
const no = engaged.filter((c) => c.botCsatState === 'no');

const fail = [...reportIdentityErrors(d).map((msg) => `total ${msg}`)];
for (const day of d.days) {
  for (const msg of reportIdentityErrors(day)) fail.push(`${day.date} ${msg}`);
}
const check = (name, got, want) => {
  if (got !== want) fail.push(`${name}: got ${got}, expected ${want}`);
};

check('typed vs employer typed', d.typed_chats, engaged.length);
check('handshake done vs joined', d.handshake_done, joined.length);
check('bot resolved vs not joined', d.bot_resolved, bot.length);
check('ooo vs outside hours', d.ooo_chats, engaged.filter((c) => c.inSupportHours === false).length);
check('working hours', d.wh_chats, engaged.filter((c) => c.inSupportHours === true).length);
check('bot csat triggered', d.bot_csat_triggered, sent.length);
check('bot csat yes', d.bot_csat_yes, yes.length);
check('bot csat no', d.bot_csat_no, no.length);
for (const key of REPORT_COUNT_KEYS) {
  const sum = d.days.reduce((n, row) => n + (row[key] || 0), 0);
  check(`days ${key}`, sum, d[key] || 0);
}

const clip = (c) => `${c.id} ${c.dateIST} ${c.timeIST} trigger=${c.botCsatTrigger} state=${c.botCsatState} hours=${c.inSupportHours} joined=${agentJoinedChat(c)}`;

console.log(JSON.stringify({
  file,
  records: docs.length,
  conversations: conversations.length,
  tests: conversations.length - live.length,
  skipped,
  totalChats: d.total_chats,
  typedChats: d.typed_chats,
  botResolved: d.bot_resolved,
  handshakeDone: d.handshake_done,
  handshakeNeededOrRequested: d.handshake_needed_or_requested,
  days: d.days.length,
}, null, 2));

console.log('\n--- samples: platform CSAT with no yes or no ---');
sent.filter((c) => c.botCsatState !== 'yes' && c.botCsatState !== 'no').slice(0, 5).forEach((c) => console.log(clip(c)));

if (fail.length) {
  console.error('\nFAILED\n' + fail.join('\n'));
  process.exit(1);
}
console.log('\nAll identity checks passed.');
