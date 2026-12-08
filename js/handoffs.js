// Handoff requests: every time the bot, a CSAT No, or an agent session asked for support,
// and what happened after that.

import {
  BOT_LINES, SALES_YES, HANDOFF_REASONS, HANDOFF_REASON_RES, HANDOFF_TOPIC_LABEL, PLATFORM_LINES,
} from './config.js';
import { frustrationWords, turnForUserMessage } from './audit.js';

const REASON_KEYS = new Set(HANDOFF_REASONS.map((r) => r.key));

export function classifyToolResult(output) {
  const text = String(output || '').trim();
  if (!text) return 'sent';
  if (/closed right now|reopens at/i.test(text)) return 'closed';
  if (/could not be reached/i.test(text)) return 'no_agent';
  if (/temporarily unavailable/i.test(text)) return 'failed';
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

function topicFor(evalReq, reason) {
  const raw = evalReq && evalReq.topic;
  if (raw) {
    const key = String(raw).trim();
    return HANDOFF_TOPIC_LABEL[key] || HANDOFF_TOPIC_LABEL[key.toLowerCase().replace(/\s+/g, '_')] || 'Other';
  }
  return HANDOFF_TOPIC_LABEL[reason] || 'Other';
}

export function reasonFor(c, req, prior = []) {
  if (req.source === 'csat_no') return 'csat_no';
  const known = evalRequestFor(c, req, prior)?.reason;
  if (known && REASON_KEYS.has(known)) return known;

  const snap = snapshotAt(c, req.messageIndex, req.employerText || '');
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

function resultOf(toolResult, session) {
  if (toolResult === 'closed') return 'support_closed';
  if (toolResult === 'failed') return 'freshchat_failed';
  if (toolResult === 'no_agent') return 'no_agent';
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

function csatNoRequests(c) {
  const out = [];
  for (const ev of c.platformEvents || []) {
    if (ev.kind !== 'csat_answer' || ev.answer !== 'no') continue;
    const until = nextEmployerIndex(c.messages, ev.index);
    const hasCall = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff'
      && call.messageIndex >= ev.index && call.messageIndex < until);
    if (hasCall) continue;
    const closed = (c.platformEvents || []).some((e) => e.kind === 'closed_after_csat' && e.index > ev.index && e.index < until)
      || (c.messages || []).slice(ev.index + 1, until).some((m) => {
        if (m.speaker !== 'Bot' && m.speaker !== 'Platform') return false;
        const text = m.text || '';
        return PLATFORM_LINES.closedAfterCsat.test(text) || BOT_LINES.supportClosed.test(text);
      });
    out.push({
      messageIndex: ev.index,
      source: 'csat_no',
      calls: [],
      toolResult: closed ? 'closed' : 'sent',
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
  req.topic = topicFor(evalReq, req.reason);
  return req;
}

export function handoffRequests(c) {
  const rawCalls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff');
  const bots = rawCalls.length ? botRequestsFromRaw(c) : botRequestsFromTurns(c);
  const raw = [...bots, ...csatNoRequests(c)].sort((a, b) => a.messageIndex - b.messageIndex);
  const sessions = [...(c.agentSessions || [])];
  const used = new Set();
  const paired = raw.map((req) => {
    if (req.toolResult !== 'sent') return { raw: req, session: null };
    const session = sessions.find((s, i) => !used.has(i));
    if (session) used.add(sessions.indexOf(session));
    return { raw: req, session: session || null };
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
