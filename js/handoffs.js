// Handoff requests: every time the bot, a CSAT No, or an agent session asked for support,
// and what happened after that.

import { onOrAfter } from './versions.js';
import {
  BOT_LINES, SALES_YES, HANDOFF_REASONS, HANDOFF_REASON_RES, HANDOFF_TOPIC_LABEL, PLATFORM_LINES,
} from './config.js';
import { frustrationWords, turnForUserMessage, closedMessageLanguageOk } from './audit.js';

const REASON_KEYS = new Set(HANDOFF_REASONS.map((r) => r.key));

export function classifyToolResult(output) {
  const text = String(output || '').trim();
  if (!text) return 'sent';
  if (/closed right now|reopens at/i.test(text)) return 'closed';
  if (/could not be reached/i.test(text)) return 'no_agent';
  if (/temporarily unavailable/i.test(text)) return 'failed';
  if (PLATFORM_LINES.openChat.test(text)) return 'open_chat';
  // Non-empty tool text that is not closed/failed/unreachable still means the request was sent.
  return 'sent';
}

function toolResultOf(calls) {
  if (!calls.length) return null;
  if (calls.some((call) => !String(call.output || '').trim())) return 'sent';
  const results = calls.map((call) => classifyToolResult(call.output));
  if (results.includes('closed')) return 'closed';
  if (results.includes('no_agent')) return 'no_agent';
  if (results.includes('failed')) return 'failed';
  if (results.includes('open_chat')) return 'open_chat';
  if (results.includes('sent')) return 'sent';
  return 'other';
}

function nextEmployerIndex(messages, from) {
  for (let i = from + 1; i < messages.length; i++) {
    if (messages[i].speaker === 'User') return i;
  }
  return messages.length;
}

function employerTextAt(c, index) {
  if (index < 0 || !c.messages[index]) return '';
  if (c.messages[index].speaker === 'User') return c.messages[index].text || '';
  for (let i = index; i >= 0; i--) {
    if (c.messages[i].speaker === 'User') return c.messages[i].text || '';
  }
  return c.messages[index].text || '';
}

function prevEmployerTexts(messages, index, n = 2) {
  const out = [];
  const start = Math.min(Number(index) || 0, messages.length) - 1;
  for (let i = start; i >= 0 && out.length < n; i--) {
    if (messages[i] && messages[i].speaker === 'User') out.push(messages[i].text || '');
  }
  return out;
}

function lastBotBefore(messages, index) {
  const start = Math.min(Number(index) || 0, messages.length) - 1;
  for (let i = start; i >= 0; i--) {
    if (messages[i] && messages[i].speaker === 'Bot') return messages[i];
  }
  return null;
}

function lastBotIndex(messages, index) {
  const start = Math.min(Number(index) || 0, messages.length) - 1;
  for (let i = start; i >= 0; i--) {
    if (messages[i] && messages[i].speaker === 'Bot') return i;
  }
  return -1;
}

function lastUserIndex(messages, index) {
  const start = Math.min(Number(index) || 0, messages.length) - 1;
  for (let i = start; i >= 0; i--) {
    if (messages[i] && messages[i].speaker === 'User') return i;
  }
  return -1;
}

function botsAfter(messages, index) {
  return messages.slice(index + 1, nextEmployerIndex(messages, index)).filter((m) => m.speaker === 'Bot');
}

function botsRightAfter(messages, index) {
  const out = [];
  for (let i = index + 1; i < messages.length; i++) {
    const speaker = messages[i].speaker;
    if (speaker === 'User' || speaker === 'Platform') break;
    if (speaker === 'Bot') out.push(messages[i]);
  }
  return out;
}

