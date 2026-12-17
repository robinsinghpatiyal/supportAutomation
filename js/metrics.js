// Headline numbers, daily volume, intents and failure tags for a set of conversations.

import { CATEGORIES, END_REASONS, HANDOFF_TOPIC_LABEL, NOT_HAPPENED_LABEL, OOO_HANDLING_LABEL, TRIGGER_LABEL, THRESHOLDS } from './config.js';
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

function metric(key, label, help, extra = {}) {
  return {
    key,
    label,
    short: extra.short || label,
    help,
    base: extra.base || '',
    group: extra.group || '',
    unit: extra.unit || 'chats',
    where: extra.where || '',
    identity: extra.identity || '',
    section: extra.section || '',
  };
}

const G = {
  volume: 'Volume',
  bot: 'Bot Resolved',
  hand: 'Handshake',
  botCsat: 'Bot CSAT',
  human: 'Human connect CSAT',
  overview: 'Overview',
  agents: 'Agents',
  audit: 'Audit',
  inactive: 'Bot CSAT after inactivity',
  ack: 'Bot CSAT after acknowledgement',
  botAsk: 'Asked by the bot',
  botOther: 'Bot CSAT after another trigger',
  followup: 'CSAT No follow-up',
  failed: 'Handshake failed working hrs Count',
  notSent: 'Human CSAT not sent',
  ended: 'Chat end reason',
};

