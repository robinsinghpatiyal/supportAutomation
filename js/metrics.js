// Headline numbers, daily volume, intents and failure tags for a set of conversations.

import { CATEGORIES, HANDOFF_REASONS, HANDOFF_RESULT_LABEL, THRESHOLDS } from './config.js';
import { explicitlyResolved } from './audit.js';
import { csatCounts, csatShareLabel } from './agents.js';

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (n, d) => (d ? (100 * n) / d : null);

function requestsOf(convs) {
  return convs.flatMap((c) => c.handoffRequests || []);
}

export function summarize(convs) {
  const engaged = convs.filter((c) => c.engaged);
  const evaluated = engaged.filter((c) => c.hasEval);
  const reqs = requestsOf(convs);
  const chatsWithRequest = new Set(convs.filter((c) => (c.handoffRequests || []).length).map((c) => c.id));
  const agentJoined = engaged.filter((c) => (c.handoffRequests || []).some((r) => r.result === 'agent_joined')
    || c.handoffStatus === 'agent_joined');
  const noRequest = engaged.filter((c) => !(c.handoffRequests || []).length);
  const happened = reqs.filter((r) => r.result === 'agent_joined');
  const supportClosed = reqs.filter((r) => r.result === 'support_closed');
  const failedOrDropped = reqs.filter((r) => ['freshchat_failed', 'no_agent', 'employer_left', 'not_sent'].includes(r.result));
  const inHours = convs.reduce((n, c) => n + ((c.handoffRequests || []).length && c.inSupportHours ? (c.handoffRequests || []).length : 0), 0);

  const botAnswersFromEngaged = engaged.filter((c) => !c.botCsatNoMessage && (c.botCsat === 'yes' || c.botCsat === 'no'));
  const botAskedTyped = engaged.filter((c) => !c.botCsatNoMessage && (c.botCsatAsked > 0 || c.botCsat !== null));
  const botAskedNoMsg = convs.filter((c) => c.botCsatNoMessage);
  const afterAckAsked = engaged.filter((c) => c.botCsatTrigger === 'after_ack' && !c.botCsatNoMessage);
  const timerAsked = engaged.filter((c) => c.botCsatTrigger === 'timer' && !c.botCsatNoMessage);
  const answered = (list) => list.filter((c) => c.botCsat === 'yes' || c.botCsat === 'no');
  const agentCsat = csatCounts(convs.flatMap((c) => c.agentSessions || []));

  const resultRows = Object.keys(HANDOFF_RESULT_LABEL).map((key) => {
    const n = reqs.filter((r) => r.result === key).length;
    return { key, label: HANDOFF_RESULT_LABEL[key], requests: n, share: pct(n, reqs.length) };
  }).filter((r) => r.requests);

  const reasonRows = HANDOFF_REASONS.map((reason) => {
    const list = reqs.filter((r) => r.reason === reason.key);
    return {
      key: reason.key,
      label: reason.label,
      requests: list.length,
      agentJoined: list.filter((r) => r.result === 'agent_joined').length,
      supportClosed: list.filter((r) => r.result === 'support_closed').length,
      anger: list.filter((r) => r.anger).length,
    };
  }).filter((r) => r.requests);

  const categoryCounts = {};
  const categoryAlerts = {};
  for (const cat of CATEGORIES) {
    const inCat = convs.filter((c) => c.audit[cat.key]);
    categoryCounts[cat.key] = inCat.length;
    categoryAlerts[cat.key] = inCat.filter((c) => c.audit[cat.key].alert).length;
  }

  return {
    chats: convs.length,
    engaged: engaged.length,
    evaluated: evaluated.length,
    deflectionPct: pct(engaged.length - agentJoined.length, engaged.length),
    noHandoffRequestedPct: pct(noRequest.length, engaged.length),
    agentJoinedPct: pct(agentJoined.length, engaged.length),
    agentJoinedChats: agentJoined.length,
    handoffRequests: reqs.length,
    handoffChats: chatsWithRequest.size,
    handoffHappened: happened.length,
    handoffHappenedPct: pct(happened.length, reqs.length),
    handoffInHoursPct: pct(inHours, reqs.length),
    handoffSupportClosed: supportClosed.length,
    handoffFailedOrDropped: failedOrDropped.length,
    botCsatAsked: botAskedTyped.length,
    botCsatAskedNoMessage: botAskedNoMsg.length,
    botCsatAnswered: botAnswersFromEngaged.length,
    botCsatTyped: botAnswersFromEngaged.filter((c) => c.botCsatSource === 'typed').length,
    botCsatYes: botAnswersFromEngaged.filter((c) => c.botCsat === 'yes').length,
    botCsatNo: botAnswersFromEngaged.filter((c) => c.botCsat === 'no').length,
    botCsatYesPct: botAnswersFromEngaged.length >= THRESHOLDS.minCsatAnswers
      ? pct(botAnswersFromEngaged.filter((c) => c.botCsat === 'yes').length, botAnswersFromEngaged.length) : null,
    botCsatYesShareLabel: csatShareLabel(
      botAnswersFromEngaged.filter((c) => c.botCsat === 'yes').length,
      botAnswersFromEngaged.filter((c) => c.botCsat === 'no').length,
    ),
    botCsatAfterAckAsked: afterAckAsked.length,
    botCsatAfterAckAnswered: answered(afterAckAsked).length,
    botCsatTimerAsked: timerAsked.length,
    botCsatTimerAnswered: answered(timerAsked).length,
    botCsatNotSentEarlier: convs.filter((c) => c.botCsatNotSentEarlier > 0).length,
    botCsatAfterClosed: botAnswersFromEngaged.filter((c) => c.botCsatAfterClosed).length,
    explicitResolvedPct: pct(engaged.filter(explicitlyResolved).length, engaged.length),
    avgConversationSeconds: avg(convs.map((c) => c.durationSeconds).filter((x) => x !== null)),
    avgBotScorePct: avg(evaluated.map((c) => c.botScorePct).filter((x) => x !== null)),
    avgHelpfulness: avg(evaluated.map((c) => c.helpfulness10).filter((x) => x !== null)),
    csatAskedChats: agentCsat.csatAskedSessions,
    agentCsat,
    agentCsatGiven: agentCsat.answered,
    flagged: convs.filter((c) => c.categories.length).length,
    handoffResultRows: resultRows,
    handoffReasonRows: reasonRows,
    categoryCounts,
    categoryAlerts,
  };
}