function queriesInTurn(c, index) {
  return (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query' && call.messageIndex === index);
}

function lookupIntentOf(call) {
  if (call && call.intent) return String(call.intent).toUpperCase();
  const blob = `${(call && call.input) || ''} ${(call && call.output) || ''}`;
  const match = blob.match(/"intent"\s*:\s*"([A-Z_]+)"/i);
  return match ? match[1].toUpperCase() : null;
}

function lastLookupIntent(c, messageIndex) {
  const calls = (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query');
  const atOrBefore = Number.isFinite(messageIndex)
    ? calls.filter((call) => call.messageIndex <= messageIndex)
    : calls;
  const lastCall = (atOrBefore.length ? atOrBefore : calls).at(-1);
  if (lastCall) return lookupIntentOf(lastCall);
  const turns = c.turns || [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const tools = (turns[i].tools || []).filter((x) => x.tool === 'apna_chat_query');
    for (let j = tools.length - 1; j >= 0; j--) {
      const intent = lookupIntentOf(tools[j]);
      if (intent) return intent;
    }
  }
  return null;
}

function isStepBackBot(text) {
  return HANDOFF_REASON_RES.whichJobQuestion.test(text || '') || BOT_LINES.handoff.test(text || '');
}

function reasonFromContext(prevBotText, lastIntent) {
  const text = prevBotText || '';
  const fromLookup = HANDOFF_REASON_RES.followUpLookupIntent[lastIntent] || null;
  if (HANDOFF_REASON_RES.followUpJobReview.test(text) || fromLookup === 'job_review') return 'job_review';
  if (BOT_LINES.jobTips.test(text) || HANDOFF_REASON_RES.followUpCandidates.test(text) || fromLookup === 'candidates') {
    return 'candidates';
  }
  if (HANDOFF_REASON_RES.followUpVerification.test(text) || fromLookup === 'verification') return 'verification';
  if (HANDOFF_REASON_RES.followUpRefund.test(text)) return 'refund_payment';
  if (HANDOFF_REASON_RES.followUpPlans.test(text) || fromLookup === 'plans') return 'plans';
  if (HANDOFF_REASON_RES.followUpAccount.test(text)) return 'account';
  if (HANDOFF_REASON_RES.followUpNotWorking.test(text)) return 'not_working';
  return null;
}

function isAllCaps(text) {
  const letters = String(text || '').replace(/[^A-Za-z]/g, '');
  return letters.length >= 12 && String(text || '').trim().split(/\s+/).length >= 3 && letters === letters.toUpperCase();
}

function angerMatch(text, prevEmployer) {
  const blob = [text, ...prevEmployer].filter(Boolean);
  if (blob.some((t) => frustrationWords(t).length)) return true;
  if (HANDOFF_REASON_RES.angerPunctuation.test(text || '')) return true;
  if (isAllCaps(text)) return true;
  return false;
}

function lookupError(calls) {
  return calls.some((call) => HANDOFF_REASON_RES.lookupError.test(String(call.output || ''))
    || call.error);
}

function snapshotAt(c, messageIndex, textOverride) {
  const prevBot = lastBotBefore(c.messages, messageIndex);
  return {
    text: textOverride !== undefined ? textOverride : employerTextAt(c, messageIndex),
    prevEmployer: prevEmployerTexts(c.messages, messageIndex, 2),
    prevBot,
    prevBotText: prevBot ? prevBot.text || '' : '',
    botText: botsAfter(c.messages, messageIndex).map((m) => m.text || '').join('\n'),
    queries: queriesInTurn(c, messageIndex),
  };
}

function reasonFromMessage({ text, prevEmployer, prevBotText, botText, queries }) {
  if (angerMatch(text, prevEmployer)) return 'anger';
  if (HANDOFF_REASON_RES.refundPayment.test(text) || HANDOFF_REASON_RES.txnConnect.test(botText)) return 'refund_payment';
  if (HANDOFF_REASON_RES.askedForPerson.test(text) && !HANDOFF_REASON_RES.candidateWords.test(text)) return 'asked_for_person';
  if (HANDOFF_REASON_RES.reviewDelayed.test(botText)) return 'job_review';
  if (((BOT_LINES.supportOffer.test(prevBotText) || HANDOFF_REASON_RES.connectSupport.test(prevBotText)) && SALES_YES.test(text))
    || HANDOFF_REASON_RES.fallbackIn.test(botText)
    || lookupError(queries)) return 'bot_no_answer';
  const reviewOrCandidate = HANDOFF_REASON_RES.jobReviewText.test(text) || HANDOFF_REASON_RES.candidateWords.test(text);
  if (!reviewOrCandidate && (HANDOFF_REASON_RES.answerNotHelp.test(text) || HANDOFF_REASON_RES.stillSameAgain.test(text))) {
    return 'answer_not_help';
  }
  if (HANDOFF_REASON_RES.account.test(text)) return 'account';
  if (HANDOFF_REASON_RES.verification.test(text)) return 'verification';
  if (HANDOFF_REASON_RES.jobReviewText.test(text)
    || (HANDOFF_REASON_RES.jobReviewBot.test(prevBotText) && HANDOFF_REASON_RES.jobReviewFollowup.test(text))) return 'job_review';
  if (HANDOFF_REASON_RES.candidateWords.test(text) || BOT_LINES.jobTips.test(prevBotText)) return 'candidates';
  if (HANDOFF_REASON_RES.attachedFile.test(text)) return 'file';
  if (HANDOFF_REASON_RES.notWorking.test(text) || HANDOFF_REASON_RES.activateDatabase.test(text)
    || queries.some((call) => /activat/i.test(String(call.input || '')) && /apnaDatabase|apna_database|database/i.test(String(call.input || '')))) {
    return 'not_working';
  }
  if (HANDOFF_REASON_RES.plans.test(text)) return 'plans';
  return 'not_clear';
}

function evalRequestFor(c, req, prior = []) {
  if (req.source === 'session_only') return null;
  const evalReqs = (c.evalHandoffRequests || []).filter(Boolean);
  if (req.source === 'csat_no') {
    const evalCsat = evalReqs.filter((r) => {
      const src = String(r.source || '').toLowerCase();
      return src === 'csat_no' || src === 'platform_csat_no' || src.includes('csat');
    });
    return evalCsat[prior.filter((p) => p.source === 'csat_no').length] || null;
  }
  const idx = req.messageIndex;
  if (!Number.isInteger(idx) || idx < 0 || idx >= (c.messages || []).length) return null;
  const turn = turnForUserMessage(c, idx)?.no;
  if (turn == null) return null;
  return evalReqs.find((r) => Number(r.turn) === Number(turn)) || null;
}

const TOPIC_KEYS = new Set([
  'job_review', 'refund_payment', 'verification', 'candidates', 'plans', 'account', 'not_working', 'file',
]);

const INTENT_TO_TOPIC = {
  job_status: 'job_review',
  job_not_live_payment: 'job_review',
  refund: 'refund_payment',
  payment_failed: 'refund_payment',
  invoice_gst: 'refund_payment',
  verification_documents: 'verification',
  kyc_otp: 'verification',
  applications_or_performance: 'candidates',
  database_unlock: 'candidates',
  plans_pricing: 'plans',
  credits_balance: 'plans',
  account_or_profile: 'account',
  account_suspended: 'account',
  job_posting: 'job_posting',
  job_edit_or_manage: 'job_posting',
};

function topicLabel(key) {
  if (!key) return 'Other';
  return HANDOFF_TOPIC_LABEL[key] || HANDOFF_TOPIC_LABEL[String(key).toLowerCase().replace(/\s+/g, '_')] || 'Other';
}

function topicKeyFromEmployerText(text) {
  if (!text) return null;
  if (HANDOFF_REASON_RES.refundPayment.test(text)) return 'refund_payment';
  if (HANDOFF_REASON_RES.account.test(text)) return 'account';
  if (HANDOFF_REASON_RES.verification.test(text)) return 'verification';
  if (HANDOFF_REASON_RES.jobReviewText.test(text)) return 'job_review';
  if (HANDOFF_REASON_RES.jobReviewFollowup.test(text) && /live|review|post|activat/i.test(text)) return 'job_review';
  if (HANDOFF_REASON_RES.candidateWords.test(text)) return 'candidates';
  if (HANDOFF_REASON_RES.attachedFile.test(text)) return 'file';
  if (HANDOFF_REASON_RES.notWorking.test(text) || HANDOFF_REASON_RES.activateDatabase.test(text)) return 'not_working';
  if (HANDOFF_REASON_RES.plans.test(text)) return 'plans';
  return null;
}

function topicFromConversation(c, req) {
  const own = topicKeyFromEmployerText(req.employerText || '');
  if (own) return own;
  for (const text of prevEmployerTexts(c.messages, req.messageIndex, 2)) {
    const key = topicKeyFromEmployerText(text);
    if (key) return key;
  }
  const ctx = reasonFromContext(
    lastBotBefore(c.messages, req.messageIndex)?.text || '',
    lastLookupIntent(c, req.messageIndex),
  );
  return TOPIC_KEYS.has(ctx) ? ctx : null;
}

function resolveTopic(c, req, evalReq) {
  const raw = evalReq && evalReq.topic;
  if (raw) {
    const key = String(raw).trim();
    if (key && key.toLowerCase() !== 'other') {
      const label = topicLabel(key);
      if (label !== 'Other') return { topic: label, source: 'evaluator' };
    }
  }
  if (req.trigger === 'bot_rule') {
    const label = topicLabel(req.reason);
    return { topic: label, source: label === 'Other' ? 'none' : 'conversation' };
  }
  const fromConv = topicFromConversation(c, req);
  if (fromConv) return { topic: topicLabel(fromConv), source: 'conversation' };
  const fromIntent = INTENT_TO_TOPIC[String(c.primaryIntent || '').toLowerCase()];
  if (fromIntent) return { topic: topicLabel(fromIntent), source: 'intent' };
  const unstated = req.trigger === 'asked_for_person' || req.trigger === 'csat_no'
    || req.trigger === 'csat_followup_yes' || req.trigger === 'anger';
  return { topic: unstated ? 'Not stated' : 'Other', source: 'none' };
}

export function reasonFor(c, req, prior = []) {
  if (req.source === 'csat_no') return 'csat_no';
  if (Number.isInteger(req.messageIndex) && answersCsatNoOffer(c, req.messageIndex)) return 'csat_no';
  const known = evalRequestFor(c, req, prior)?.reason;
  if (known && REASON_KEYS.has(known)) return known;

  const snap = snapshotAt(c, req.messageIndex, req.employerText || '');
  // v135: the call comes on the employer's yes to a support offer, so the reason is in the turn
  // that got the offer (the employer's message before it, and the offer itself).
  if (onOrAfter(c, 'v135') && (BOT_LINES.supportOffer.test(snap.prevBotText) || BOT_LINES.agentAsk.test(snap.prevBotText))) {
    const botAt = lastBotIndex(c.messages, req.messageIndex);
    const priorUser = lastUserIndex(c.messages, botAt);
    if (priorUser >= 0) {
      const offered = reasonFromMessage(snapshotAt(c, priorUser));
      if (offered !== 'not_clear') {
        req.fromContext = true;
        return offered;
      }
    }
  }
  const direct = reasonFromMessage(snap);
  if (direct !== 'not_clear') return direct;

  if (isStepBackBot(snap.prevBotText)) {
    const botAt = lastBotIndex(c.messages, req.messageIndex);
    const priorUser = lastUserIndex(c.messages, botAt);
    if (priorUser >= 0) {
      const stepped = reasonFromMessage(snapshotAt(c, priorUser));
      if (stepped !== 'not_clear') {
        req.fromContext = true;
        return stepped;
      }
    }
    const prevReq = prior[prior.length - 1];
    if (prevReq && prevReq.reason && prevReq.reason !== 'not_clear') {
      req.fromContext = true;
      return prevReq.reason;
    }
  }

  const fromContext = reasonFromContext(snap.prevBotText, lastLookupIntent(c, req.messageIndex));
  if (fromContext) {
    req.fromContext = true;
    return fromContext;
  }
  return 'not_clear';
}

const NOT_HAPPENED_FROM_RESULT = {
  support_closed: 'support_closed',
  no_agent: 'no_agent_in_hours',
  freshchat_failed: 'freshchat_failed',
  employer_left: 'closed_before_agent',
  not_sent: 'notice_not_accepted',
  open_chat: 'open_chat',
  waiting: 'still_waiting',
  other: 'other',
};

const TRIGGER_FROM_REASON = {
  asked_for_person: 'asked_for_person',
  csat_no: 'csat_no',
  anger: 'anger',
  bot_no_answer: 'bot_no_answer',
  answer_not_help: 'answer_not_help',
  not_clear: 'not_clear',
};

const OOO_EVAL_MAP = {
  correct: 'correct',
  raw_platform_text: 'raw_platform_text',
  wrong_language: 'wrong_language',
  offline_instead_of_hours: 'other_reply',
  missing: 'missing_message',
  join_line_instead: 'join_line_instead',
};

const OOO_WORST = [
  'missing_message', 'ooo_message_without_call', 'join_line_instead', 'raw_platform_text',
  'offered_support_out_of_hours', 'wrong_language', 'other_reply', 'correct',
];

const MISSED_ALERTS = [
  'Request for a human was not handed off',
  'Not passed to support',
  'Yes to the CSAT offer not handed off',
  'Delayed review not handed off',
  'File with a job under review not handed off',
];

function resultOf(toolResult, session) {
  if (toolResult === 'closed') return 'support_closed';
  if (toolResult === 'failed') return 'freshchat_failed';
  if (toolResult === 'no_agent') return 'no_agent';
  if (toolResult === 'open_chat') return 'open_chat';
  if (toolResult === 'other') return 'other';
  if (toolResult === 'sent' || toolResult === null) {
    if (session) {
      const joined = !!(session.humanActiveAt || session.agentMessages > 0 || session.outcome === 'resolved');
      if (joined) return 'agent_joined';
      if (session.outcome === 'failed') return 'freshchat_failed';
      if (session.outcome === 'timed_out') return 'no_agent';
      if (session.outcome === 'closed') return 'employer_left';
      return 'waiting';
    }
    if (toolResult === 'sent') return 'not_sent';
  }
  return 'other';
}

function botRequestsFromRaw(c) {
  const groups = new Map();
  for (const call of (c.toolCalls || []).filter((x) => x.tool === 'agent_handoff')) {
    const key = call.messageIndex;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(call);
  }
  return [...groups.entries()].map(([messageIndex, calls]) => ({
    messageIndex,
    source: 'bot',
    calls,
    toolResult: toolResultOf(calls),
    latencyMs: calls.map((call) => Number(call.latencyMs)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0) || null,
  }));
}

function botRequestsFromTurns(c) {
  const seen = new Set();
  const out = [];
  c.messages.forEach((m, i) => {
    if (m.speaker !== 'User') return;
    const turn = turnForUserMessage(c, i);
    if (!turn?.tools.some((t) => t.tool === 'agent_handoff') || seen.has(i)) return;
    seen.add(i);
    out.push({
      messageIndex: i,
      source: 'bot',
      calls: turn.tools.filter((t) => t.tool === 'agent_handoff'),
      toolResult: 'sent',
      latencyMs: null,
    });
  });
  return out;
}

// The follow-up that belongs to one platform CSAT answer. Null when this No used the older
// "Sorry about that. Let me connect you..." path, which has no follow-up lines.
export function followupForAnswer(c, fromIndex) {
  const events = c.platformEvents || [];
  const nextQ = events.find((e) => e.kind === 'csat_asked' && e.index > fromIndex);
  const limit = nextQ ? nextQ.index : Infinity;
  const asked = events.find((e) => e.kind === 'csat_followup_asked' && e.index > fromIndex && e.index < limit);
  if (!asked) return null;
  const answer = events.find((e) => e.kind === 'csat_followup_answer' && e.index > asked.index && e.index < limit);
  return {
    askedIndex: asked.index,
    answer: answer ? answer.answer : null,
    answerIndex: answer ? answer.index : null,
  };
}

function chatHasOpenConversation(c) {
  const inMessages = (c.messages || []).some((m) => PLATFORM_LINES.openChat.test(m.text || ''));
  const inCalls = (c.toolCalls || []).some((call) => PLATFORM_LINES.openChat.test(call.output || ''));
  return inMessages || inCalls;
}

function closedAfter(c, from, until) {
  return (c.platformEvents || []).some((e) => e.kind === 'closed_after_csat' && e.index > from && e.index < until)
    || (c.messages || []).slice(from + 1, until).some((m) => {
      if (m.speaker !== 'Bot' && m.speaker !== 'Platform') return false;
      const text = m.text || '';
      return PLATFORM_LINES.closedAfterCsat.test(text) || BOT_LINES.supportClosed.test(text);
    });
}

// True when the employer message at `index` answers the platform's CSAT No offer
// ("Sorry about that. Would you like me to connect you with our support team?").
export function answersCsatNoOffer(c, index) {
  const messages = c.messages || [];
  for (let j = Math.min(Number(index), messages.length) - 1; j >= 0; j--) {
    const m = messages[j];
    if (m.kind === 'csat_no_offer') return true;
    if (m.speaker === 'User' || m.speaker === 'Bot') return false;
  }
  return false;
}

function csatNoOfferedAfter(c, index) {
  const messages = c.messages || [];
  const until = nextEmployerIndex(messages, index);
  return messages.slice(index + 1, until).some((m) => m.kind === 'csat_no_offer');
}

function csatNoRequests(c) {
  const out = [];
  for (const ev of c.platformEvents || []) {
    if (ev.kind !== 'csat_answer' || ev.answer !== 'no') continue;
    // Send message flow: the platform only offers support; any handoff is the bot's own call.
    if (csatNoOfferedAfter(c, ev.index)) continue;
    const follow = followupForAnswer(c, ev.index);
    if (follow) {
      // New flow: only Yes is a handoff. No, and no answer, decline the handoff.
      if (follow.answer !== 'yes' || !Number.isInteger(follow.answerIndex)) continue;
      const until = nextEmployerIndex(c.messages, follow.answerIndex);
      const hasCall = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff'
        && call.messageIndex >= follow.answerIndex && call.messageIndex < until);
      if (hasCall) continue;
      const closed = closedAfter(c, follow.answerIndex, until);
      out.push({
        messageIndex: follow.answerIndex,
        source: 'csat_no',
        followupYes: true,
        openChat: !closed && chatHasOpenConversation(c),
        calls: [],
        toolResult: closed ? 'closed' : 'sent',
        latencyMs: null,
      });
      continue;
    }
    const until = nextEmployerIndex(c.messages, ev.index);
    const hasCall = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff'
      && call.messageIndex >= ev.index && call.messageIndex < until);
    if (hasCall) continue;
    out.push({
      messageIndex: ev.index,
      source: 'csat_no',
      calls: [],
      toolResult: closedAfter(c, ev.index, until) ? 'closed' : 'sent',
      latencyMs: null,
    });
  }
  return out;
}