// One definition per number. `label` is the sheet name. The same short label
// may repeat under a different group (CSAT Yes / CSAT No / CSAT NA).
export const METRICS = Object.fromEntries([
  metric('date', 'Date', 'Chat start date (IST).', { section: G.volume, unit: '' }),
  metric('total_chats', 'Total Chats', 'Every chat in the range, including chats where the employer never responded.', {
    section: G.volume, where: 'Reports', identity: 'Total Chats = Chats where employer responded + Opened, no response',
  }),
  metric('typed_chats', 'Chats where employer responded', 'The employer typed at least one message, or clicked a CSAT or follow-up button.', {
    section: G.volume, where: 'Reports, Overview',
    identity: 'Chats where employer responded = Total Bot Resolved + No. of Handshake done working hrs = OOO chat count + Working hours chat count',
  }),
  metric('opened', 'Opened, no response', 'Chats in the range where the employer never typed and never clicked a CSAT button. They sit inside Total Chats and in no other count.', {
    section: G.volume, where: 'Reports',
  }),
  metric('ooo_chats', 'OOO chat count', 'Chats where the employer responded whose start is outside 9:00–19:00 IST. The clock is the chat start, not the platform support-closed reply.', {
    section: G.volume, where: 'Reports', identity: 'OOO chat count + Working hours chat count = Chats where employer responded',
  }),
  metric('wh_chats', 'Working hours chat count', 'Chats where the employer responded whose start is from 9:00 to before 19:00 IST.', {
    section: G.volume, where: 'Reports',
  }),
  metric('bot_resolved', 'Total Bot Resolved', 'Chats where the employer responded and no human agent joined. Includes Handshake / Handshake needed Count OOO and Handshake failed working hrs Count.', {
    section: G.bot, group: 'Bot Resolved', where: 'Reports, Overview',
    identity: 'Total Bot Resolved = Total Bot Resolved OOO + Total Bot Resolved Working hrs',
  }),
  metric('bot_resolved_ooo', 'Total Bot Resolved OOO', 'Total Bot Resolved chats that started outside 9:00–19:00 IST.', {
    section: G.bot, group: 'Bot Resolved', where: 'Reports',
  }),
  metric('bot_resolved_wh', 'Total Bot Resolved Working hrs', 'Total Bot Resolved chats that started from 9:00 to before 19:00 IST.', {
    section: G.bot, group: 'Bot Resolved', where: 'Reports',
  }),
  metric('handshake_total', 'Total Handshake / Handshake needed Count', 'Handshake / Handshake needed Count OOO plus No. of Handshake done working hrs.', {
    section: G.hand, group: 'Handshake', where: 'Reports',
    identity: 'Total Handshake / Handshake needed Count = Handshake / Handshake needed Count OOO + No. of Handshake done working hrs',
  }),
  metric('handshake_needed_ooo', 'Handshake / Handshake needed Count OOO', 'No human agent joined, and the platform said support was closed. These chats are also inside Total Bot Resolved.', {
    section: G.hand, group: 'Handshake', where: 'Reports, Overview',
  }),
  metric('handshake_done', 'No. of Handshake done working hrs', 'A human agent joined. Counted on every such chat, including one that started outside 9:00–19:00 IST.', {
    section: G.hand, group: 'Handshake', where: 'Reports, Overview',
    identity: 'Chats where employer responded = Total Bot Resolved + No. of Handshake done working hrs',
  }),
  metric('handshake_failed_wh', 'Handshake failed working hrs Count', 'A person was needed or requested, no agent joined, and it is not Handshake / Handshake needed Count OOO. Inside Total Bot Resolved. Reasons: no agent picked up, Freshchat failed, chat closed before an agent joined, notice not accepted, bot didn\'t request, bot said \'connecting\' only.', {
    section: G.hand, group: 'Handshake', where: 'Overview, Detailed metrics',
  }),
  metric('handshake_needed_or_requested', 'Handshake needed or requested', 'Handshake / Handshake needed Count OOO + Handshake failed working hrs Count + No. of Handshake done working hrs.', {
    section: G.overview, where: 'Overview, topic table',
    identity: 'Handshake needed or requested = Handshake / Handshake needed Count OOO + Handshake failed working hrs Count + No. of Handshake done working hrs',
  }),
  metric('handshake_requested', 'Handshake requested', 'The bot or the platform requested a human.', {
    section: G.overview, where: 'Overview',
  }),
  metric('bot_csat_triggered', 'Total CSAT triggered for bot conversation', 'The platform asked "Was your query resolved?" or the bot asked "Did this resolve your query?". Either question counts. A platform button wins over a typed reply. Counts every chat where the employer responded and a question was asked, not only Total Bot Resolved.', {
    section: G.botCsat, group: 'Bot CSAT', where: 'Reports, Overview',
    identity: 'Total CSAT triggered for bot conversation = CSAT Yes + CSAT No + CSAT NA. Total CSAT triggered = after inactivity + after acknowledgement + asked by the bot + after another trigger',
  }),
  metric('bot_csat_yes', 'CSAT Yes', 'Either question answered Yes: a platform button, a typed yes, or a typed affirmation. A platform button wins over a typed reply.', {
    section: G.botCsat, group: 'Bot CSAT', where: 'Reports, Overview',
  }),
  metric('bot_csat_no', 'CSAT No', 'Either question answered No, by a platform button or typed. A platform button wins over a typed reply. CSAT No passed to human Count is part of this number.', {
    section: G.botCsat, group: 'Bot CSAT', where: 'Reports, Overview',
  }),
  metric('bot_csat_no_to_human', 'CSAT No passed to human Count', 'Part of CSAT No. In the new flow the employer said Yes to the follow-up and an agent joined. In the older flow the platform passed the chat to a human and an agent joined. From 17 Dec (V342) the platform asks "Would you like me to connect you with our support team?" and it counts when the bot then connected them and an agent joined. A No to the bot\'s own question also counts when a handoff after that answer had an agent join.', {
    section: G.botCsat, group: 'Bot CSAT', where: 'Reports, Overview',
    identity: 'CSAT No passed to human Count ≤ CSAT No',
  }),
  metric('bot_csat_na', 'CSAT NA', 'Either question was asked and there was no answer, or the employer typed something other than yes or no.', {
    section: G.botCsat, group: 'Bot CSAT', where: 'Reports, Overview',
  }),
  metric('unresolvedByBotPct', 'Unresolved by bot %', 'Chats the evaluator marked Not resolved ÷ chats.', {
    section: G.overview, where: 'the topic table and prompt versions', unit: 'percent',
  }),
  metric('bot_csat_ack_yes_pct', 'Bot CSAT Yes % (after ok / thanks)', 'The headline bot CSAT: only the question the platform asks after the employer says "ok", "thanks" or that they need nothing else. CSAT Yes after acknowledgement divided by Yes + No after acknowledgement. The inactivity-timer question mostly reaches employers who never asked anything, and the End Chat question mostly reaches employers who are leaving, so both are left out here. Below 20 answers the tile shows the counts.', {
    section: G.overview, where: 'Overview, prompt versions',
    identity: 'Bot CSAT Yes % (after ok / thanks) = CSAT Yes after acknowledgement ÷ (CSAT Yes + CSAT No after acknowledgement)',
  }),
  metric('bot_csat_yes_pct', 'Bot CSAT Yes %', 'CSAT Yes divided by CSAT Yes + CSAT No. Below 20 answers the tile shows the counts.', {
    section: G.overview, where: 'Overview, topic table, prompt versions', unit: 'percent',
    identity: 'Bot CSAT Yes % = CSAT Yes ÷ (CSAT Yes + CSAT No)',
  }),
  metric('human_csat_triggered', 'Human connect CSAT triggered', 'Chats where the agent feedback question was sent. Dated by the chat date. Sent only when the agent resolves the chat.', {
    section: G.human, group: 'Human connect CSAT', where: 'Reports, Overview',
    identity: 'Human connect CSAT triggered = CSAT Yes + CSAT No + CSAT NA',
  }),
  metric('human_csat_yes', 'CSAT Yes', 'Human connect CSAT answered Yes, clicked or typed, including a typed affirmation.', {
    section: G.human, group: 'Human connect CSAT', where: 'Reports, Overview',
  }),
  metric('human_csat_no', 'CSAT No', 'Human connect CSAT answered No, clicked or typed.', {
    section: G.human, group: 'Human connect CSAT', where: 'Reports, Overview',
  }),
  metric('human_csat_na', 'CSAT NA', 'Human connect CSAT was sent and there was no answer, or the employer typed something other than yes or no.', {
    section: G.human, group: 'Human connect CSAT', where: 'Reports, Overview',
  }),
  metric('human_csat_not_sent_customer_ended', 'Human CSAT not sent: customer ended', 'An agent joined, the question was not sent, and the last joined session was closed by the employer.', {
    section: G.notSent, group: 'Human CSAT not sent', where: 'Overview, Detailed metrics, drill-down',
  }),
  metric('human_csat_not_sent_agent_unresolved', "Human CSAT not sent: agent didn't resolve", 'An agent joined, the chat was already completed, and there was no resolve, close, timeout, failure, or return to the bot, so the question was not sent.', {
    section: G.notSent, group: 'Human CSAT not sent', where: 'Overview, Detailed metrics, drill-down',
  }),
  metric('human_csat_not_sent_still_open', 'Human CSAT not sent: still open', 'An agent joined, the question was not sent, and the session was still open at export.', {
    section: G.notSent, group: 'Human CSAT not sent', where: 'Detailed metrics, drill-down',
  }),
  metric('human_csat_not_sent_timed_out', 'Human CSAT not sent: timed out', 'An agent joined, the question was not sent, and the session timed out.', {
    section: G.notSent, group: 'Human CSAT not sent', where: 'Detailed metrics, drill-down',
  }),
  metric('human_csat_not_sent_no_agent', 'Human CSAT not sent: no agent', 'The question was not sent because no agent joined that session. On an agent-joined chat this is the leftover bucket; other chats show the same drill-down value.', {
    section: G.notSent, group: 'Human CSAT not sent', where: 'Detailed metrics, drill-down',
    identity: 'On agent-joined chats, Human connect CSAT triggered + the not-sent reasons = No. of Handshake done working hrs',
  }),
  ...END_REASONS.map((reason, i) => metric(reason.count, reason.label, `${reason.help} Counted on chats where the employer responded.`, {
    section: G.ended,
    where: 'Reports',
    base: 'Chats where employer responded',
    identity: i === 0
      ? 'Employer closed (with agent) + Agent resolved + Agent never closed + Idle timeout + No end signal = Chats where employer responded'
      : '',
  })),
  metric('bot_csat_after_inactivity', 'Total CSAT triggered for bot conversation after inactivity', 'Platform CSAT sent after the employer went quiet (the timer).', {
    section: G.inactive, group: 'Bot CSAT after inactivity', where: 'Detailed metrics',
    identity: 'Equals its CSAT Yes + CSAT No + CSAT NA',
  }),
  metric('bot_csat_yes_inactive', 'CSAT Yes', 'Yes on a platform CSAT sent after inactivity.', {
    section: G.inactive, group: 'Bot CSAT after inactivity', where: 'Detailed metrics',
  }),
  metric('bot_csat_no_inactive', 'CSAT No', 'No on a platform CSAT sent after inactivity.', {
    section: G.inactive, group: 'Bot CSAT after inactivity', where: 'Detailed metrics',
  }),
  metric('bot_csat_na_inactive', 'CSAT NA', 'No answer, or another reply, on a platform CSAT sent after inactivity.', {
    section: G.inactive, group: 'Bot CSAT after inactivity', where: 'Detailed metrics',
  }),
  metric('bot_csat_after_ack', 'Total CSAT triggered for bot conversation after acknowledgement', 'Platform CSAT sent after the query was addressed.', {
    section: G.ack, group: 'Bot CSAT after acknowledgement', where: 'Detailed metrics',
    identity: 'Equals its CSAT Yes + CSAT No + CSAT NA',
  }),
  metric('bot_csat_yes_ack', 'CSAT Yes', 'Yes on a platform CSAT sent after acknowledgement.', {
    section: G.ack, group: 'Bot CSAT after acknowledgement', where: 'Detailed metrics',
  }),
  metric('bot_csat_no_ack', 'CSAT No', 'No on a platform CSAT sent after acknowledgement.', {
    section: G.ack, group: 'Bot CSAT after acknowledgement', where: 'Detailed metrics',
  }),
  metric('bot_csat_na_ack', 'CSAT NA', 'No answer, or another reply, on a platform CSAT sent after acknowledgement.', {
    section: G.ack, group: 'Bot CSAT after acknowledgement', where: 'Detailed metrics',
  }),
  metric('bot_csat_asked_by_bot', 'Total CSAT triggered for bot conversation, asked by the bot', 'The bot asked "Did this resolve your query?" and the platform did not ask its own question.', {
    section: G.botAsk, group: 'Asked by the bot', where: 'Detailed metrics',
    identity: 'Equals its CSAT Yes + CSAT No + CSAT NA',
  }),
  metric('bot_csat_yes_bot', 'CSAT Yes', 'Yes on the bot\'s own question, in a chat with no platform question.', {
    section: G.botAsk, group: 'Asked by the bot', where: 'Detailed metrics',
  }),
  metric('bot_csat_no_bot', 'CSAT No', 'No on the bot\'s own question, in a chat with no platform question.', {
    section: G.botAsk, group: 'Asked by the bot', where: 'Detailed metrics',
  }),
  metric('bot_csat_na_bot', 'CSAT NA', 'No answer, or another reply, on the bot\'s own question, in a chat with no platform question.', {
    section: G.botAsk, group: 'Asked by the bot', where: 'Detailed metrics',
  }),
  metric('bot_csat_after_other', 'Total CSAT triggered for bot conversation after another trigger', 'The platform asked its question, and it was not after inactivity or after acknowledgement.', {
    section: G.botOther, group: 'Bot CSAT after another trigger', where: 'Detailed metrics',
    identity: 'Equals its CSAT Yes + CSAT No + CSAT NA',
  }),
  metric('bot_csat_yes_other', 'CSAT Yes', 'Yes on a platform question that was not after inactivity or acknowledgement.', {
    section: G.botOther, group: 'Bot CSAT after another trigger', where: 'Detailed metrics',
  }),
  metric('bot_csat_no_other', 'CSAT No', 'No on a platform question that was not after inactivity or acknowledgement.', {
    section: G.botOther, group: 'Bot CSAT after another trigger', where: 'Detailed metrics',
  }),
  metric('bot_csat_na_other', 'CSAT NA', 'No answer, or another reply, on a platform question that was not after inactivity or acknowledgement.', {
    section: G.botOther, group: 'Bot CSAT after another trigger', where: 'Detailed metrics',
  }),
  metric('csat_followup_yes', 'Yes', 'The employer said Yes to the follow-up after a CSAT No.', {
    section: G.followup, group: 'CSAT No follow-up', where: 'Detailed metrics',
    identity: 'Yes + No + No answer = new-flow CSAT No chats',
  }),
  metric('csat_followup_no', 'No', 'The employer said No to the follow-up after a CSAT No, so a human was not needed.', {
    section: G.followup, group: 'CSAT No follow-up', where: 'Detailed metrics',
  }),
  metric('csat_followup_na', 'No answer', 'The follow-up after a CSAT No was asked and the employer did not answer, so a human was not needed.', {
    section: G.followup, group: 'CSAT No follow-up', where: 'Detailed metrics',
  }),
  metric('csat_no_new_flow', 'New-flow CSAT No', 'CSAT No chats that used the follow-up question. Yes + No + No answer.', {
    section: G.followup, group: 'CSAT No follow-up', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_no_agent_in_hours', 'No agent picked up', 'Handshake failed working hrs Count where no agent picked up during support hours.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_freshchat_failed', 'Freshchat failed', 'Handshake failed working hrs Count where Freshchat failed the request.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_closed_before_agent', 'Chat closed before an agent joined', 'Handshake failed working hrs Count where the chat closed before an agent joined.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_notice_not_accepted', 'Notice not accepted', 'Handshake failed working hrs Count where the handoff notice was not accepted.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_open_chat', 'Employer already has an open chat', 'Handshake failed working hrs Count where the employer already had an open chat elsewhere, so no agent joined.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_needed_not_requested', "Bot didn't request", 'Handshake failed working hrs Count where a person was needed and the bot did not request one.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_said_connecting_only', "Bot said 'connecting' only", 'Handshake failed working hrs Count where the bot said it was connecting and did not request a person.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('handshake_failed_wh_other', 'Other', 'Handshake failed working hrs Count with any other reason.', {
    section: G.failed, group: 'Handshake failed working hrs Count', where: 'Detailed metrics',
  }),
  metric('ooo_message_correct', 'Out-of-hours message correct', 'Chats in Handshake / Handshake needed Count OOO that got the correct out-of-hours message. Base: Handshake / Handshake needed Count OOO.', {
    section: G.overview, where: 'Detailed metrics, Overview',
    identity: 'Out-of-hours message correct + the issue chips + not judged = Handshake / Handshake needed Count OOO',
  }),
  metric('needsCheck', 'Needs a check', 'Chats with an alert that needs a human check (handoff, review, Sales lead or file).', {
    section: G.audit, where: 'Overview, Review', unit: 'chats',
  }),
  metric('avgBotScore', 'Avg bot score', '100 × sum of the evaluator\'s turn scores ÷ (5 × number of turns), averaged over evaluated chats.', {
    section: G.overview, where: 'Overview', unit: 'percent',
  }),
  metric('medianChatLength', 'Median chat length', 'BlueMachines duration; includes waiting for an agent and idle time', {
    section: G.overview, where: 'Overview', unit: 'seconds',
  }),
  metric('inAuditQueue', 'In an audit queue', 'Chats in at least one audit queue.', {
    section: G.audit, where: 'Overview', base: 'of chats where the employer responded',
  }),
  metric('agentChats', 'Agent sessions (one per handoff request)', 'One agent session per handoff request in the human-support transcript. Dated by the handoff request.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'one per handoff request',
  }),
  metric('agentCsatAsked', 'Human connect CSAT triggered (sessions)', 'Agent sessions where the feedback question was sent, which happens when the agent resolves the chat.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'of agent sessions',
  }),
  metric('overviewAgentCsat', 'Human connect CSAT', 'Yes and No answers after the agent feedback question, counted in chats on Overview and in agent sessions on Agents.', {
    section: G.agents, where: 'Overview, Agents', unit: 'chats',
  }),
  metric('agentUnresolved', "Agent didn't resolve", 'Agent sessions where an agent joined and the chat was completed with no resolve, close, timeout, failure, or return to the bot, so the feedback question was not sent.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'of sessions where an agent joined',
  }),
  metric('quietBeforeQuestion', 'Quiet before the question', 'Median time from the employer\'s last message in that agent session to the feedback question, for answered questions.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'answered questions',
  }),
  metric('medianFirstReply', 'Median first reply', 'Median time from the handoff request to the agent\'s first message.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'from the handoff request',
  }),
  metric('medianHandleTime', 'Median handle time', 'Median time from the agent joining to the chat being resolved.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'agent joined to resolved',
  }),
  metric('askedForAYes', 'Asked for a Yes', 'Agent sessions where the agent asked the employer to click Yes on the feedback question.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions', base: 'of agent sessions',
  }),
  metric('cameBack', 'Came back', 'Agent sessions where the employer wrote again after the chat went back to the bot, or asked for support again.', {
    section: G.agents, where: 'Agents', unit: 'agent sessions',
  }),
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

