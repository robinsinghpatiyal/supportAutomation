// Headline numbers, daily volume, intents and failure tags for a set of conversations.

import { CATEGORIES, HANDOFF_TOPIC_LABEL, NOT_HAPPENED_LABEL, OOO_HANDLING_LABEL, TRIGGER_LABEL, THRESHOLDS } from './config.js';
import { explicitlyResolved } from './audit.js';
import { csatCounts, csatShareLabel } from './agents.js';
import { outcomeLabel } from './handoffs.js';

const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const pct = (n, d) => (d ? (100 * n) / d : null);

const CSAT_BASE_HELP = 'Chats with no agent, plus chats where a CSAT No brought the agent.';

function metric(key, label, short, help, base) {
  return { key, label, short, help, base };
}

// One definition per number on Overview, Dashboard and Agent CSAT.
export const METRICS = Object.fromEntries([
  metric('engaged', 'Engaged chats', 'Engaged',
    'Chats where the employer sent at least one typed message. Platform lines (timers, CSAT clicks, idle timeout) do not count.',
    'of chats in this range'),
  metric('noAgentJoined', 'No agent joined', 'No agent',
    'Engaged chats where a human agent did not join.',
    'of engaged chats'),
  metric('botCsat', 'Bot CSAT', 'Bot CSAT',
    'Yes share of platform "Was your query resolved?" answers (button or typed) on chats where the employer typed. A share needs 20 answers; below that the tile shows counts. Asked with no employer message is not scored. The bot\'s own resolve question never counts.',
    'answered of asked'),
  metric('overviewAgentCsat', 'Agent CSAT', 'Agent CSAT',
    'Yes and No answers after the agent feedback question (button or typed). Dated by the handoff request. A share needs 20 answers.',
    'answered of asked'),
  metric('medianChatLength', 'Median chat length', 'Median',
    'BlueMachines duration; includes waiting for an agent and idle time',
    ''),
  metric('avgBotScore', 'Avg bot score', 'Bot score',
    '100 × sum of the evaluator\'s turn scores ÷ (5 × number of turns), averaged over evaluated chats.',
    'evaluated chats'),
  metric('inAuditQueue', 'In an audit queue', 'Queued',
    'Chats in at least one audit queue.',
    'of engaged chats'),
  metric('handoffDidntHappen', "Handoff didn't happen", "Didn't happen",
    'Chats where a human was needed or requested and no agent joined.',
    'of N needed'),
  metric('needsCheck', 'Needs a check', 'Needs a check',
    'Chats with an alert that needs a human check (handoff, review, Sales lead or file).',
    'chats'),
  metric('totalResolved', 'Chats handled', 'Total',
    'Chats where the employer typed, in this range.',
    'employer typed in this range'),
  metric('agentHandoff', 'Agent joined', 'Agent',
    'Chats handled where a human agent joined (an agent was in the chat).',
    'of chats handled'),
  metric('botResolved', 'No agent joined', 'Bot',
    'Chats handled where a human agent did not join, so the bot handled the chat.',
    'of chats handled'),
  metric('botResolvedHandoffNoAgent', 'No agent joined · handoff requested', 'Bot no agent',
    'Counted in No agent joined, but a handoff was requested and no agent joined.',
    'of no agent joined'),
  metric('ooo', 'Chats started out of hours (clock)', 'OOO',
    'Chats that started outside 9:00 to 19:00 IST. Support closed on a handoff uses the platform reply, not this clock.',
    'of chats handled'),
  metric('csatSent', 'Bot CSAT (no agent) · Sent', 'CSAT sent',
    `${CSAT_BASE_HELP} Counted when the platform CSAT question was sent.`,
    'sent'),
  metric('csatSentInactive', 'Bot CSAT (no agent) · Sent · after inactivity', 'Sent inactive',
    `${CSAT_BASE_HELP} Sent after employer inactivity (the timer).`,
    'of CSAT sent'),
  metric('csatSentOnResolved', 'Bot CSAT (no agent) · Sent · after acknowledgement', 'Sent resolved',
    `${CSAT_BASE_HELP} Sent after the query was addressed (after acknowledgement).`,
    'of CSAT sent'),
  metric('csatYes', 'Bot CSAT (no agent) · Yes', 'Yes',
    `${CSAT_BASE_HELP} Counted when the employer answered Yes (clicked or typed).`,
    'of answered'),
  metric('csatYesInactive', 'Bot CSAT (no agent) · Yes · after inactivity', 'Yes inactive',
    `${CSAT_BASE_HELP} Yes on an inactivity CSAT question. Includes answers typed instead of clicked.`,
    'of Yes'),
  metric('csatYesOnResolved', 'Bot CSAT (no agent) · Yes · after acknowledgement', 'Yes resolved',
    `${CSAT_BASE_HELP} Yes on a CSAT question sent after acknowledgement. Includes answers typed instead of clicked.`,
    'of Yes'),
  metric('csatNo', 'Bot CSAT (no agent) · No', 'No',
    `${CSAT_BASE_HELP} Counted when the employer answered No (clicked or typed), including those where that No then brought an agent.`,
    'of answered'),
  metric('csatNoInactive', 'Bot CSAT (no agent) · No · after inactivity', 'No inactive',
    `${CSAT_BASE_HELP} No on an inactivity CSAT question. Includes answers typed instead of clicked.`,
    'of No'),
  metric('csatNoOnResolved', 'Bot CSAT (no agent) · No · after acknowledgement', 'No resolved',
    `${CSAT_BASE_HELP} No on a CSAT question sent after acknowledgement. Includes answers typed instead of clicked.`,
    'of No'),
  metric('handoffNeeded', 'Handoff needed', 'Needed',
    'Chats where a human was needed (the employer asked, or a rule required it).',
    'of chats handled'),
  metric('handoffNeededNotRequested', 'Handoff needed, not requested', 'Missed',
    'A human was needed and the bot did not request one.',
    'of needed'),
  metric('handoffNoAgentInHours', 'Handoff: no agent in hours', 'No agent',
    'A handoff was requested in support hours and no agent picked up.',
    'of N handoffs requested'),
  metric('handoffSupportClosed', 'Handoff support closed (platform)', 'Closed',
    'The platform said support was closed. Hours vary, so this is not from the clock.',
    'of N handoffs requested'),
  metric('oooHandledCorrectly', 'Out-of-hours handled correctly', 'OOO ok',
    'Chats that needed help while support was closed and got the correct out-of-hours message.',
    'of N that needed help while closed'),
  metric('agentChats', 'Agent chats', 'Agent chats',
    'One row per handoff request in the human-support transcript. Dated by the handoff request.',
    'handoff requests in N chats'),
  metric('agentCsatAsked', 'CSAT asked', 'Asked',
    'Agent chats where BlueMachines sent the feedback question (when the agent resolves the chat).',
    'of agent chats'),
  metric('agentCsatYes', 'Agent CSAT', 'Agent CSAT',
    'Yes share of Yes/No answers after the agent feedback question (button or typed). Dated by the handoff request. A share needs 20 answers; below that the tile shows counts.',
    'answered of asked'),
  metric('quietBeforeQuestion', 'Quiet before the question', 'Quiet',
    'Median time from the employer\'s last message in that agent chat to the feedback question, for answered questions.',
    'answered questions'),
  metric('medianFirstReply', 'Median first reply', 'First reply',
    'Median time from the handoff request to the agent\'s first message.',
    'from the handoff request'),
  metric('medianHandleTime', 'Median handle time', 'Handle',
    'Median time from the agent joining to the chat being resolved.',
    'agent joined to resolved'),
  metric('askedForAYes', 'Asked for a Yes', 'Asked Yes',
    'Agent chats where the agent asked the employer to click Yes on the feedback question.',
    'of agent chats'),
  metric('cameBack', 'Came back', 'Came back',
    'Agent chats where the employer wrote again after the chat went back to the bot, or asked for support again.',
    ''),
  metric('date', 'Date', 'Date',
    'Chat start date (IST).',
    ''),
  metric('opened', 'Opened, no message', 'Opened',
    'Chats in the date range where the employer never typed. Counted only here, and excluded from every other report number.',
    ''),
  metric('total_chats', 'Total chats', 'Total chats',
    'Engaged chats in the range: the employer typed at least one message. Total chats = Bot resolved + Handshake done. Opened chats with no message are excluded.',
    'engaged chats'),
  metric('ooo_chats', 'OOO chat count', 'OOO chats',
    'Engaged chats whose start is outside 9:00–19:00 IST. The clock is the chat start, not the platform support-closed reply.',
    'of total chats'),
  metric('wh_chats', 'Working hours chat count', 'Working hours',
    'Engaged chats whose start is from 9:00 to before 19:00 IST.',
    'of total chats'),
  metric('bot_resolved', 'Total Bot Resolved', 'Bot resolved',
    'Engaged chats where no human agent joined. Handshake needed OOO chats are included.',
    'of total chats'),
  metric('bot_resolved_ooo', 'Bot Resolved OOO', 'Bot OOO',
    'Bot resolved chats that started outside 9:00–19:00 IST.',
    'of bot resolved'),
  metric('bot_resolved_wh', 'Bot Resolved Working hrs', 'Bot working hrs',
    'Bot resolved chats that started from 9:00 to before 19:00 IST.',
    'of bot resolved'),
  metric('handshake_total', 'Total Handshake / Handshake needed', 'Handshake',
    'Handshake needed OOO plus Handshake done.',
    ''),
  metric('handshake_needed_ooo', 'Handshake needed OOO', 'Handshake OOO',
    'No agent joined, and the platform said support was closed (needed while support was closed, or a handoff request came back support closed). These chats are also counted in Bot resolved.',
    'of bot resolved'),
  metric('handshake_done', 'Handshake done (working hrs)', 'Handshake done',
    'Engaged chats where a human agent joined.',
    'of total chats'),
  metric('bot_csat_triggered', 'Total CSAT triggered for bot conversation', 'Bot CSAT sent',
    'Engaged chats where the platform CSAT was sent. Counts every engaged chat it was sent on, not only bot-resolved chats.',
    'engaged chats'),
  metric('bot_csat_yes', 'Bot CSAT · Yes', 'Bot Yes',
    'Platform CSAT answered Yes: clicked, typed yes, or a typed affirmation.',
    'of bot CSAT sent'),
  metric('bot_csat_no', 'Bot CSAT · No', 'Bot No',
    'Platform CSAT answered No, clicked or typed. CSAT No passed to human is part of this number.',
    'of bot CSAT sent'),
  metric('bot_csat_no_to_human', 'CSAT No passed to human', 'No to human',
    'Part of CSAT No: the employer said No, the platform passed the chat to a human and an agent joined.',
    'of CSAT No'),
  metric('bot_csat_na', 'Bot CSAT · NA', 'Bot NA',
    'Platform CSAT was sent and there was no answer, or the employer typed something other than yes or no.',
    'of bot CSAT sent'),
  metric('human_csat_triggered', 'Human connect CSAT triggered', 'Human CSAT sent',
    'Engaged chats where the agent feedback question was sent. Dated by the chat start date, not the handoff request.',
    'engaged chats'),
  metric('human_csat_yes', 'Human CSAT · Yes', 'Human Yes',
    'Agent CSAT answered Yes, clicked or typed, including a typed affirmation.',
    'of human CSAT sent'),
  metric('human_csat_no', 'Human CSAT · No', 'Human No',
    'Agent CSAT answered No, clicked or typed.',
    'of human CSAT sent'),
  metric('human_csat_na', 'Human CSAT · NA', 'Human NA',
    'Agent CSAT was sent and there was no answer, or the employer typed something other than yes or no.',
    'of human CSAT sent'),
].map((row) => [row.key, row]));