function isAfterOwnCsat(c, raw) {
  if (raw.source === 'csat_no') return false;
  const prevBot = lastBotBefore(c.messages, raw.messageIndex);
  if (prevBot && BOT_LINES.resolveQuestion.test(prevBot.text || '')) return true;
  return (c.resolveAnswers || []).some((a) => a.answer === 'no' && a.index === raw.messageIndex);
}

function tagList(turn) {
  return (turn && turn.tags ? turn.tags : []).map((t) => String(t).toUpperCase());
}

function messageIndexForTurn(c, turn) {
  const msgs = c.messages || [];
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].speaker !== 'User') continue;
    const t = turnForUserMessage(c, i);
    if (t && (t === turn || t.no === turn.no)) return i;
  }
  return -1;
}

function callAtIndex(c, index) {
  return (c.toolCalls || []).some((call) => call.tool === 'agent_handoff' && call.messageIndex === index);
}

function neededFor(c, req, evalReq) {
  if (evalReq && evalReq.needed !== undefined && evalReq.needed !== null && evalReq.needed !== '') {
    const v = evalReq.needed;
    if (v === true || v === 'yes' || v === 'true') return true;
    if (v === false || v === 'no' || v === 'false') return false;
  }
  const turn = Number.isInteger(req.messageIndex) ? turnForUserMessage(c, req.messageIndex) : null;
  if (turn && tagList(turn).includes('UNNEEDED_HANDOFF')) return false;
  return true;
}