// Engaged chats per IST day, split into contained and handed off (oldest first)
export function daily(convs) {
  const days = new Map();
  for (const c of convs) {
    if (!c.engaged || !c.dateIST) continue;
    const d = days.get(c.dateIST) || { date: c.dateIST, contained: 0, handedOff: 0, total: 0 };
    if (c.handoff) d.handedOff++; else d.contained++;
    d.total++;
    days.set(c.dateIST, d);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function topIntents(convs, limit = 8) {
  const m = new Map();
  for (const c of convs) {
    if (!c.engaged || !c.primaryIntent) continue;
    const r = m.get(c.primaryIntent) || { name: c.primaryIntent, count: 0, scores: [], handoffs: 0 };
    r.count++;
    if (c.botScorePct !== null) r.scores.push(c.botScorePct);
    if (c.handoff) r.handoffs++;
    m.set(c.primaryIntent, r);
  }
  return [...m.values()]
    .map((r) => ({ name: r.name, count: r.count, avgScore: avg(r.scores), handoffPct: pct(r.handoffs, r.count) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function agentJoinedChat(c) {
  return (c.handoffRequests || []).some((r) => r.result === 'agent_joined')
    || c.handoffStatus === 'agent_joined';
}

function botCsatAsked(c) {
  return (c.botCsatAsked || 0) > 0 || c.botCsat === 'yes' || c.botCsat === 'no';
}

// CSAT tiles: bot-handled chats, plus chats where the only agent join was from a CSAT No.
export function csatBaseChat(c) {
  if (!c.engaged) return false;
  const joinedReqs = (c.handoffRequests || []).filter((r) => r.result === 'agent_joined');
  if (!joinedReqs.length) return !agentJoinedChat(c);
  return joinedReqs.every((r) => r.source === 'csat_no');
}

export const DASHBOARD_FIELDS = [
  { key: 'totalResolved', csv: 'total_resolved', group: 'volume', short: 'Total', label: 'Total Resolved',
    help: 'Total conversations handled by the AI agent (the employer typed).' },
  { key: 'agentHandoff', csv: 'agent_handoff', group: 'volume', short: 'Agent', label: 'Agent handoff',
    help: 'Conversations where a human agent joined.' },
  { key: 'botResolved', csv: 'bot_resolved_total', group: 'volume', short: 'Bot', label: 'BOT resolved Total',
    help: 'Conversations where a human agent did not join, so the bot handled the chat.' },
  { key: 'botResolvedHandoffNoAgent', csv: 'bot_resolved_handoff_asked_no_agent', group: 'volume',
    short: 'Bot no agent', label: 'BOT resolved · handoff asked, no agent',
    help: 'Counted in BOT resolved, but the employer asked for a human and no agent joined (support closed, Freshchat failed, no agent, employer left).' },
  { key: 'ooo', csv: 'ooo_chats', group: 'volume', short: 'OOO', label: 'OOO chats count',
    help: 'Conversations that started outside support hours (9:00 to 19:00 IST).' },
  { key: 'csatSent', csv: 'bot_resolved_csat_sent_total', group: 'sent', short: 'CSAT sent', label: 'BOT resolved · CSAT sent total',
    help: 'Bot-handled chats where the platform CSAT question was sent, including those where a CSAT No then brought an agent.' },
  { key: 'csatSentInactive', csv: 'bot_resolved_csat_sent_inactive', group: 'sent', short: 'Sent inactive', label: 'BOT resolved · CSAT sent · Inactive',
    help: 'CSAT sent after employer inactivity (the timer).' },
  { key: 'csatSentOnResolved', csv: 'bot_resolved_csat_sent_on_resolved', group: 'sent', short: 'Sent resolved', label: 'BOT resolved · CSAT sent · on resolved',
    help: 'CSAT sent after the query was addressed (request_csat after an acknowledgement).' },
  { key: 'csatYes', csv: 'bot_resolved_csat_yes_total', group: 'yes', short: 'Yes', label: 'BOT resolved · CSAT Yes Total',
    help: 'Bot-handled chats where the employer selected Yes. Includes answers typed instead of clicked.' },
  { key: 'csatYesInactive', csv: 'bot_resolved_csat_yes_inactive', group: 'yes', short: 'Yes inactive', label: 'BOT resolved · CSAT Yes · Inactive',
    help: 'Yes on an inactivity CSAT question. Includes answers typed instead of clicked.' },
  { key: 'csatYesOnResolved', csv: 'bot_resolved_csat_yes_on_resolved', group: 'yes', short: 'Yes resolved', label: 'BOT resolved · CSAT Yes · on resolved',
    help: 'Yes on a CSAT question sent after the bot addressed the query. Includes answers typed instead of clicked.' },
  { key: 'csatNo', csv: 'bot_resolved_csat_no_total', group: 'no', short: 'No', label: 'BOT resolved · CSAT No Total',
    help: 'Bot-handled chats where the employer selected No, including those where that No then brought an agent. Includes answers typed instead of clicked.' },
  { key: 'csatNoInactive', csv: 'bot_resolved_csat_no_inactive', group: 'no', short: 'No inactive', label: 'BOT resolved · CSAT No · Inactive',
    help: 'No on an inactivity CSAT question. Includes answers typed instead of clicked.' },
  { key: 'csatNoOnResolved', csv: 'bot_resolved_csat_no_on_resolved', group: 'no', short: 'No resolved', label: 'BOT resolved · CSAT No · on resolved',
    help: 'No on a CSAT question sent after the bot addressed the query. Includes answers typed instead of clicked.' },
];

export const DASHBOARD_GROUPS = [
  { id: 'volume', title: 'Volume' },
  { id: 'sent', title: 'BOT resolved · CSAT sent' },
  { id: 'yes', title: 'BOT resolved · CSAT Yes' },
  { id: 'no', title: 'BOT resolved · CSAT No' },
];

function kpisFrom(convs) {
  const engaged = convs.filter((c) => c.engaged);
  const joined = engaged.filter(agentJoinedChat);
  const botResolved = engaged.filter((c) => !agentJoinedChat(c));
  const csatBase = convs.filter(csatBaseChat);
  const sent = csatBase.filter(botCsatAsked);
  const yes = csatBase.filter((c) => c.botCsat === 'yes');
  const no = csatBase.filter((c) => c.botCsat === 'no');
  const trigger = (list, kind) => list.filter((c) => c.botCsatTrigger === kind);
  return {
    totalResolved: engaged.length,
    agentHandoff: joined.length,
    botResolved: botResolved.length,
    botResolvedHandoffNoAgent: botResolved.filter((c) => (c.handoffRequests || []).some((r) => r.result !== 'agent_joined')).length,
    ooo: engaged.filter((c) => c.inSupportHours === false).length,
    csatSent: sent.length,
    csatSentInactive: trigger(sent, 'timer').length,
    csatSentOnResolved: trigger(sent, 'after_ack').length,
    csatYes: yes.length,
    csatYesInactive: trigger(yes, 'timer').length,
    csatYesOnResolved: trigger(yes, 'after_ack').length,
    csatNo: no.length,
    csatNoInactive: trigger(no, 'timer').length,
    csatNoOnResolved: trigger(no, 'after_ack').length,
  };
}

// Volume, bot-resolved CSAT sent/Yes/No split by inactivity timer vs after the query was addressed.
export function dashboardKpis(convs) {
  const totals = kpisFrom(convs);
  const byDay = new Map();
  for (const c of convs) {
    if (!c.dateIST) continue;
    if (!byDay.has(c.dateIST)) byDay.set(c.dateIST, []);
    byDay.get(c.dateIST).push(c);
  }
  const days = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, list]) => ({ date, ...kpisFrom(list) }));
  return { ...totals, days };
}

export function topTags(convs, limit = 8) {
  const m = new Map();
  for (const c of convs) for (const t of new Set(c.failureTags)) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}