function topicHandshakeOoo(c) {
  if (!c || (c.disposition && c.disposition.happened)) return false;
  const d = disp(c);
  if (d.neededWhileClosed) return true;
  return (c.handoffRequests || []).some((r) => r.notHappenedReason === 'support_closed');
}

function topicPerson(c) {
  const d = disp(c);
  if (d.needed && d.needed !== 'not_needed') return true;
  if (d.requested && d.requested !== 'not_needed') return true;
  return (c.handoffRequests || []).length > 0;
}

function topicNeededOrRequested(c) {
  if (!c || !c.engaged) return false;
  const joined = !!(c.disposition && c.disposition.happened);
  if (joined) return true;
  if (topicHandshakeOoo(c)) return true;
  return !topicHandshakeOoo(c) && topicPerson(c);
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

  const oooNeeded = engaged.filter((c) => topicHandshakeOoo(c));
  const oooCorrect = oooNeeded.filter((c) => disp(c).oooHandling === 'correct');
  const oooIssueRows = Object.entries(OOO_HANDLING_LABEL)
    .filter(([key]) => key !== 'correct')
    .map(([key, label]) => ({
      key,
      label,
      chats: oooNeeded.filter((c) => disp(c).oooHandling === key).length,
    })).filter((r) => r.chats);
  const oooNotJudged = oooNeeded.filter((c) => {
    const handling = disp(c).oooHandling;
    return handling !== 'correct' && !OOO_HANDLING_LABEL[handling];
  }).length;

  const categoryCounts = {};
  const categoryAlerts = {};
  for (const cat of CATEGORIES) {
    const inCat = convs.filter((c) => c.engaged && c.audit[cat.key]);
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
      notJudged: oooNotJudged,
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

// Chats where the employer responded, per IST day: Total Bot Resolved vs No. of Handshake done working hrs.
export function daily(convs) {
  const days = new Map();
  for (const c of convs) {
    if (!c.engaged || !c.dateIST) continue;
    const d = days.get(c.dateIST) || { date: c.dateIST, botResolved: 0, handshakeDone: 0, total: 0 };
    if (c.disposition && c.disposition.happened) d.handshakeDone++;
    else d.botResolved++;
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
    const r = byIntent.get(name) || { name, chats: 0, scores: [], needed: 0, joined: 0, unresolved: 0, botYes: 0, botNo: 0, tags: new Map() };
    r.chats++;
    if (c.botScorePct !== null) r.scores.push(c.botScorePct);
    if (topicNeededOrRequested(c)) r.needed++;
    if (c.disposition && c.disposition.happened) r.joined++;
    if (String(c.outcome || '').toLowerCase() === 'unresolved') r.unresolved++;
    if (c.botCsatState === 'yes') r.botYes++;
    if (c.botCsatState === 'no') r.botNo++;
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
      joinedPct: pct(r.joined, r.chats),
      unresolvedPct: pct(r.unresolved, r.chats),
      botCsatYes: r.botYes,
      botCsatNo: r.botNo,
      botCsatYesPct: (r.botYes + r.botNo) >= THRESHOLDS.minCsatAnswers ? pct(r.botYes, r.botYes + r.botNo) : null,
      topFailure: top ? top[0] : '',
    };
  }).sort((a, b) => b.chats - a.chats);

  const tagMap = new Map();
  for (const c of evaluated) for (const t of new Set(c.failureTags || [])) tagMap.set(t, (tagMap.get(t) || 0) + 1);
  const tags = [...tagMap.entries()].map(([name, count]) => ({
    name, count, share: pct(count, evaluated.length),
  })).sort((a, b) => b.count - a.count);

  const versionIds = [...new Set(engaged.map((c) => c.promptVersion || c.evalVersion).filter(Boolean))].sort();
  const versions = versionIds.map((v) => {
    const list = engaged.filter((c) => (c.promptVersion || c.evalVersion) === v);
    const ev = list.filter((c) => c.hasEval);
    const answers = list.filter((c) => c.botCsatState === 'yes' || c.botCsatState === 'no');
    const yes = answers.filter((c) => c.botCsatState === 'yes').length;
    const ackAnswers = answers.filter((c) => c.botCsatTrigger === 'after_ack' && !c.botCsatNoMessage);
    const ackYes = ackAnswers.filter((c) => c.botCsatState === 'yes').length;
    const tagCounts = new Map();
    for (const c of ev) for (const t of new Set(c.failureTags || [])) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    const topFailures = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => ({ name, n }));
    return {
      version: v,
      chats: list.length,
      avgScore: avg(ev.map((c) => c.botScorePct).filter((x) => x !== null)),
      neededPct: pct(list.filter(topicNeededOrRequested).length, list.length),
      joinedPct: pct(list.filter((c) => disp(c).happened).length, list.length),
      unresolvedPct: pct(list.filter((c) => String(c.outcome || '').toLowerCase() === 'unresolved').length, list.length),
      botCsatYes: yes,
      botCsatAnswers: answers.length,
      botCsatYesPct: answers.length >= THRESHOLDS.minCsatAnswers ? pct(yes, answers.length) : null,
      ackCsatYes: ackYes,
      ackCsatAnswers: ackAnswers.length,
      ackCsatYesPct: ackAnswers.length >= THRESHOLDS.minCsatAnswers ? pct(ackYes, ackAnswers.length) : null,
      topFailures,
    };
  });
  return { topics, tags, evaluated: evaluated.length, versions };
}