function oooHandlingFor(c, req, evalReq) {
  if (req.source !== 'bot' || req.notHappenedReason !== 'support_closed') return null;
  const evalOoo = evalReq && evalReq.ooo_message;
  if (evalOoo) return OOO_EVAL_MAP[evalOoo] || (OOO_WORST.includes(evalOoo) ? evalOoo : 'other_reply');
  const bots = botsRightAfter(c.messages, req.messageIndex);
  if (!bots.length) return 'missing_message';
  if (bots.some((m) => BOT_LINES.hold.test(m.text || '') || BOT_LINES.holdLong.test(m.text || ''))) return 'join_line_instead';
  if (bots.some((m) => PLATFORM_LINES.closedAfterCsat.test(m.text || ''))) return 'raw_platform_text';
  const closed = bots.find((m) => BOT_LINES.supportClosed.test(m.text || ''));
  if (closed) {
    const prev = lastBotBefore(c.messages, req.messageIndex);
    return closedMessageLanguageOk(req.employerText, closed.text, prev && prev.text) ? 'correct' : 'wrong_language';
  }
  return 'other_reply';
}

function finishRequest(c, raw, session, no, prior = []) {
  const employerText = employerTextAt(c, raw.messageIndex);
  const prevEmployer = prevEmployerTexts(c.messages, raw.messageIndex, 2);
  const req = {
    no,
    conversationId: c.id,
    messageIndex: raw.messageIndex,
    source: raw.source,
    employerText,
    reason: null,
    reasonLabel: null,
    topic: null,
    fromContext: false,
    afterOwnCsat: isAfterOwnCsat(c, raw),
    anger: angerMatch(employerText, prevEmployer),
    toolResult: raw.toolResult,
    result: resultOf(raw.toolResult, session),
    session: session || null,
    waitSeconds: session && session.firstReplySeconds !== null && session.firstReplySeconds !== undefined
      ? session.firstReplySeconds
      : (Number.isFinite(raw.latencyMs) ? Math.round(raw.latencyMs / 1000) : null),
    agents: session ? session.agents : [],
  };
  const evalReq = evalRequestFor(c, req, prior);
  if (evalReq && evalReq.anger) req.anger = true;
  if (evalReq && evalReq.after_own_csat) req.afterOwnCsat = true;
  req.reason = reasonFor(c, req, prior);
  req.reasonLabel = (HANDOFF_REASONS.find((r) => r.key === req.reason) || {}).label || req.reason;
  if (raw.openChat && !sessionAgentJoined(session) && (req.result === 'not_sent' || req.result === 'other')) {
    req.result = 'open_chat';
  }
  req.trigger = raw.followupYes ? 'csat_followup_yes' : (TRIGGER_FROM_REASON[req.reason] || 'bot_rule');
  const topic = resolveTopic(c, req, evalReq);
  req.topic = topic.topic;
  req.topicSource = topic.source;
  req.happened = !!(session && (session.humanActiveAt || session.agentMessages > 0 || session.outcome === 'resolved'))
    || req.result === 'agent_joined';
  req.notHappenedReason = (req.happened || req.result === 'agent_joined')
    ? null
    : (NOT_HAPPENED_FROM_RESULT[req.result] || 'other');
  req.needed = neededFor(c, req, evalReq);
  req.oooHandling = oooHandlingFor(c, req, evalReq);
  return req;
}

