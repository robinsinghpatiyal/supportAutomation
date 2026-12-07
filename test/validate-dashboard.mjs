// One-off: node test/validate-dashboard.mjs path/to/export.csv
import { readFileSync } from 'node:fs';
import { parseBlueMachinesExport, parseExport, mergeConversations } from '../js/data.js';
import { runAudit } from '../js/audit.js';
import { dashboardKpis, agentJoinedChat, csatBaseChat } from '../js/metrics.js';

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
const csatBase = live.filter(csatBaseChat);
const asked = (c) => (c.botCsatAsked || 0) > 0 || c.botCsat === 'yes' || c.botCsat === 'no';
const sent = csatBase.filter(asked);
const yes = csatBase.filter((c) => c.botCsat === 'yes');
const no = csatBase.filter((c) => c.botCsat === 'no');
const handoffNoAgent = bot.filter((c) => (c.handoffRequests || []).some((r) => r.result !== 'agent_joined'));

const fail = [];
const check = (name, got, want) => {
  if (got !== want) fail.push(`${name}: got ${got}, expected ${want}`);
};

check('totalResolved vs engaged', d.totalResolved, engaged.length);
check('agentHandoff vs joined', d.agentHandoff, joined.length);
check('botResolved vs not joined', d.botResolved, bot.length);
check('handoff + bot = total', d.agentHandoff + d.botResolved, d.totalResolved);
check('ooo vs outside hours', d.ooo, engaged.filter((c) => c.inSupportHours === false).length);
check('ooo + in hours = total', d.ooo + engaged.filter((c) => c.inSupportHours !== false).length, d.totalResolved);
check('botResolvedHandoffNoAgent', d.botResolvedHandoffNoAgent, handoffNoAgent.length);
check('csatSent', d.csatSent, sent.length);
check('csatYes', d.csatYes, yes.length);
check('csatNo', d.csatNo, no.length);
check('yes+no <= sent', d.csatYes + d.csatNo <= d.csatSent, true);
check('yes inactive+onResolved <= yes', d.csatYesInactive + d.csatYesOnResolved <= d.csatYes, true);
check('no inactive+onResolved <= no', d.csatNoInactive + d.csatNoOnResolved <= d.csatNo, true);
check('sent inactive+onResolved <= sent', d.csatSentInactive + d.csatSentOnResolved <= d.csatSent, true);

const daysSum = d.days.reduce((m, row) => {
  for (const k of Object.keys(row)) if (k !== 'date') m[k] = (m[k] || 0) + row[k];
  return m;
}, {});
const noDate = live.filter((c) => !c.dateIST && c.engaged).length;
check('days totalResolved (+ no date)', (daysSum.totalResolved || 0) + noDate, d.totalResolved);
check('days agentHandoff', daysSum.agentHandoff || 0, d.agentHandoff);
check('days botResolved', daysSum.botResolved || 0, d.botResolved);
check('days csatSent', daysSum.csatSent || 0, d.csatSent);
check('days botResolvedHandoffNoAgent', daysSum.botResolvedHandoffNoAgent || 0, d.botResolvedHandoffNoAgent);

const sentNoTrigger = sent.filter((c) => c.botCsatTrigger !== 'timer' && c.botCsatTrigger !== 'after_ack');
const yesNoTrigger = yes.filter((c) => c.botCsatTrigger !== 'timer' && c.botCsatTrigger !== 'after_ack');
const noNoTrigger = no.filter((c) => c.botCsatTrigger !== 'timer' && c.botCsatTrigger !== 'after_ack');
const csatAfterBotJoin = joined.filter((c) => !csatBaseChat(c) && (c.botCsat === 'yes' || c.botCsat === 'no'));
const noMsg = live.filter((c) => c.botCsatNoMessage);
const csatNoMsg = noMsg.filter((c) => c.botCsat === 'yes' || c.botCsat === 'no');
const yesWithoutAskedEvent = yes.filter((c) => !(c.botCsatAsked > 0));
const ownResolveThenCsat = csatBase.filter((c) => (c.resolveAnswers || []).length && asked(c));

const clip = (c) => `${c.id} ${c.dateIST} ${c.timeIST} trigger=${c.botCsatTrigger} csat=${c.botCsat} asked=${c.botCsatAsked} hours=${c.inSupportHours} joined=${agentJoinedChat(c)} base=${csatBaseChat(c)} reqs=${(c.handoffRequests || []).map((r) => `${r.source}:${r.result}`).join(',')}`;

console.log(JSON.stringify({
  file,
  records: docs.length,
  conversations: conversations.length,
  tests: conversations.length - live.length,
  skipped,
  kpis: Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'days')),
  identities: {
    handoffPlusBot: d.agentHandoff + d.botResolved,
    sentSplit: d.csatSentInactive + d.csatSentOnResolved,
    sentRemainderNoTrigger: sentNoTrigger.length,
    yesSplit: d.csatYesInactive + d.csatYesOnResolved,
    yesRemainderNoTrigger: yesNoTrigger.length,
    noSplit: d.csatNoInactive + d.csatNoOnResolved,
    noRemainderNoTrigger: noNoTrigger.length,
    unansweredSent: d.csatSent - d.csatYes - d.csatNo,
    csatBase: csatBase.length,
  },
  exclusions: {
    csatAnswerAfterBotHandoffJoin: csatAfterBotJoin.length,
    askedNoEmployerMessage: noMsg.length,
    answeredNoEmployerMessage: csatNoMsg.length,
    botResolvedButHandoffRequested: handoffNoAgent.length,
    botResolvedClosedHours: bot.filter((c) => (c.handoffRequests || []).some((r) => r.result === 'support_closed')).length,
    yesWithoutCsatAskedEvent: yesWithoutAskedEvent.length,
    botHandledWithOwnResolveQuestionAndCsat: ownResolveThenCsat.length,
  },
  days: d.days.length,
}, null, 2));

console.log('\n--- samples: CSAT sent, no trigger ---');
sentNoTrigger.slice(0, 8).forEach((c) => console.log(clip(c)));
console.log('\n--- samples: CSAT after a bot handoff join (excluded) ---');
csatAfterBotJoin.slice(0, 5).forEach((c) => console.log(clip(c)));
console.log('\n--- samples: bot resolved, handoff asked, no agent ---');
handoffNoAgent.slice(0, 5).forEach((c) => console.log(clip(c)));
console.log('\n--- samples: unanswered CSAT sent ---');
sent.filter((c) => c.botCsat !== 'yes' && c.botCsat !== 'no').slice(0, 5).forEach((c) => console.log(clip(c)));

if (fail.length) {
  console.error('\nFAILED\n' + fail.join('\n'));
  process.exit(1);
}
console.log('\nAll identity checks passed.');
