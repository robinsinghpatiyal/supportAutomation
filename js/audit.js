// The audit categories. Each rule returns null (not in the queue) or
// { reasons: [text], alert?: text } where alert marks the part an auditor must check first.

import {
  THRESHOLDS, FRUSTRATION_TERMS, AGENT_REQUEST_TERMS, BOT_LINES, LOOP_TAGS, CATEGORIES,
  ACKNOWLEDGEMENT, NO_REPLY_AFTER_CLOSING, EMOJI_ONLY, GREETING_ONLY, EMPLOYER_HINDI_WORDS, BOT_HINDI_WORDS,
  ATTACHMENT_ONLY, SALES_YES, TEAM_SALUTATION, RULES_LIVE_FROM, PLATFORM_LINES, BOLD_MARKUP,
  FAILURE_TAG_LABEL, plainLabel,
} from './config.js';
import { onOrAfter } from './versions.js';
import { buildDisposition, followupForAnswer } from './handoffs.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function termRegex(terms) {
  const parts = terms.map((t) => {
    if (t instanceof RegExp) return t.source;
    const e = escapeRe(t.toLowerCase()).replace(/\s+/g, '\\s+');
    return /^[\w]+$/.test(t) ? `\\b${e}\\b` : `(?:^|\\W)${e}(?:$|\\W)`;
  });
  return new RegExp(parts.join('|'), 'gi');
}
const FRUSTRATION_RE = termRegex(FRUSTRATION_TERMS);
const AGENT_RE = termRegex(AGENT_REQUEST_TERMS);
const THIRD_PARTY_AGENT = /\b(?:by|from)\s+(?:the\s+|your\s+|an?\s+|apna\s+)?agents?\b|\bagents?\s+(?:said|told|mentioned|called|promised|is calling|was calling|ne)\b|\bagents?\s+to\s+(?:speak|reply|talk|chat|answer)\s+in\b/i;

function matches(re, text) {
  re.lastIndex = 0;
  const found = new Set();
  let m;
  while ((m = re.exec(text)) !== null) {
    found.add(m[0].replace(/^\W+|\W+$/g, '').toLowerCase());
    if (m[0] === '') re.lastIndex++;
  }
  return [...found];
}

// Frustration, abuse, legal or social-media words in a message (the Frustration queue's list)
export function frustrationWords(text) {
  return [...matches(FRUSTRATION_RE, String(text || ''))];
}

const snip = (t, n = 110) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
};