function sessionAgentJoined(session) {
  return !!(session && (session.humanActiveAt || session.agentMessages > 0 || session.outcome === 'resolved'));
}

function nextUnusedSession(sessions, used) {
  const i = sessions.findIndex((_, idx) => !used.has(idx));
  return i < 0 ? { i: -1, session: null } : { i, session: sessions[i] };
}

export function handoffRequests(c) {
  const rawCalls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff');
  const bots = rawCalls.length ? botRequestsFromRaw(c) : botRequestsFromTurns(c);
  const raw = [...bots, ...csatNoRequests(c)].sort((a, b) => a.messageIndex - b.messageIndex);
  const sessions = [...(c.agentSessions || [])];
  const used = new Set();
  const paired = raw.map((req) => {
    const next = nextUnusedSession(sessions, used);
    if (req.toolResult === 'failed') {
      const s = next.session;
      if (s && s.outcome === 'failed' && !sessionAgentJoined(s)) {
        used.add(next.i);
        return { raw: req, session: s };
      }
      return { raw: req, session: null };
    }
    if (req.toolResult !== 'sent') return { raw: req, session: null };
    if (next.session) used.add(next.i);
    return { raw: req, session: next.session };
  });
  sessions.forEach((session, i) => {
    if (used.has(i)) return;
    paired.push({
      raw: {
        messageIndex: c.messages.length + i,
        source: 'session_only',
        calls: [],
        toolResult: null,
        latencyMs: null,
      },
      session,
    });
  });
  paired.sort((a, b) => a.raw.messageIndex - b.raw.messageIndex);
  const out = [];
  paired.forEach((p, i) => {
    out.push(finishRequest(c, p.raw, p.session, i + 1, out));
  });
  return out;
}

