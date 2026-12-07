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

  const typedBotAnswers = engaged.filter((c) => !c.botCsatNoMessage && (c.botCsat === 'yes' || c.botCsat === 'no'));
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
    botCsatAnswered: typedBotAnswers.length,
    botCsatYes: typedBotAnswers.filter((c) => c.botCsat === 'yes').length,
    botCsatNo: typedBotAnswers.filter((c) => c.botCsat === 'no').length,
    botCsatYesPct: typedBotAnswers.length >= THRESHOLDS.minCsatAnswers
      ? pct(typedBotAnswers.filter((c) => c.botCsat === 'yes').length, typedBotAnswers.length) : null,
    botCsatYesShareLabel: csatShareLabel(
      typedBotAnswers.filter((c) => c.botCsat === 'yes').length,
      typedBotAnswers.filter((c) => c.botCsat === 'no').length,
    ),
    botCsatAfterAckAsked: afterAckAsked.length,
    botCsatAfterAckAnswered: answered(afterAckAsked).length,
    botCsatTimerAsked: timerAsked.length,
    botCsatTimerAnswered: answered(timerAsked).length,
    botCsatNotSentEarlier: convs.filter((c) => c.botCsatNotSentEarlier > 0).length,
    botCsatAfterClosed: typedBotAnswers.filter((c) => c.botCsatAfterClosed).length,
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

export function topTags(convs, limit = 8) {
  const m = new Map();
  for (const c of convs) for (const t of new Set(c.failureTags)) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}