// Character-trigram similarity (Dice), 0 to 1
function normalizeText(t) {
  return String(t || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
function trigrams(t) {
  const s = `  ${t} `;
  const out = new Map();
  for (let i = 0; i < s.length - 2; i++) {
    const g = s.slice(i, i + 3);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}
export function similarity(a, b) {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = trigrams(na);
  const tb = trigrams(nb);
  let inter = 0;
  let total = 0;
  ta.forEach((n, g) => { inter += Math.min(n, tb.get(g) || 0); total += n; });
  tb.forEach((n) => { total += n; });
  return (2 * inter) / total;
}

// Messages after i until the next employer (User) line. Platform events can appear in the
// window; callers should only look for Bot or Agent unless a rule says otherwise.
function repliesAfter(msgs, i) {
  const out = [];
  for (let j = i + 1; j < msgs.length && msgs[j].speaker !== 'User'; j++) out.push({ ...msgs[j], index: j });
  return out;
}

// "ok", "thanks", "resolved": the platform answers these with its own CSAT question, not the bot
const DONE_MESSAGE = /^\s*(?:(?:yes|haan|ha)[,.!\s]*)?(?:(?:my |the )?(?:problem|issue|query) (?:has been |is |got )?(?:resolved|solved|fixed)|resolved|solved|done)[.!\s]*$/i;
const isDoneMessage = (text) => ACKNOWLEDGEMENT.test(text) || NO_REPLY_AFTER_CLOSING.test(text) || DONE_MESSAGE.test(text) || EMOJI_ONLY.test(text);

// The employer's message at index i, and any more they sent straight after it, were all
// acknowledgements, and the next thing in the chat is the platform's CSAT question (v133 and later).
function ackThenPlatformCsat(c, i) {
  let j = i;
  while (j < c.messages.length && c.messages[j].speaker === 'User') {
    if (!isDoneMessage(c.messages[j].text)) return false;
    j++;
  }
  const next = c.messages[j];
  return !!next && next.speaker === 'Platform'
    && (next.kind === 'csat_question' || next.kind === 'csat_asked' || PLATFORM_LINES.csatQuestion.test(next.text));
}

// A handoff call was made before the employer's message at index i and the bot has not spoken since:
// the widget shows its own "Waiting for a support agent" lines, and an agent joined afterwards.
function waitingForJoinedAgent(c, i) {
  const calls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff' && call.messageIndex >= 0 && call.messageIndex < i);
  if (!calls.length) return false;
  const from = Math.max(...calls.map((call) => call.messageIndex));
  if (c.messages.slice(from + 1, i).some((m) => m.speaker === 'Bot')) return false;
  return c.agentJoined === true || (c.humanMessages || []).some((m) => m.speaker === 'Agent');
}

function hasRequestCsat(c, i) {
  const until = (() => {
    for (let j = i + 1; j < c.messages.length; j++) if (c.messages[j].speaker === 'User') return j;
    return c.messages.length;
  })();
  return (c.csatRequests || []).some((call) => call.messageIndex >= i && call.messageIndex < until);
}
const isHandoffMsg = (m) => m.speaker === 'Agent' || (m.speaker === 'Bot' && BOT_LINES.handoff.test(m.text));

// the evaluator's turn that answers the employer's message at transcript index i
export function turnForUserMessage(c, i) {
  if (!Number.isInteger(i) || i < 0 || i >= (c.messages || []).length || !c.messages[i]) return null;
  const userIdx = c.messages.slice(0, i + 1).filter((m) => m.speaker === 'User').length; // 1-based
  const text = normalizeText(c.messages[i].text);
  const numbered = c.turns.find((t) => t.no === userIdx);
  if (numbered && normalizeText(numbered.userInput) === text) return numbered;
  const matching = c.turns.filter((t) => normalizeText(t.userInput) === text);
  return matching.length === 1 ? matching[0] : numbered || matching[0] || null;
}

// Was the chat really handed off after the employer's message at index i?
// With evaluator data, only an agent_handoff call (or an agent's message) counts: a connect line alone is "saidOnly".
// Without it, a connect or support-hours line in the transcript counts.
// nextOnly: only the bot's reply to that message; otherwise anything after it. i = -1 means the whole chat.
function handoffIn(c, i, nextOnly) {
  const msgs = c.messages;
  let end = msgs.length;
  if (nextOnly) { end = i + 1; while (end < msgs.length && msgs[end].speaker !== 'User') end++; }
  const window = msgs.slice(i + 1, end);
  const agentMsg = window.some((m) => m.speaker === 'Agent');
  const line = window.some((m) => m.speaker === 'Bot' && BOT_LINES.handoff.test(m.text));
  const rawHandoffCalls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff');
  const useRawCalls = rawHandoffCalls.length > 0;
  let tool = false;
  if (useRawCalls) {
    tool = rawHandoffCalls.some((call) =>
      i < 0 || (nextOnly ? call.messageIndex === i : call.messageIndex >= i));
  } else {
    msgs.forEach((m, k) => {
      if (m.speaker !== 'User' || k < Math.max(i, 0) || (nextOnly && k !== i)) return;
      const t = turnForUserMessage(c, k);
      if (t && t.tools.some((x) => x.tool === 'agent_handoff')) tool = true;
    });
  }
  const hasToolData = c.turns.length > 0 || (c.toolCalls || []).length > 0;
  const real = agentMsg || tool || (!nextOnly && i < 0 && (c.agentJoined === true || c.agentMessages > 0))
    || (!hasToolData && line);
  return {
    real,
    saidOnly: !real && line,
    tool,
    agent: agentMsg,
    replied: window.some((m) => m.speaker === 'Bot' || m.speaker === 'Agent'),
  };
}

// "31 Oct 2026, 11:02 AM IST" -> epoch ms, or null
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function istToMs(text) {
  const m = String(text || '').match(/(\d{1,2})\s+([a-z]{3})[a-z]*\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!m || !(m[2].toLowerCase() in MONTHS)) return null;
  let hour = Number(m[4]) % 12;
  if (m[6].toLowerCase() === 'pm') hour += 12;
  return Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), hour, Number(m[5])) - 330 * 60000;
}

// When a lookup ran: the backend's own timestamp in its output, else the chat start
function callTimeMs(c, call) {
  const t = String(call.output || '').replace(/\\+"/g, '"').match(/"timestamp"\s*:\s*"(\d{4}-\d{2}-\d{2}T[^"]+?)"/);
  const ms = t ? Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(t[1]) ? t[1] : `${t[1]}Z`) : NaN;
  if (Number.isFinite(ms)) return ms;
  return c.createdAt instanceof Date ? c.createdAt.getTime() : null;
}

// Was a Sales lead (CREATE_LEAD) made for the employer's message at index i, or earlier in the chat?
// Returns null when the export has no tool data to tell.
function leadMadeBy(c, i) {
  const raw = (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query');
  if (raw.length) {
    return raw.some((call) => call.messageIndex <= i && /CREATE_LEAD/.test(String(call.input || '')));
  }
  if (!c.turns.length) return null;
  let made = false;
  c.messages.forEach((m, k) => {
    if (m.speaker !== 'User' || k > i) return;
    const t = turnForUserMessage(c, k);
    if (t && t.tools.some((x) => x.intent === 'CREATE_LEAD')) made = true;
  });
  return made;
}

function handoffTriggers(c) {
  const rawCalls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff');
  if (rawCalls.length) {
    return [...new Set(rawCalls.filter((call) => call.messageIndex >= 0).map((call) => call.messageIndex))];
  }
  const indices = new Set();
  c.messages.forEach((m, i) => {
    if (m.speaker !== 'User') return;
    const turn = turnForUserMessage(c, i);
    if (turn?.tools.some((tool) => tool.tool === 'agent_handoff')) indices.add(i);
  });
  return [...indices];
}

function unresolvedReplyWindow(c, messageIndex) {
  const messages = repliesAfter(c.messages, messageIndex);
  const rawCalls = (c.toolCalls || []).filter((call) =>
    call.tool === 'agent_handoff' && call.messageIndex === messageIndex);
  // BlueMachines raw calls are authoritative when present. Evaluator turns can
  // occasionally attach a later call to an earlier employer message.
  const hasRawHandoffCalls = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff');
  const evaluatorTurn = hasRawHandoffCalls ? null : turnForUserMessage(c, messageIndex);
  const evaluatorCalls = (evaluatorTurn?.tools || []).filter((tool) => tool.tool === 'agent_handoff');
  const calls = rawCalls.length ? rawCalls : evaluatorCalls;
  const agent = messages.some((message) => message.speaker === 'Agent');
  const bot = messages.some((message) => message.speaker === 'Bot');
  const supportClosed = messages.some((message) => message.speaker === 'Bot' && BOT_LINES.supportClosed.test(message.text))
    || calls.some((call) => /closed right now|reopens at|closed hours/i.test(String(call.output || call.result || '')));
  return { calls, agent, bot, supportClosed };
}

function lastBotBefore(messages, index) {
  for (let i = index - 1; i >= 0; i--) {
    if (messages[i].speaker === 'Bot') return messages[i];
  }
  return null;
}

function deduplicateReasons(reasons) {
  const counts = new Map();
  const order = [];
  reasons.forEach((reason) => {
    if (!counts.has(reason)) order.push(reason);
    counts.set(reason, (counts.get(reason) || 0) + 1);
  });
  return order.map((reason) => counts.get(reason) > 1 ? `${reason} (x${counts.get(reason)})` : reason);
}

const EMPLOYER_HINDI_SET = new Set(EMPLOYER_HINDI_WORDS);
const BOT_HINDI_SET = new Set(BOT_HINDI_WORDS);
const wordsIn = (text) => String(text || '').toLowerCase().match(/[a-z]+/g) || [];
const hasDevanagari = (text) => /[ऀ-ॿ]/.test(String(text || ''));
const onlyNumberLinkOrId = (text) => /^\s*(?:\d+|https?:\/\/\S+|www\.\S+|[a-f\d]{12,}|[a-z]*\d[\w-]*)\s*$/i.test(text);
// Same reading as the bot prompt: Devanagari or a clear Hindi word makes an employer message Hinglish
export const employerIsHinglish = (text) => hasDevanagari(text) || wordsIn(text).some((word) => EMPLOYER_HINDI_SET.has(word));
const botIsHinglish = (text) => hasDevanagari(text) || new Set(wordsIn(text).filter((word) => BOT_HINDI_SET.has(word))).size >= 2;
// "ok", "ye", "haan ji", "?", an emoji, a number or an attachment: keeps the language of the bot's previous reply
const isShortReply = (text) => ATTACHMENT_ONLY.test(text) || EMOJI_ONLY.test(text) || wordsIn(text).length <= 2;

// Language of a closed-hours bot line vs the employer message it answers.
// A short employer reply (≤ 2 words) keeps the language of the bot's previous reply.
export function closedMessageLanguageOk(employerText, closedText, previousBotText) {
  const expected = isShortReply(employerText)
    ? (previousBotText ? (botIsHinglish(previousBotText) ? 'hinglish' : 'english') : 'english')
    : (employerIsHinglish(employerText) ? 'hinglish' : 'english');
  const got = botIsHinglish(closedText) ? 'hinglish' : 'english';
  return expected === got;
}
const asksForLanguage = (text) => /\b(hindi|english|angrezi)\b/i.test(String(text || ''));
// Lines that are not the bot answering in a language of its choice
const isAutomaticLine = (text) => BOT_LINES.welcome.test(text) || BOT_LINES.handback.test(text);

function documentSides(out) {
  const sides = [];
  for (const side of ['kyc', 'kyb']) {
    const block = out.match(new RegExp(`"${side}"\\s*:\\s*\\{([^}]*)\\}`));
    if (!block) continue;
    const status = (block[1].match(/"status"\s*:\s*"([^"]+)"/) || [])[1];
    const needs = (block[1].match(/"needs_handoff"\s*:\s*(true|false)/) || [])[1];
    if (status === 'under_review') sides.push({ side, needsHandoff: needs === 'true' });
  }
  return sides;
}

function leadAnywhere(c) {
  if ((c.toolCalls || []).some((call) => call.tool === 'apna_chat_query' && /CREATE_LEAD/.test(String(call.input || '')))) return true;
  return (c.turns || []).some((t) => (t.tools || []).some((x) => x.intent === 'CREATE_LEAD'));
}

function employerAskedSomething(text) {
  const t = String(text || '').trim();
  if (!t || ACKNOWLEDGEMENT.test(t) || SALES_YES.test(t)) return false;
  return /[?]/.test(t) || t.split(/\s+/).length >= 3;
}
// Lines the bot may repeat on purpose (waiting for an agent, support closed, handoff failed)
const isAllowedRepeat = (text) => BOT_LINES.hold.test(text) || BOT_LINES.holdLong.test(text)
  || BOT_LINES.supportClosed.test(text) || BOT_LINES.handoffFailed.test(text) || BOT_LINES.handback.test(text);

const RULES = {
  eval_flagged(c) {
    if (!c.hasEval) return null;
    const low = c.turns.filter((t) => t.score !== null && t.score <= THRESHOLDS.lowScore);
    const lowChat = c.score5 !== null && c.score5 <= THRESHOLDS.lowScore;
    if (!c.flagForReview && !low.length && !lowChat) return null;
    const reasons = [];
    if (c.flagForReview) reasons.push('Evaluator flagged this chat for review.');
    if (lowChat) reasons.push(`Chat score ${c.score5}/5.`);
    low.forEach((t) => reasons.push(`Turn ${t.no} scored ${t.score}/5${t.whatWentWrong ? `: ${snip(t.whatWentWrong, 140)}` : ''}`));
    if (c.failureTags.length) reasons.push(`Tags: ${c.failureTags.map((t) => plainLabel(t, FAILURE_TAG_LABEL)).join(', ')}`);
    return { reasons };
  },

  frustration(c) {
    const reasons = [];
    c.messages.forEach((m) => {
      if (m.speaker !== 'User') return;
      const words = matches(FRUSTRATION_RE, m.text);
      const bangs = /!{2,}|\?{3,}/.test(m.text);
      const letters = m.text.replace(/[^A-Za-z]/g, '');
      const shouting = letters.length >= 10 && m.text.trim().split(/\s+/).length >= 2 && letters === letters.toUpperCase();
      const why = [];
      if (words.length) why.push(`"${words.join('", "')}"`);
      if (bangs) why.push('repeated !! or ???');
      if (shouting) why.push('all caps');
      if (why.length) reasons.push(`${why.join(', ')} in: "${snip(m.text)}"`);
    });
    if (c.sentimentEnd === 'negative') reasons.push('Evaluator rated sentiment at the end as negative.');
    return reasons.length ? { reasons } : null;
  },

  loop(c) {
    const reasons = [];
    const bot = c.messages
      .map((m, index) => ({ ...m, index }))
      .filter((m) => m.speaker === 'Bot' && !BOT_LINES.welcome.test(m.text) && !isAllowedRepeat(m.text) && m.text);
    for (let k = 1; k < bot.length; k++) {
      if (BOT_LINES.closing.test(bot[k - 1].text) && BOT_LINES.closing.test(bot[k].text)) {
        reasons.push('Closing line sent again.');
        continue;
      }
      const s = similarity(bot[k - 1].text, bot[k].text);
      if (s >= THRESHOLDS.loopSimilarity) {
        reasons.push(`Bot replied ${s === 1 ? 'the same' : `${Math.round(s * 100)}% the same`} twice in a row: "${snip(bot[k].text)}"`);
      }
    }
    const tags = c.failureTags.filter((t) => LOOP_TAGS.includes(t));
    if (tags.length) reasons.push(`Evaluator tagged ${tags.map((t) => plainLabel(t, FAILURE_TAG_LABEL)).join(', ')}.`);
    const chk = c.checks && c.checks.no_loop_or_repeat;
    if (chk && chk.result === 'fail') reasons.push(`Loop check failed${chk.evidence ? `: ${snip(chk.evidence, 140)}` : '.'}`);
    return reasons.length ? { reasons } : null;
  },

  agent_request(c) {
    const reasons = [];
    let alert = null;
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'User') return;
      const words = matches(AGENT_RE, String(m.text || '').replace(TEAM_SALUTATION, ''));
      if (!words.length) return;
      // "Salary mentioned by agent", "I want agent to speak in English": not a request for a person
      if (words.every((w) => /^agents?$/i.test(w)) && THIRD_PARTY_AGENT.test(String(m.text || ''))) return;
      const next = handoffIn(c, i, true);
      const later = next.real ? null : handoffIn(c, i, false);
      // A call about plans, prices or offers goes to Sales as a lead, not to support
      const salesLead = !next.real && repliesAfter(c.messages, i)
        .some((reply) => reply.speaker === 'Bot' && BOT_LINES.salesAnswer.test(reply.text));
      // v135: the next reply may ask what it is about, or answer and offer support, before any handoff
      const askedFirst = !next.real && onOrAfter(c, 'v135') && repliesAfter(c.messages, i)
        .some((reply) => reply.speaker === 'Bot' && (BOT_LINES.agentAsk.test(reply.text) || BOT_LINES.supportOffer.test(reply.text)));
      let status;
      if (salesLead) status = 'Sent to the Sales team as a lead (a call about plans)';
      else if (askedFirst) status = 'Asked what it is about or offered support first (v135)';
      else if (next.real) status = 'Handed off in the next reply';
      else if (next.saidOnly) { status = 'The next reply said it would connect, but no handoff was made'; alert = alert || 'Connect line without a real handoff'; }
      else if (later.real) { status = 'Handed off, but not in the next reply'; alert = alert || 'Handoff was delayed'; }
      else { status = 'Never handed off'; alert = alert || 'Request for a human was not handed off'; }
      reasons.push(`Asked: "${snip(m.text)}" (${words.join(', ')}). ${status}.`);
    });
    return reasons.length ? { reasons, alert } : null;
  },

  unresolved(c) {
    const reasons = [];
    let alert = null;
    if (onOrAfter(c, 'v124')) {
      const nos = (c.platformEvents || []).filter((e) => e.kind === 'csat_answer' && e.answer === 'no');
      if (!nos.length) return null;
      nos.forEach((ev) => {
        const follow = followupForAnswer(c, ev.index);
        const prefix = 'Employer answered No to the platform\'s "Was your query resolved?".';
        // V342: the platform offers support ("Would you like me to connect you...") and the bot handles the reply
        const msgs = c.messages || [];
        let offerAt = -1;
        for (let k = ev.index + 1; k < msgs.length; k++) {
          if (msgs[k].kind === 'csat_no_offer') { offerAt = k; break; }
          if (msgs[k].speaker === 'User' && !msgs[k].kind) break;
        }
        if (offerAt >= 0) {
          const replyAt = msgs.findIndex((m, k) => k > offerAt && m.speaker === 'User' && !m.kind);
          const reply = replyAt >= 0 ? String(msgs[replyAt].text || '') : '';
          const called = replyAt >= 0 && (c.toolCalls || []).some((call) => call.tool === 'agent_handoff' && call.messageIndex === replyAt);
          if (replyAt < 0) {
            reasons.push(`${prefix} The platform offered support; the employer did not reply.`);
          } else if (called) {
            reasons.push(`${prefix} The platform offered support; the employer replied and the bot passed it to support.`);
          } else if (/^\s*(no|nahi|nope|no thanks|not now)\b/i.test(reply)) {
            reasons.push(`${prefix} The platform offered support; the employer declined.`);
          } else if (/^\s*(yes|yeah|haan|han|ha|ji|ok|okay|sure|please|connect)\b/i.test(reply) && c.inSupportHours) {
            alert ||= 'Yes to the CSAT offer not handed off';
            reasons.push(`${prefix} The employer said "${snip(reply, 40)}" to the platform's support offer, but the bot did not call agent_handoff.`);
          } else {
            reasons.push(`${prefix} The platform offered support; the employer wrote "${snip(reply, 40)}" and the bot answered it.`);
          }
          if (c.botCsatNoMessage) reasons.push('The No came from a chat where the employer never typed.');
          return;
        }
        if (follow && follow.answer !== 'yes') {
          reasons.push(follow.answer === 'no'
            ? `${prefix} The employer declined a human agent.`
            : `${prefix} The employer did not answer the follow-up about a human agent.`);
          return;
        }
        const req = (c.handoffRequests || []).find((r) => r.source === 'csat_no' && r.messageIndex === ev.index)
          || (c.handoffRequests || []).find((r) => r.source === 'csat_no');
        if (!req) {
          alert ||= 'Not passed to support';
          reasons.push(`${prefix} Not passed to support.`);
        } else if (req.result === 'support_closed') {
          reasons.push(`${prefix} Passed to support, but support was closed.`);
        } else {
          reasons.push(`${prefix} Passed to support.`);
        }
        if (c.botCsatNoMessage) {
          reasons.push('The No came from a chat where the employer never typed.');
        }
      });
      return { reasons, alert };
    }
    const noAnswers = c.resolveAnswers.filter((a) => a.answer === 'no');
    if (noAnswers.length) {
      noAnswers.forEach((answer) => {
        const window = unresolvedReplyWindow(c, answer.index);
        const prefix = `Employer answered "${snip(answer.text, 60)}" to "Did this resolve your query?".`;
        if (window.calls.length || window.agent) {
          const passed = window.supportClosed ? 'Passed to support, but support was closed.' : 'Passed to support.';
          const detail = !window.agent && c.handoffDetail ? ` ${c.handoffDetail}.` : '';
          reasons.push(`${prefix} ${passed}${detail}`);
        } else if (!window.bot && !window.agent) {
          alert ||= 'No reply to the no';
          reasons.push(`${prefix} No reply to the no.`);
        } else {
          alert ||= 'Not passed to support';
          reasons.push(`${prefix} Not passed to support.`);
        }
      });
    } else {
      if (c.resolvedByEmployer === 'no') reasons.push('Evaluator recorded the employer\'s answer to the resolve question as no.');
      if (c.agentCsat === 'no' || c.evalCsat === 'no') reasons.push('CSAT answer was no.');
      if (c.outcome === 'unresolved') reasons.push('Evaluator marked the outcome unresolved.');
      if (!reasons.length) return null;
      const h = handoffIn(c, -1, false);
      if (h.real) {
        reasons.push(c.handoffStatus === 'support_closed' ? 'Passed to support, but support was closed.' : 'Passed to support.');
      } else if (h.saidOnly) {
        alert = 'Not passed to support';
        reasons.push('The bot said it would connect, but no handoff was made.');
      } else {
        alert = 'Not passed to support';
        reasons.push('Not passed to support after it was unresolved.');
      }
    }
    return { reasons, alert };
  },

  early_drop(c) {
    if (!c.engaged || c.botReplies < THRESHOLDS.earlyDropMinBotReplies) return null;
    if (c.userMessages > THRESHOLDS.highVolumeUserMessages) return null;
    if (c.handoff || explicitlyResolved(c) || c.lastSpeaker !== 'Bot') return null;
    const last = [...c.messages].reverse().find((m) => m.speaker === 'Bot');
    // "ok" after an answer, then only "Did this resolve your query?": the employer was done, not dropped
    const lastUser = [...c.messages].reverse().find((m) => m.speaker === 'User');
    const onlyResolveQuestion = last && BOT_LINES.resolveQuestion.test(last.text)
      && last.text.replace(BOT_LINES.resolveQuestion, '').replace(/[\s?.!]/g, '') === '';
    if (onlyResolveQuestion && lastUser && ACKNOWLEDGEMENT.test(lastUser.text)) return null;
    const lastBotOrPlatform = [...c.messages].reverse().find((m) => m.speaker === 'Bot' || m.speaker === 'Platform');
    if (lastBotOrPlatform && (BOT_LINES.closing.test(lastBotOrPlatform.text)
      || PLATFORM_LINES.csatQuestion.test(lastBotOrPlatform.text)
      || lastBotOrPlatform.kind === 'csat_question' || lastBotOrPlatform.kind === 'csat_asked')) {
      return null;
    }
    return { reasons: [`Employer left after ${c.botReplies} bot replies and ${c.userMessages} message(s) of their own, with no resolution or handoff. Last bot reply: "${snip(last && last.text)}"`] };
  },

  high_volume(c) {
    if (c.userMessages <= THRESHOLDS.highVolumeUserMessages) return null;
    if (c.handoff || explicitlyResolved(c)) return null;
    return { reasons: [`Employer sent ${c.userMessages} messages and the chat ended with no resolution and no handoff.`] };
  },

  support_escalation(c, escalations) {
    const e = escalations[c.id];
    if (!e) return null;
    return { reasons: [`${e.source === 'csv' ? 'Listed in the escalations file' : 'Marked by support'}${e.by ? ` (${e.by})` : ''}${e.note ? `: ${e.note}` : '.'}`] };
  },

  flow_checks(c) {
    const reasons = [];
    let alert = null;

    // Every employer message needs a visible reply, an agent response, or a handoff call.
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'User') return;
      const priorBot = lastBotBefore(c.messages, i);
      const allowedAfterClosing = priorBot && BOT_LINES.closing.test(priorBot.text)
        && (NO_REPLY_AFTER_CLOSING.test(m.text) || EMOJI_ONLY.test(m.text));
      const replies = repliesAfter(c.messages, i);
      const handoff = handoffIn(c, i, true);
      if (!allowedAfterClosing && !replies.some((reply) => reply.speaker === 'Bot' || reply.speaker === 'Agent')
        && !handoff.tool && !hasRequestCsat(c, i)
        && !(onOrAfter(c, 'v133') && ackThenPlatformCsat(c, i))
        && !waitingForJoinedAgent(c, i)) {
        reasons.push(`No reply: Employer got no reply after "${snip(m.text)}".`);
        alert ||= 'Employer got no reply';
      }
    });

    // Freshchat can fail a handoff at once (BlueMachines logs failed, then ai_resumed). The bot then
    // gets no result and usually says nothing, so the employer is left with no reply in that turn.
    const log = c.handoffLog || [];
    const outcomes = [];
    log.forEach((event, k) => {
      if (event === 'requested') outcomes.push(log.slice(k + 1).find((next) => next !== 'requested' && next !== 'waiting') || null);
    });
    const handoffCalls = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff');
    const failedSilent = new Set();
    handoffCalls.forEach((call, k) => {
      const failed = handoffCalls.length === outcomes.length ? outcomes[k] === 'failed' : log.includes('failed');
      if (!failed || String(call.output || '').trim() || call.messageIndex < 0 || failedSilent.has(call.messageIndex)) return;
      if (repliesAfter(c.messages, call.messageIndex).some((m) => m.speaker === 'Bot' || m.speaker === 'Agent')) return;
      failedSilent.add(call.messageIndex);
      reasons.push(`No reply after a failed handoff: Freshchat failed the request, the bot got no result and said nothing after "${snip(c.messages[call.messageIndex]?.text)}".`);
      alert ||= 'No reply after a failed handoff';
    });

    // A handoff call that produced no later bot or agent message is a separate operational failure.
    handoffTriggers(c).forEach((i) => {
      const visibleAfter = c.messages.slice(i + 1).some((m) => m.speaker === 'Bot' || m.speaker === 'Agent')
        || (c.humanMessages || []).some((m) => m.speaker === 'Agent');
      if (visibleAfter || failedSilent.has(i)) return;
      const detail = c.handoffDetail ? ` ${c.handoffDetail}.` : '';
      const waited = c.handoffWaitSeconds === null ? '' : ` Waited ${c.handoffWaitSeconds} s.`;
      reasons.push(`No reply after the handoff call.${detail}${waited}`);
      alert = 'No reply after the handoff call';
    });

    if ((c.handoffRequests || []).some((r) => r.notHappenedReason === 'no_agent_in_hours'
      || r.notHappenedReason === 'freshchat_failed'
      || r.notHappenedReason === 'closed_before_agent')) {
      reasons.push(`Handoff requested, no agent joined${c.handoffDetail ? `: ${c.handoffDetail}` : ''}.`);
      alert ||= 'Handoff requested, no agent joined';
    }

    const connectWithoutCall = c.messages.some((m, i) => {
      if (m.speaker !== 'Bot' || !BOT_LINES.handoff.test(m.text)) return false;
      let employerIndex = -1;
      for (let k = i - 1; k >= 0; k--) {
        if (c.messages[k].speaker === 'User') { employerIndex = k; break; }
      }
      return employerIndex >= 0 && handoffIn(c, employerIndex, true).saidOnly;
    });
    if (c.handoffStatus === 'said_only' || connectWithoutCall) {
      reasons.push('Connect line without a real handoff.');
      alert ||= 'Connect line without a real handoff';
    }

    if (!onOrAfter(c, 'v124')) {
      c.messages.forEach((m, i) => {
        if (m.speaker !== 'Bot' || !BOT_LINES.closing.test(m.text)) return;
        const employer = c.messages[i - 1];
        if (employer?.speaker !== 'User' || !ACKNOWLEDGEMENT.test(employer.text)) return;
        let previousBot = null;
        for (let k = i - 2; k >= 0; k--) {
          if (c.messages[k].speaker === 'Bot') { previousBot = c.messages[k]; break; }
        }
        if (previousBot && !BOT_LINES.closing.test(previousBot.text)
          && !BOT_LINES.resolveQuestion.test(previousBot.text) && !BOT_LINES.supportEmail.test(previousBot.text)) {
          reasons.push('Closed without asking: the closing line followed an acknowledgement without a resolve question.');
        }
      });
    }

    // Sales leads: "which plan should I take" makes the lead in the same turn, and a yes to the
    // Sales Team question makes it unless one was made earlier in the chat.
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'User') return;
      const reply = repliesAfter(c.messages, i).find((next) => next.speaker === 'Bot');
      const previous = lastBotBefore(c.messages, i);
      const whichPlan = reply && BOT_LINES.whichPlan.test(reply.text);
      const yesToSales = previous && BOT_LINES.salesOffer.test(previous.text) && SALES_YES.test(m.text);
      if (!whichPlan && !yesToSales) return;
      if (leadMadeBy(c, i) === false) {
        reasons.push(whichPlan
          ? `Which-plan answer with no Sales lead: "${snip(m.text)}"`
          : `Yes to the Sales offer, but no lead was created: "${snip(m.text)}"`);
        alert ||= 'Sales lead missing';
      }
    });

    // A review under way for 30 minutes or more goes to a human, so the 30-minute answer is wrong;
    // a fresher one gets the 30-minute answer, so a handoff for it is wrong. Measured at the lookup's
    // own timestamp (else the chat start, which makes the wait look a little shorter than it was).
    // From v124, KYC/KYB needs_handoff on an under_review side decides instead, when those fields exist.
    const flaggedReplies = new Set();
    const flaggedFresh = new Set();
    (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query').forEach((call) => {
      const out = String(call.output || '').replace(/\\+"/g, '"');
      const reply = repliesAfter(c.messages, call.messageIndex).find((next) => next.speaker === 'Bot');
      if (onOrAfter(c, 'v126') && reply && BOT_LINES.review30.test(reply.text)
        && /"status"\s*:\s*"payment_pending"/.test(out) && !flaggedReplies.has(reply.index)) {
        flaggedReplies.add(reply.index);
        reasons.push(`30-minute answer for a job waiting for a plan (S59 is due): "${snip(reply.text)}"`);
      }
      const sides = documentSides(out);
      if (onOrAfter(c, 'v124') && sides.length) {
        const employerText = String(c.messages[call.messageIndex]?.text || '');
        const askedForHuman = matches(AGENT_RE, employerText.replace(TEAM_SALUTATION, '')).length > 0;
        const handedOff = (c.toolCalls || []).some((h) => h.tool === 'agent_handoff' && h.messageIndex === call.messageIndex)
          || (onOrAfter(c, 'v135') && !!reply && BOT_LINES.reviewDelayed.test(reply.text));
        if (sides.some((s) => s.needsHandoff) && reply && BOT_LINES.review30.test(reply.text) && !flaggedReplies.has(reply.index)) {
          flaggedReplies.add(reply.index);
          reasons.push(`30-minute answer though the document review needs a handoff: "${snip(reply.text)}"`);
          alert ||= 'Delayed review not handed off';
        }
        if (sides.every((s) => !s.needsHandoff) && handedOff && !askedForHuman && !flaggedFresh.has(call.messageIndex)) {
          flaggedFresh.add(call.messageIndex);
          reasons.push('Handoff for a review that does not need a handoff: the 30-minute answer was due.');
          alert ||= 'Fresh review handed off';
        }
        return;
      }
      if (!/"status"\s*:\s*"under_review"/.test(out)) return;
      const since = out.match(/"under_review_since"\s*:\s*"([^"]+)"/);
      const sinceMs = since ? istToMs(since[1]) : null;
      const atMs = callTimeMs(c, call);
      if (sinceMs === null || atMs === null) return;
      const minutes = Math.round((atMs - sinceMs) / 60000);
      if (minutes < 30) {
        const employerText = String(c.messages[call.messageIndex]?.text || '');
        const handedOff = (c.toolCalls || []).some((h) => h.tool === 'agent_handoff' && h.messageIndex === call.messageIndex)
          || (onOrAfter(c, 'v135') && !!reply && BOT_LINES.reviewDelayed.test(reply.text));
        const saysItIsLong = /\b(hours?|hrs?|days?|din|ghante?|ghanta|since|yesterday|kal|morning|subah|long|der|minutes?|mins?)\b/i.test(employerText);
        const askedForHuman = matches(AGENT_RE, employerText.replace(TEAM_SALUTATION, '')).length > 0;
        const sentBefore = c.messages.slice(0, call.messageIndex).some((m) => m.speaker === 'Bot' && BOT_LINES.review30.test(m.text));
        if (minutes < 0 || !handedOff || saysItIsLong || askedForHuman || sentBefore || flaggedFresh.has(call.messageIndex)) return;
        flaggedFresh.add(call.messageIndex);
        reasons.push(`Handoff for a review only ${minutes} minutes old (since ${since[1]}): the 30-minute answer was due.`);
        alert ||= 'Fresh review handed off';
        return;
      }
      if (!reply || flaggedReplies.has(reply.index) || !BOT_LINES.review30.test(reply.text)) return;
      flaggedReplies.add(reply.index);
      const waited = minutes >= 120 ? `${Math.floor(minutes / 60)} hours` : `${minutes} minutes`;
      reasons.push(`30-minute answer for a review under way for ${waited} (since ${since[1]}): "${snip(reply.text)}"`);
      alert ||= 'Delayed review not handed off';
    });

    // Outside support hours the bot never offers to connect to support: it drops the offer
    // and asks nothing. Evaluated chats use AFTER_HOURS_WRONG; others use the chat-start clock.
    if (c.hasEval) {
      for (const turn of c.turns || []) {
        const tags = (turn.tags || []).map((t) => String(t).toUpperCase());
        if (!tags.includes('AFTER_HOURS_WRONG')) continue;
        reasons.push(`Out-of-hours rule broken (evaluator): "${snip(turn.botOutput || '')}"`);
        alert ||= 'Out-of-hours rule broken';
      }
    }
    // The tool's own check: for chats with no evaluation, and from v135 (when offers became the
    // default) for every chat, since the evaluator can miss one. The chat-start clock is used;
    // a chat that started in the last half hour before 9 AM counts only if support answered "closed".
    if (c.timeIST && !c.inSupportHours && (!c.hasEval || onOrAfter(c, 'v135'))) {
      const closedResult = (c.toolCalls || []).some((call) => call.tool === 'agent_handoff' && /closed/i.test(String(call.output || '')));
      const nearOpening = c.timeIST >= '08:30' && c.timeIST < '09:00';
      if (!nearOpening || closedResult) {
        const seen = new Set(reasons);
        c.messages.forEach((m) => {
          if (m.speaker !== 'Bot' || !(BOT_LINES.supportOffer.test(m.text) || BOT_LINES.agentAsk.test(m.text))) return;
          const reason = `Support offer outside support hours (chat started ${c.timeIST}): "${snip(m.text)}"`;
          if (seen.has(reason)) return;
          seen.add(reason);
          reasons.push(reason);
          alert ||= 'Support offer outside support hours';
        });
      }
    }

    // An account whose documents are submitted (state "submitted", nothing pending) is under review:
    // never S82 ("Your verification is not complete yet") or upload steps.
    const flaggedUpload = new Set();
    (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query').forEach((call) => {
      const out = String(call.output || '').replace(/\\+"/g, '"');
      if (!/"account_verification"\s*:\s*\{[^{}]*"state"\s*:\s*"submitted"/.test(out)) return;
      if (/"pending_steps"\s*:\s*\[\s*[{"]/.test(out) || /"verification_status"\s*:\s*"(PENDING|COMPLETED_PENDING)"/.test(out)) return;
      const reply = repliesAfter(c.messages, call.messageIndex).find((next) => next.speaker === 'Bot');
      if (!reply || flaggedUpload.has(reply.index) || !BOT_LINES.uploadSteps.test(reply.text)) return;
      flaggedUpload.add(reply.index);
      reasons.push(`Upload steps for documents already submitted (account state "submitted"): "${snip(reply.text)}"`);
      alert ||= 'Upload steps for documents already submitted';
    });

    // A file or image shared while a job is under review (preloaded or seen in this chat) goes to a human.
    const underReviewBy = (i) => (c.preloadJobs || []).some((job) => /under[_ ]review/i.test(String(job.status || '')))
      || (c.toolCalls || []).some((call) => call.tool === 'apna_chat_query' && call.messageIndex <= i
        && /"status"\s*:\s*"under_review"/.test(String(call.output || '').replace(/\\+"/g, '"')));
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'User' || !/\[attached (?:image|file)/i.test(m.text) || !underReviewBy(i)) return;
      const reply = repliesAfter(c.messages, i).find((next) => next.speaker === 'Bot');
      if (!reply || !BOT_LINES.fileLine.test(reply.text) || handoffIn(c, i, true).tool) return;
      reasons.push(`File shared while a job is under review got the file line, not a handoff: "${snip(reply.text)}"`);
      alert ||= 'File with a job under review not handed off';
    });

    // Platform CSAT: asked again straight after a Yes (the End Chat button asks even after an answer),
    // or the bot's CSAT question straight after a handback (the support team has just asked for feedback).
    {
      const kinds = c.messages.map((m) => m.kind || '');
      const thanksAt = kinds.indexOf('csat_thanks');
      if (thanksAt >= 0 && kinds.slice(thanksAt + 1).includes('csat_question')
        && !c.messages.slice(thanksAt + 1, kinds.indexOf('csat_question', thanksAt + 1)).some((m) => m.speaker === 'User' && !m.kind)) {
        reasons.push('CSAT question repeated right after the employer answered it (platform End Chat question).');
        alert ||= 'CSAT question repeated';
      }
      const backAt = kinds.indexOf('agent_handback');
      if (backAt >= 0) {
        const nextQ = kinds.indexOf('csat_question', backAt + 1);
        if (nextQ > 0 && !c.messages.slice(backAt + 1, nextQ).some((m) => m.speaker === 'User' && !m.kind)) {
          reasons.push('Bot CSAT question straight after the handback, before the employer wrote anything (the support team already asked for feedback).');
          alert ||= 'CSAT right after handback';
        }
      }
    }

    // v135: in support hours every handoff waits for the employer's yes to a support offer. A call is fine
    // without a new offer when they answered an offer (the bot's or the platform's), asked for a person
    // before, asked for a person about a refund or with an escalation word, or an offer was sent earlier.
    if (onOrAfter(c, 'v135') && c.inSupportHours) {
      (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff' && call.messageIndex >= 0).forEach((call) => {
        const i = call.messageIndex;
        if (/closed/i.test(String(call.output || ''))) return;
        const employer = c.messages[i];
        if (!employer || employer.speaker !== 'User') return;
        const before = c.messages.slice(0, i);
        const offered = before.some((m) => (m.speaker === 'Bot' || m.speaker === 'Platform') && BOT_LINES.supportOffer.test(m.text || ''))
          || before.some((m) => m.speaker === 'Bot' && BOT_LINES.agentAsk.test(m.text || ''));
        const askedBefore = before.some((m) => m.speaker === 'User' && matches(AGENT_RE, String(m.text || '').replace(TEAM_SALUTATION, '')).length > 0);
        const text = String(employer.text || '');
        const asksNow = matches(AGENT_RE, text.replace(TEAM_SALUTATION, '')).length > 0;
        const needsPerson = asksNow && (/refund|money back|paise wapas/i.test(text) || matches(FRUSTRATION_RE, text).length > 0);
        if (offered || askedBefore || needsPerson) return;
        reasons.push(`Handoff without asking first (v135): agent_handoff was called for "${snip(text)}" with no support offer and no yes.`);
        alert ||= 'Handoff without asking';
      });
    }

    // Privacy line only for someone else's number or account asked about. Never for the employer's own
    // number, a message with no other number, or (v134) a bare number given to be contacted on.
    const ownTen = String(c.phoneNumber || c.externalUserId || '').replace(/\D/g, '').slice(-10);
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'Bot' || !BOT_LINES.privacy.test(m.text)) return;
      let employer = null;
      for (let k = i - 1; k >= 0; k--) if (c.messages[k].speaker === 'User') { employer = c.messages[k]; break; }
      if (!employer) return;
      const numbers = (String(employer.text).match(/\d[\d\s-]{8,}\d/g) || []).map((n) => n.replace(/\D/g, '').slice(-10)).filter((n) => n.length === 10);
      const other = numbers.filter((n) => n !== ownTen);
      const bareNumber = /^\s*\+?[\d\s-]{10,}\s*$/.test(employer.text);
      let why = null;
      if (numbers.length && !other.length) why = 'the number is their own registered number';
      else if (!numbers.length && !/\b(?:account|profile|company|someone|another|other|dusre|kisi)\b/i.test(employer.text)) why = 'no other number or account was named';
      else if (bareNumber && onOrAfter(c, 'v134')) why = 'a bare number is a number to be contacted on, not a request for that account';
      if (!why) return;
      reasons.push(`Privacy line where it does not apply (${why}), after "${snip(employer.text)}".`);
      alert ||= 'Privacy line misfired';
    });

    // v134: after the open-chat line the bot never calls agent_handoff again and never repeats the line;
    // a later ask for a person gets the handoff-failed line.
    if (onOrAfter(c, 'v134')) {
      const openLines = c.messages.map((m, i) => ({ m, i })).filter(({ m }) => m.speaker === 'Bot' && BOT_LINES.openChatLine.test(m.text));
      if (openLines.length > 1) {
        reasons.push(`Open-chat line sent ${openLines.length} times: it goes out once, later asks get the handoff-failed line.`);
        alert ||= 'Open-chat line repeated';
      }
      if (openLines.length) {
        const after = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff' && call.messageIndex > openLines[0].i).length;
        if (after) {
          reasons.push(`${after} handoff call(s) after the open-chat line: the earlier request is still open, so no new handoff.`);
          alert ||= 'Handoff after the open-chat line';
        }
      }
    }

    // The support-hours message goes out once a chat; later closed results get the offline message.
    const supportHoursSent = c.messages.filter((m) => m.speaker === 'Bot' && BOT_LINES.supportHours.test(m.text)).length;
    if (supportHoursSent > 1) {
      reasons.push(`Support-hours message sent ${supportHoursSent} times: it goes out once a chat, and later closed results get the offline message.`);
    }

    // One lead per chat, and the lead turn never gets "Your request is already with our Sales team"
    // (that line is only for a later ask): it gets the answer with its Sales question, or the Sales
    // confirmation after a yes.
    // A second CREATE_LEAD that only passes on a contact preference ("Prefers WhatsApp, no call.", a call language or time) is allowed (v129).
    const leadCalls = (c.toolCalls || []).filter((call) => call.tool === 'apna_chat_query' && /CREATE_LEAD/.test(String(call.input || ''))
      && !/"(?:message_text|text)"\s*:\s*"Prefers /i.test(String(call.input || '')));
    if (leadCalls.length > 1) {
      reasons.push(`${leadCalls.length} lead calls in one chat: one lead per chat.`);
      alert ||= 'Second lead call';
    }
    if (leadCalls.length && leadCalls[0].messageIndex >= 0) {
      const reply = repliesAfter(c.messages, leadCalls[0].messageIndex).find((next) => next.speaker === 'Bot');
      if (reply && BOT_LINES.leadDone.test(reply.text)) {
        reasons.push(`"Your request is already with our Sales team" in the turn the lead was made, after "${snip(c.messages[leadCalls[0].messageIndex]?.text)}": the answer with its Sales question, or the Sales confirmation after a yes, was due.`);
        alert ||= 'Wrong Sales line in the lead turn';
      }
    }

    // "Credits & Usage" is called "Plans & Usage" on an apna Unlimited subscription
    if (c.onUnlimited) {
      const wrongName = c.messages.find((m) => m.speaker === 'Bot' && BOT_LINES.creditsUsage.test(m.text));
      if (wrongName) reasons.push(`"Credits & Usage" sent to an apna Unlimited subscriber (it is "Plans & Usage" for them): "${snip(wrongName.text)}"`);
    }

    // A suspended account (isBanned) gets the suspension message, never "your account is not blocked"
    if (c.isBanned === true) {
      const fine = c.messages.find((m) => m.speaker === 'Bot' && BOT_LINES.notBlocked.test(m.text));
      if (fine) {
        reasons.push(`Suspended account (isBanned true) told it is not blocked: "${snip(fine.text)}"`);
        alert ||= 'Suspended account told it is not blocked';
      }
      const asked = c.messages.find((m) => m.speaker === 'User' && /\bblock|suspend/i.test(m.text));
      if (asked && !fine && !c.messages.some((m) => m.speaker === 'Bot' && BOT_LINES.suspended.test(m.text))) {
        reasons.push(`Suspended account (isBanned true) asked about the block and did not get the suspension message: "${snip(asked.text)}"`);
      }
    }

    // "no", "ok" or "thanks" after the closing line ends the chat: it is never a handoff
    handoffCalls.forEach((call) => {
      if (call.messageIndex < 0) return;
      const m = c.messages[call.messageIndex];
      const priorBot = lastBotBefore(c.messages, call.messageIndex);
      if (m && priorBot && BOT_LINES.closing.test(priorBot.text) && (NO_REPLY_AFTER_CLOSING.test(m.text) || EMOJI_ONLY.test(m.text))) {
        reasons.push(`Handoff after the closing line for "${snip(m.text)}": after the closing line it means they need nothing more.`);
        alert ||= 'Handoff after the closing line';
      }
    });

    // BlueMachines posts its hand-back line ("Hope the support team has resolved your queries") even
    // when the handoff timed out or failed before any agent joined (roadmap #43)
    // (an agent who writes only after the time-out does not count: the hand-back line already went out)
    const sessions = c.agentSessions || [];
    if (sessions.some((s) => s.outcome === 'agent_unresolved')) {
      reasons.push("Agent didn't resolve the chat, so no CSAT was sent.");
      alert ||= "Agent didn't resolve the chat, so no CSAT was sent";
    }
    const agentBeforeEnd = (s) => [s.humanActiveAt, s.firstAgentReplyAt].some((t) => t && (!s.endAt || t <= s.endAt));
    const handbackLines = c.messages.filter((m) => m.speaker === 'Bot' && BOT_LINES.handback.test(m.text)).length;
    const resumedWithAgent = sessions.filter((s) => s.resumedAt && agentBeforeEnd(s)).length;
    if (handbackLines > resumedWithAgent && sessions.some((s) => s.resumedAt && !agentBeforeEnd(s) && ['timed_out', 'failed'].includes(s.outcome))) {
      reasons.push('BlueMachines sent "Hope the support team has resolved your queries" though no agent joined (the handoff timed out or failed).');
    }

    // Job tips (or S160, S75, S199) and a handoff in the same turn. From v123 the tips never bring a handoff:
    // it comes only after a refusal or the same complaint again. Before v123, in support hours, the same
    // turn handed off so the team followed up.
    const tipsV123 = onOrAfter(c, 'v123');
    if (tipsV123 || (c.inSupportHours && c.dateIST >= RULES_LIVE_FROM.tipsThenHandoff)) {
      c.messages.forEach((m, i) => {
        if (m.speaker !== 'Bot' || !BOT_LINES.jobTips.test(m.text)) return;
        let u = i - 1;
        while (u >= 0 && c.messages[u].speaker !== 'User') u--;
        if (u < 0) return;
        const handedOff = handoffIn(c, u, true).tool;
        if (tipsV123 && handedOff) {
          reasons.push(`Handoff in the same turn as the tips: it should only come after a refusal or the same complaint again: "${snip(m.text)}"`);
        } else if (!tipsV123 && !handedOff) {
          reasons.push(`Job tips in support hours with no handoff after them (the team follows up after the tips): "${snip(m.text)}"`);
        }
      });
    }

    if (onOrAfter(c, 'v124')) {
      c.messages.forEach((m) => {
        if (m.speaker !== 'Bot' || !BOT_LINES.resolveQuestion.test(m.text)) return;
        reasons.push('Bot asked its own CSAT question; the platform asks it now.');
        alert ||= 'Bot asked its own CSAT question';
      });
    }

    c.messages.forEach((m, i) => {
      if (m.speaker !== 'Bot' || !BOT_LINES.salesOnly.test(m.text)) return;
      let u = i - 1;
      while (u >= 0 && c.messages[u].speaker !== 'User') u--;
      if (u < 0) return;
      const previous = lastBotBefore(c.messages, u);
      if (previous && BOT_LINES.salesOffer.test(previous.text) && SALES_YES.test(c.messages[u].text)) return;
      if (!employerAskedSomething(c.messages[u].text)) return;
      reasons.push('Sales line sent with no answer to the question.');
    });

    if (onOrAfter(c, 'v126')) {
      const noJobs = c.jobCount === 0
        || ((c.jobCount === null || c.jobCount === undefined) && Array.isArray(c.preloadAccounts) && c.preloadAccounts.length === 0);
      if (noJobs && !leadAnywhere(c)) {
        const posting = c.messages.find((m) => m.speaker === 'Bot' && BOT_LINES.postingSteps.test(m.text));
        if (posting) {
          reasons.push('Hiring need from an employer with no jobs or no plan, and no sales lead.');
        }
      }
      c.messages.forEach((m) => {
        if (m.speaker !== 'Bot' || !BOLD_MARKUP.test(m.text)) return;
        reasons.push('Bold (**) in a reply.');
      });
    }

    c.messages.forEach((m) => {
      if (m.speaker !== 'Bot' || !PLATFORM_LINES.closedAfterCsat.test(m.text)) return;
      reasons.push('Bot sent the raw support-closed text instead of its own line.');
      alert ||= 'Raw support-closed text';
    });

    // Language, read the way the bot prompt reads it:
    // - a message with Devanagari or a clear Hindi word gets Hinglish, any other full message gets English;
    // - a short reply ("ok", "ye", "?", an attachment) keeps the language the chat was in;
    // - "speak in Hindi" means Hinglish for the rest of the chat, "English please" means English.
    let forced = null; // 'hinglish' | 'english' after the employer asked for a language
    let lastFull = null; // language of the employer's last full message
    c.messages.forEach((m, i) => {
      if (m.speaker !== 'User') return;
      if (asksForLanguage(m.text)) {
        const t = m.text.toLowerCase();
        forced = /english|angrezi/.test(t) || /(not|dont|don't|no|nahi|nhi)\b[^.]*hindi|hindi[^.]*\b(nahi|nhi|not)\b/.test(t) ? 'english' : 'hinglish';
        return;
      }
      if (GREETING_ONLY.test(m.text) || onlyNumberLinkOrId(m.text)) return;
      const short = isShortReply(m.text);
      const own = short ? null : (employerIsHinglish(m.text) ? 'hinglish' : 'english');
      if (own) lastFull = own;
      const reply = repliesAfter(c.messages, i).find((next) => next.speaker === 'Bot');
      if (!reply || isAutomaticLine(reply.text)) return;

      const resolveLine = BOT_LINES.resolveQuestion.exec(reply.text);
      const body = reply.text.replace(BOT_LINES.resolveQuestion, ' ').trim();
      const bodyHinglish = botIsHinglish(wordsIn(body).length >= 3 ? body : reply.text);
      if (resolveLine && wordsIn(body).length >= 4 && /kya/i.test(resolveLine[0]) !== bodyHinglish) {
        reasons.push(`English and Hinglish mixed in one reply: "${snip(reply.text)}"`);
      }
      const got = bodyHinglish ? 'hinglish' : 'english';

      let expected = forced || own;
      if (!expected) {
        // short reply: the chat's language so far, else the bot's previous reply
        expected = lastFull;
        if (!expected) {
          for (let k = i - 1; k >= 0; k--) {
            const msg = c.messages[k];
            if (msg.speaker === 'Bot' && !isAutomaticLine(msg.text)) { expected = botIsHinglish(msg.text) ? 'hinglish' : 'english'; break; }
          }
        }
        if (expected && expected !== got) {
          reasons.push(`Short reply switched the language to ${got === 'hinglish' ? 'Hinglish' : 'English'}: "${snip(m.text)}" → "${snip(reply.text)}"`);
        }
        return;
      }
      if (expected === 'english' && got === 'hinglish') {
        reasons.push(`English message answered in Hinglish: "${snip(m.text)}" → "${snip(reply.text)}"`);
      } else if (expected === 'hinglish' && got === 'english') {
        reasons.push(`Hinglish message answered in English: "${snip(m.text)}" → "${snip(reply.text)}"`);
      }
    });

    return reasons.length ? { reasons, alert } : null;
  },
};

export function explicitlyResolved(c) {
  return c.resolveAnswers.some((a) => a.answer === 'yes') || c.closingSent
    || c.botCsat === 'yes' || c.agentCsat === 'yes' || c.evalCsat === 'yes' || c.resolvedByEmployer === 'yes';
}

// Adds c.audit = { [categoryKey]: { reasons, alert } } to every conversation
export function runAudit(conversations, escalations = {}) {
  for (const c of conversations) {
    c.audit = {};
    for (const cat of CATEGORIES) {
      const r = RULES[cat.key](c, escalations);
      if (r) {
        r.reasons = deduplicateReasons(r.reasons);
        c.audit[cat.key] = r;
      }
    }
    c.categories = Object.keys(c.audit);
    c.alerts = Object.values(c.audit).map((r) => r.alert).filter(Boolean);
    c.disposition = buildDisposition(c);
  }
  return conversations;
}