export function deriveHandoffStatus(c, fallback) {
  const reqs = c.handoffRequests || [];
  if (reqs.some((r) => r.result === 'agent_joined') || (!reqs.length && fallback.agentJoined)) {
    return { status: 'agent_joined' };
  }
  if (reqs.length && reqs.every((r) => r.result === 'support_closed')) return { status: 'support_closed' };
  if (reqs.length) return { status: 'requested' };
  if (c.handoff && (fallback.supportClosedOutput || fallback.closedLine || c.outcome === 'handoff_closed_hours')) {
    return { status: 'support_closed' };
  }
  if (c.handoff) return { status: 'requested' };
  if (fallback.lineHandoff) return { status: 'said_only' };
  return { status: 'none' };
}

function missedTurnsOf(c) {
  const listed = Array.isArray(c.missedHandoffs) ? c.missedHandoffs : [];
  if (listed.length) return listed.map((x) => ({ turn: x.turn, ooo: !!x.ooo }));
  const fromTags = [];
  for (const turn of c.turns || []) {
    if (!tagList(turn).includes('MISSED_HANDOFF')) continue;
    const idx = messageIndexForTurn(c, turn);
    if (idx >= 0 && callAtIndex(c, idx)) continue;
    fromTags.push({ turn: turn.no, ooo: false });
  }
  if (c.hasEval) return fromTags;
  const alerts = c.alerts || [];
  return MISSED_ALERTS.filter((a) => alerts.includes(a)).map(() => ({ turn: null, ooo: false }));
}