function requestsOf(convs) {
  return convs.flatMap((c) => c.handoffRequests || []);
}

const disp = (c) => c.disposition || {};
const ACTUALLY_REQUESTED = new Set(['bot', 'platform_csat_no', 'session_only']);

function wasNeeded(c) {
  return disp(c).needed && disp(c).needed !== 'not_needed';
}

function wasRequested(c) {
  return ACTUALLY_REQUESTED.has(disp(c).requested);
}

function uniqueTopicLabels() {
  return [...new Set(Object.values(HANDOFF_TOPIC_LABEL))];
}

export function summarize(convs) {
  const engaged = convs.filter((c) => c.engaged);
  const evaluated = engaged.filter((c) => c.hasEval);
  const reqs = requestsOf(convs);
  const chatsWithRequest = new Set(convs.filter((c) => (c.handoffRequests || []).length).map((c) => c.id));
  const agentJoined = engaged.filter((c) => disp(c).happened);
  const needed = engaged.filter(wasNeeded);
  const requested = engaged.filter(wasRequested);
  const neededOrRequested = engaged.filter((c) => wasNeeded(c) || wasRequested(c));
  const didntHappenChats = neededOrRequested.filter((c) => !disp(c).happened);
  const unneededRequestedChats = engaged.filter((c) => (disp(c).unneededRequests || 0) > 0);
  const neededNoAgent = needed.filter((c) => !disp(c).happened);
  const noRequest = engaged.filter((c) => !wasRequested(c));
  const happened = reqs.filter((r) => r.happened);
  const supportClosed = reqs.filter((r) => r.notHappenedReason === 'support_closed');
  const failedOrDropped = reqs.filter((r) => ['freshchat_failed', 'no_agent_in_hours', 'closed_before_agent', 'notice_not_accepted'].includes(r.notHappenedReason));

  const botAnswersFromEngaged = engaged.filter((c) => !c.botCsatNoMessage && (c.botCsat === 'yes' || c.botCsat === 'no'));
  const botAskedTyped = engaged.filter((c) => !c.botCsatNoMessage && (c.botCsatAsked > 0 || c.botCsat !== null));
  const botAskedNoMsg = convs.filter((c) => c.botCsatNoMessage);
  const afterAckAsked = engaged.filter((c) => c.botCsatTrigger === 'after_ack' && !c.botCsatNoMessage);
  const timerAsked = engaged.filter((c) => c.botCsatTrigger === 'timer' && !c.botCsatNoMessage);
  const answered = (list) => list.filter((c) => c.botCsat === 'yes' || c.botCsat === 'no');
  const agentCsat = csatCounts(convs.flatMap((c) => c.agentSessions || []));

  const didntHappenRows = Object.entries(NOT_HAPPENED_LABEL).map(([key, label]) => ({
    key,
    label,
    chats: didntHappenChats.filter((c) => (disp(c).notHappenedReason || 'other') === key).length,
  })).filter((r) => r.chats);

  const topicRows = uniqueTopicLabels().map((topic) => {
    const list = engaged.filter((c) => (disp(c).whyRequested || []).some((w) => w.topic === topic));
    const mix = {};
    let anger = 0;
    for (const c of list) {
      for (const w of disp(c).whyRequested || []) {
        if (w.topic !== topic) continue;
        mix[w.trigger] = (mix[w.trigger] || 0) + 1;
        if (w.anger) anger++;
      }
    }
    return {
      topic,
      chats: list.length,
      anger,
      triggers: Object.entries(mix).map(([key, n]) => ({ key, label: TRIGGER_LABEL[key] || key, n })),
    };
  }).filter((r) => r.chats);

  const oooNeeded = engaged.filter((c) => disp(c).neededWhileClosed);
  const oooCorrect = oooNeeded.filter((c) => disp(c).oooHandling === 'correct');
  const oooIssueRows = Object.entries(OOO_HANDLING_LABEL)
    .filter(([key]) => key !== 'correct')
    .map(([key, label]) => ({
      key,
      label,
      chats: engaged.filter((c) => disp(c).oooHandling === key).length,
    })).filter((r) => r.chats);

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
    noAgentJoined: engaged.length - agentJoined.length,
    neededNoAgent: neededNoAgent.length,
    handoffRequests: reqs.length,
    handoffChats: chatsWithRequest.size,
    handoffHappened: happened.length,
    handoffHappenedPct: pct(happened.length, reqs.length),
    handoffSupportClosed: supportClosed.length,
    handoffFailedOrDropped: failedOrDropped.length,
    funnel: {
      engaged: engaged.length,
      needed: needed.length,
      requested: requested.length,
      agentJoined: agentJoined.length,
      neededOrRequested: neededOrRequested.length,
      unneededRequestedChats: unneededRequestedChats.length,
      didntHappen: didntHappenChats.length,
      didntHappenRows,
    },
    topicRows,
    ooo: {
      neededWhileClosed: oooNeeded.length,
      correct: oooCorrect.length,
      correctPct: pct(oooCorrect.length, oooNeeded.length),
      issueRows: oooIssueRows,
    },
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
    botCsatOther: engaged.filter((c) => !c.botCsatNoMessage && c.botCsatState === 'other').length,
    botCsatNoAnswer: engaged.filter((c) => !c.botCsatNoMessage && c.botCsatState === 'no_answer').length,
    alerts: convs.filter((c) => (c.alerts || []).length).length,
    explicitResolvedPct: pct(engaged.filter(explicitlyResolved).length, engaged.length),
    medianConversationSeconds: median(convs.map((c) => c.durationSeconds).filter((x) => x !== null)),
    avgConversationSeconds: avg(convs.map((c) => c.durationSeconds).filter((x) => x !== null)),
    avgBotScorePct: avg(evaluated.map((c) => c.botScorePct).filter((x) => x !== null)),
    avgHelpfulness: avg(evaluated.map((c) => c.helpfulness10).filter((x) => x !== null)),
    csatAskedChats: agentCsat.csatAskedSessions,
    agentCsat,
    agentCsatGiven: agentCsat.answered,
    flagged: convs.filter((c) => c.categories.length).length,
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
  return !!(c.disposition && c.disposition.happened);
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

const DASHBOARD_CSV = [
  { key: 'totalResolved', csv: 'total_resolved', group: 'volume' },
  { key: 'agentHandoff', csv: 'agent_handoff', group: 'volume' },
  { key: 'botResolved', csv: 'bot_resolved_total', group: 'volume' },
  { key: 'botResolvedHandoffNoAgent', csv: 'bot_resolved_handoff_asked_no_agent', group: 'volume' },
  { key: 'ooo', csv: 'ooo_chats', group: 'volume' },
  { key: 'csatSent', csv: 'bot_resolved_csat_sent_total', group: 'sent' },
  { key: 'csatSentInactive', csv: 'bot_resolved_csat_sent_inactive', group: 'sent' },
  { key: 'csatSentOnResolved', csv: 'bot_resolved_csat_sent_on_resolved', group: 'sent' },
  { key: 'csatYes', csv: 'bot_resolved_csat_yes_total', group: 'yes' },
  { key: 'csatYesInactive', csv: 'bot_resolved_csat_yes_inactive', group: 'yes' },
  { key: 'csatYesOnResolved', csv: 'bot_resolved_csat_yes_on_resolved', group: 'yes' },
  { key: 'csatNo', csv: 'bot_resolved_csat_no_total', group: 'no' },
  { key: 'csatNoInactive', csv: 'bot_resolved_csat_no_inactive', group: 'no' },
  { key: 'csatNoOnResolved', csv: 'bot_resolved_csat_no_on_resolved', group: 'no' },
  { key: 'handoffNeeded', csv: 'handoff_needed', group: 'volume' },
  { key: 'handoffNeededNotRequested', csv: 'handoff_needed_not_requested', group: 'volume' },
  { key: 'handoffNoAgentInHours', csv: 'handoff_no_agent_in_hours', group: 'volume' },
  { key: 'handoffSupportClosed', csv: 'handoff_support_closed', group: 'volume' },
  { key: 'oooHandledCorrectly', csv: 'ooo_handled_correctly', group: 'volume' },
];

export const DASHBOARD_FIELDS = DASHBOARD_CSV.map((f) => {
  const m = METRICS[f.key];
  return { ...f, short: m.short, label: m.label, help: m.help };
});

export const DASHBOARD_GROUPS = [
  { id: 'volume', title: 'Volume' },
  { id: 'sent', title: 'Bot CSAT (no agent) · sent' },
  { id: 'yes', title: 'Bot CSAT (no agent) · Yes' },
  { id: 'no', title: 'Bot CSAT (no agent) · No' },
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
    botResolvedHandoffNoAgent: botResolved.filter((c) => wasRequested(c) || (c.handoffRequests || []).length).length,
    ooo: engaged.filter((c) => c.inSupportHours === false).length,
    handoffNeeded: engaged.filter(wasNeeded).length,
    handoffNeededNotRequested: engaged.filter((c) => disp(c).notHappenedReason === 'needed_not_requested'
      || disp(c).requested === 'needed_not_requested').length,
    handoffRequested: engaged.filter(wasRequested).length,
    neededWhileClosed: engaged.filter((c) => disp(c).neededWhileClosed).length,
    handoffNoAgentInHours: engaged.filter((c) => disp(c).notHappenedReason === 'no_agent_in_hours'
      || (c.handoffRequests || []).some((r) => r.notHappenedReason === 'no_agent_in_hours')).length,
    handoffSupportClosed: engaged.filter((c) => disp(c).notHappenedReason === 'support_closed'
      || (c.handoffRequests || []).some((r) => r.notHappenedReason === 'support_closed')).length,
    oooHandledCorrectly: engaged.filter((c) => disp(c).neededWhileClosed && disp(c).oooHandling === 'correct').length,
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
  for (const c of convs) for (const t of new Set(c.failureTags || [])) m.set(t, (m.get(t) || 0) + 1);
  const rows = [...m.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  return limit ? rows.slice(0, limit) : rows;
}

function notResolvedChat(c) {
  const o = outcomeLabel(c);
  return o === 'Not resolved' || o === "Not resolved: handoff didn't happen";
}

export function botQuality(convs) {
  const engaged = convs.filter((c) => c.engaged);
  const evaluated = engaged.filter((c) => c.hasEval);
  const byIntent = new Map();
  for (const c of engaged) {
    const name = c.primaryIntent || 'other';
    const r = byIntent.get(name) || { name, chats: 0, scores: [], needed: 0, notResolved: 0, tags: new Map() };
    r.chats++;
    if (c.botScorePct !== null) r.scores.push(c.botScorePct);
    if (wasNeeded(c)) r.needed++;
    if (notResolvedChat(c)) r.notResolved++;
    for (const t of new Set(c.failureTags || [])) r.tags.set(t, (r.tags.get(t) || 0) + 1);
    byIntent.set(name, r);
  }
  const topics = [...byIntent.values()].map((r) => {
    const top = [...r.tags.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      name: r.name,
      chats: r.chats,
      avgScore: avg(r.scores),
      neededPct: pct(r.needed, r.chats),
      notResolvedPct: pct(r.notResolved, r.chats),
      topFailure: top ? top[0] : '',
    };
  }).sort((a, b) => b.chats - a.chats);

  const tagMap = new Map();
  for (const c of evaluated) for (const t of new Set(c.failureTags || [])) tagMap.set(t, (tagMap.get(t) || 0) + 1);
  const tags = [...tagMap.entries()].map(([name, count]) => ({
    name, count, share: pct(count, evaluated.length),
  })).sort((a, b) => b.count - a.count);

  const versionIds = [...new Set(engaged.map((c) => c.evalVersion).filter(Boolean))].sort();
  const versions = versionIds.map((v) => {
    const list = engaged.filter((c) => c.evalVersion === v);
    const ev = list.filter((c) => c.hasEval);
    const answers = list.filter((c) => !c.botCsatNoMessage && (c.botCsat === 'yes' || c.botCsat === 'no'));
    const yes = answers.filter((c) => c.botCsat === 'yes').length;
    const tagCounts = new Map();
    for (const c of ev) for (const t of new Set(c.failureTags || [])) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    const topFailures = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => ({ name, n }));
    return {
      version: v,
      chats: list.length,
      avgScore: avg(ev.map((c) => c.botScorePct).filter((x) => x !== null)),
      neededPct: pct(list.filter(wasNeeded).length, list.length),
      joinedPct: pct(list.filter((c) => disp(c).happened).length, list.length),
      botCsatYes: yes,
      botCsatAnswers: answers.length,
      botCsatYesPct: answers.length >= THRESHOLDS.minCsatAnswers ? pct(yes, answers.length) : null,
      topFailures,
    };
  });
  return { topics, tags, evaluated: evaluated.length, versions };
}