function saidOnlyOf(c) {
  if (c.handoffStatus === 'said_only') return true;
  return (c.turns || []).some((turn) => {
    if (!tagList(turn).includes('CONNECT_WITHOUT_HANDOFF')) return false;
    const idx = messageIndexForTurn(c, turn);
    const rawCall = idx >= 0 && callAtIndex(c, idx);
    const turnCall = (turn.tools || []).some((t) => t.tool === 'agent_handoff');
    return !rawCall && !turnCall;
  });
}

function oooWithoutCallOf(c) {
  const found = [];
  const msgs = c.messages || [];
  msgs.forEach((m, i) => {
    if (m.speaker !== 'Bot' || !BOT_LINES.supportClosed.test(m.text || '')) return;
    const userIdx = lastUserIndex(msgs, i);
    const from = userIdx >= 0 ? userIdx : 0;
    const until = nextEmployerIndex(msgs, from);
    const hasCall = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff'
      && call.messageIndex >= from && call.messageIndex < until);
    if (!hasCall) found.push('ooo_message_without_call');
  });
  return found;
}

function oooOffersOf(c) {
  const out = [];
  for (const turn of c.turns || []) {
    if (!tagList(turn).includes('AFTER_HOURS_WRONG')) continue;
    if (BOT_LINES.supportClosed.test(turn.botOutput || '')) continue;
    const offer = turn.ooo_offer || turn.oooOffer;
    out.push(offer ? (OOO_EVAL_MAP[offer] || offer) : 'offered_support_out_of_hours');
  }
  return out;
}

function worstOoo(values) {
  const set = new Set(values.filter(Boolean));
  return OOO_WORST.find((k) => set.has(k)) || null;
}

// A declined follow-up (No, or no answer) is not a missed handoff. Tags on that question stay out of Needed.
function declineBoundary(c) {
  const events = c.platformEvents || [];
  const nos = events.filter((e) => e.kind === 'csat_answer' && e.answer === 'no');
  let boundary = null;
  for (const ev of nos) {
    const follow = followupForAnswer(c, ev.index);
    if (!follow) continue;
    if (follow.answer === 'yes') return null;
    if (boundary === null || follow.askedIndex < boundary) boundary = follow.askedIndex;
  }
  return boundary;
}

function turnIndex(c, turnNo) {
  const turn = (c.turns || []).find((item) => item.no === turnNo);
  if (!turn) return -1;
  return messageIndexForTurn(c, turn);
}

export function buildDisposition(c) {
  const reqs = c.handoffRequests || [];
  const boundary = declineBoundary(c);
  let missedTurns = missedTurnsOf(c);
  if (boundary !== null) {
    missedTurns = missedTurns.filter((turn) => {
      if (turn.turn == null) return true;
      const idx = turnIndex(c, turn.turn);
      return idx < 0 || idx < boundary;
    });
  }
  const saidOnly = saidOnlyOf(c);
  let requested;
  if (reqs.some((r) => r.source === 'bot')) requested = 'bot';
  else if (reqs.some((r) => r.source === 'csat_no')) requested = 'platform_csat_no';
  else if (reqs.some((r) => r.source === 'session_only')) requested = 'session_only';
  else if (saidOnly) requested = 'said_connecting_only';
  else if (missedTurns.length) requested = 'needed_not_requested';
  else requested = 'not_needed';

  const agentRequestCat = !c.hasEval && !!(c.audit && c.audit.agent_request);
  let needed;
  if (reqs.some((r) => r.trigger === 'asked_for_person' || r.trigger === 'csat_no' || r.trigger === 'csat_followup_yes') || agentRequestCat) {
    needed = 'employer_asked';
  } else if (reqs.some((r) => r.needed) || missedTurns.length || saidOnly) {
    needed = 'rule_required';
  } else {
    needed = 'not_needed';
  }

  const happened = reqs.some((r) => r.happened) || (!reqs.length && c.handoffStatus === 'agent_joined');
  const whyRequested = reqs.map((r) => ({ topic: r.topic, trigger: r.trigger, anger: !!r.anger }));
  let notHappenedReason = null;
  if (!happened) {
    if (requested === 'needed_not_requested') notHappenedReason = 'needed_not_requested';
    else if (requested === 'said_connecting_only') notHappenedReason = 'said_connecting_only';
    else if (reqs.length) notHappenedReason = reqs[reqs.length - 1].notHappenedReason;
    else if (needed !== 'not_needed') notHappenedReason = 'needed_not_requested';
  }

  const oooFromReqs = reqs.filter((r) => r.source === 'bot').map((r) => r.oooHandling);
  const oooGuessed = oooWithoutCallOf(c);
  const oooOffers = oooOffersOf(c);
  const oooHandling = worstOoo([...oooFromReqs, ...oooGuessed, ...oooOffers]);
  const neededWhileClosed = reqs.some((r) => r.notHappenedReason === 'support_closed')
    || oooGuessed.length > 0
    || oooOffers.length > 0;

  return {
    needed,
    requested,
    happened,
    whyRequested,
    notHappenedReason,
    oooHandling,
    neededWhileClosed,
    unneededRequests: reqs.filter((r) => r.needed === false).length,
    missedCount: missedTurns.length,
    missedTurns,
  };
}

export function outcomeLabel(c) {
  if (c && c.disposition && c.disposition.happened) return 'Agent joined';
  if (!c || !c.hasEval) return 'Not evaluated';
  const outcome = String(c.outcome || '').toLowerCase();
  if (outcome === 'resolved') return 'Resolved by bot';
  if (outcome === 'partially_resolved') return 'Partly resolved by bot';
  if (outcome === 'no_query') return 'No query';
  if (outcome === 'unresolved') return 'Not resolved';
  if (outcome === 'handed_off' || outcome === 'handoff_closed_hours') {
    return 'Not resolved: handoff didn\'t happen';
  }
  return 'Not evaluated';
}
