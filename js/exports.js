// CSV rows for the audit export and the full data export. No DOM.

import {
  CATEGORIES, DISPOSITION_NEEDED, DISPOSITION_REQUESTED, HANDOFF_REASONS,
  NOT_HAPPENED_LABEL, OOO_HANDLING_LABEL, TRIGGER_LABEL, PLATFORM_LINES,
  INTENT_LABEL, END_REASON_LABEL, plainLabel,
} from './config.js';
import { csatDisplay } from './csat.js';
import { outcomeLabel } from './handoffs.js';
import { auditorFields } from './reviews.js';
import { chatType, reportCategory } from './report.js';
import { toCSV } from './ui.js';

const DASH = '—';
const TRANSCRIPT_MAX = 32000;
const TRANSCRIPT_CUT = '… (cut, open the chat in the tool for the full transcript)';

export const AUDITOR_COLUMNS = ['audit_result', 'issue_owner', 'auditor_notes', 'audited_by', 'audit_date'];

const TOPIC_SOURCE_LABEL = {
  evaluator: 'Evaluator',
  conversation: 'Conversation',
  intent: 'Intent',
};

const HUMAN_EVENTS = {
  requested: 'Handoff requested',
  assigned: 'Agent assigned',
  human_active: 'Agent joined',
  resolved: 'Agent resolved the chat',
  closed: 'Chat closed',
  timed_out: 'No agent picked up',
  failed: 'Freshchat failed',
  feedback_prompt: 'CSAT question sent',
  ai_resumed: 'Back to the bot',
  external_data: 'Back to the bot (handed back by the agent)',
};

const AGENT_NO_CSAT_REASON = {
  closed: 'chat closed by the employer',
  timed_out: 'timed out',
  no_agent: 'no agent',
  no_reply: 'no agent',
  open: 'still open',
  agent_unresolved: "agent didn't resolve",
  failed: 'Freshchat failed',
  resolved: 'still open',
};

const SHORT = {
  eval_flagged: 'Eval flagged',
  frustration: 'Frustration',
  loop: 'Loop / repeat',
  agent_request: 'Asked for human',
  unresolved: 'Unresolved',
  early_drop: 'Early drop-off',
  high_volume: 'Abandoned (many msgs)',
  support_escalation: 'Support escalation',
  flow_checks: 'Flow / handoff',
};

export const AUDIT_HEADERS = [
  'conversation_id', 'date_ist', 'time_ist', 'chat_type', 'conversation_seconds', 'employer_name',
  'employer_number', 'apna_employer_id', 'entry_page', 'employer_messages', 'bot_replies', 'agent_messages',
  'outcome', 'bot_score_pct', 'handoff', 'explicitly_resolved', 'bot_csat', 'bot_csat_reason',
  'agent_csat_response', 'agent_csat_reason', 'agent_csat_triggered', 'handoff_results', 'handoff_reason',
  'not_happened_reason', 'ooo_handling', 'anger_flag', 'csat_asked_count_by_human',
  'summary', 'transcript',
  'audit_result', 'issue_owner', 'auditor_notes', 'audited_by', 'audit_date',
  'chat_end_reason',
];

export const FULL_HEADERS = [
  'conversation_id', 'date_ist', 'time_ist', 'chat_type', 'conversation_seconds', 'employer_name', 'employer_number',
  'apna_employer_id', 'company_name', 'entry_page', 'primary_intent',
  'employer_messages', 'bot_replies', 'agent_messages', 'handoff', 'handoff_detail', 'handoff_wait_seconds', 'outcome',
  'explicitly_resolved', 'bot_score_pct', 'helpfulness_10',
  'bot_csat', 'bot_csat_trigger', 'bot_csat_after_closed', 'agent_csat', 'agent_csat_reason', 'handoff_requests',
  'handoff_happened', 'handoff_results', 'handoff_reasons', 'anger_flag',
  'support_agents', 'csat_asked', 'audit_queues', 'needs_check', 'reasons', 'escalation_note',
  'summary', 'transcript',
  'handoff_needed', 'handoff_requested', 'handoff_happened', 'handoff_reason', 'handoff_topic_source',
  'not_happened_reason', 'ooo_handling', 'missed_handoffs', 'unneeded_requests',
  'bot_csat_reason', 'bot_csat_source', 'agent_csat_source', 'agent_csat_triggered',
  'handoff_reason_codes',
];

const dash = (v) => (v === null || v === undefined || v === '' ? DASH : v);
const clip = (s, n = 60) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function disp(c) {
  return c.disposition || {};
}

function humanize(s) {
  return s ? String(s).replace(/_/g, ' ') : DASH;
}

function triggerPhrase(trigger) {
  if (trigger === 'timer') return 'after inactivity';
  if (trigger === 'after_ack') return "after the employer's acknowledgement";
  if (trigger === 'bot_question') return 'asked by the bot';
  if (trigger === 'other') return 'after another trigger';
  return '';
}

export const BOT_OWN_CSAT_PHRASE = 'Asked by the bot: Did this resolve your query?';

export function botCsatReviewTip(c) {
  if (!c || c.botCsatAskedBy !== 'bot') return '';
  if (c.botCsatSource === 'typed' && c.botCsatTypedText) return `${BOT_OWN_CSAT_PHRASE} "${c.botCsatTypedText}"`;
  return BOT_OWN_CSAT_PHRASE;
}

function requestResultLabel(r) {
  if (r.happened || r.result === 'agent_joined') return 'Agent joined';
  return NOT_HAPPENED_LABEL[r.notHappenedReason] || NOT_HAPPENED_LABEL.other;
}

function reasonLabelOf(r) {
  return r.reasonLabel || (HANDOFF_REASONS.find((x) => x.key === r.reason) || {}).label || 'Other';
}

// Same value as the Reports download's handoff column (Agent joined, BOT resolved,
// Handshake needed - OOO, Edge case (...)).
export function handoffExport(c) {
  return reportCategory(c);
}

function resolveQuestionAnswer(c) {
  const answers = (c.resolveAnswers || []).filter((a) => a.answer === 'yes' || a.answer === 'no');
  if (answers.length) return answers[answers.length - 1].answer;
  const v = String(c.resolvedByEmployer || '').toLowerCase();
  if (v === 'yes' || v === 'no') return v;
  return null;
}

export function explicitlyResolvedExport(c) {
  if (c.botCsatState === 'yes') return 'CSAT';
  if (c.botCsatState === 'no') return 'DSAT';
  if (c.botCsatState === 'not_asked' || !c.botCsatState) {
    const older = resolveQuestionAnswer(c);
    if (older === 'yes') return 'CSAT';
    if (older === 'no') return 'DSAT';
  }
  return 'Not captured';
}

function notSentLabel(ev) {
  const blob = `${ev.reason || ''} ${ev.text || ''}`;
  if (/answered/i.test(blob) && !/unanswered/i.test(blob)) return 'earlier CSAT answered';
  return 'earlier CSAT unanswered';
}

export function botCsatReason(c) {
  const closed = c.botCsatAfterClosed ? ' · after support was closed' : '';
  if (c.botCsatAskedBy === 'bot') {
    const phrase = BOT_OWN_CSAT_PHRASE;
    if (c.botCsatState === 'yes' || c.botCsatState === 'no') {
      if (c.botCsatSource === 'typed') return `${phrase} Typed "${clip(c.botCsatTypedText || '')}"${closed}`;
      const yn = c.botCsatState === 'yes' ? 'Yes' : 'No';
      return `${phrase} Clicked ${yn}${closed}`;
    }
    if (c.botCsatState === 'other') {
      return `${phrase} Employer wrote something else: "${clip(c.botCsatTypedText || '')}"${closed}`;
    }
    const askedN = c.botCsatAsked || 0;
    const times = askedN > 1 ? ` (asked ${askedN} times)` : '';
    if (c.botCsatState === 'no_answer' || c.botCsatNoMessage) return `${phrase} No answer${times}${closed}`;
    return `${phrase}${closed}`;
  }
  const trig = triggerPhrase(c.botCsatTrigger);
  const after = trig ? ` ${trig}` : '';
  const askedN = c.botCsatAsked || 0;
  const times = askedN > 1 ? ` (asked ${askedN} times)` : '';
  if (c.botCsatState === 'yes' || c.botCsatState === 'no') {
    const yn = c.botCsatState === 'yes' ? 'Yes' : 'No';
    if (c.botCsatSource === 'typed') return `Typed "${clip(c.botCsatTypedText || '')}"${after}${closed}`;
    return `Clicked ${yn}${after}${closed}`;
  }
  if (c.botCsatNoMessage && askedN > 0) {
    return `Asked, but the employer never typed a message${closed}`;
  }
  if (c.botCsatState === 'other') {
    const prefix = trig ? `Asked ${trig}` : 'Asked';
    return `${prefix}; employer wrote something else: "${clip(c.botCsatTypedText || '')}"${closed}`;
  }
  if (c.botCsatState === 'no_answer') {
    const prefix = trig ? `Asked ${trig}` : 'Asked';
    return `${prefix}; no answer${times}${closed}`;
  }
  const skipped = (c.platformEvents || []).filter((e) => e.kind === 'csat_not_sent');
  if (skipped.length) {
    if (skipped.some((e) => /unanswered/i.test(`${e.reason || ''} ${e.text || ''}`))) {
      return `Not sent: earlier CSAT unanswered${closed}`;
    }
    if (skipped.some((e) => /answered/i.test(`${e.reason || ''} ${e.text || ''}`))) {
      return `Not sent: earlier CSAT answered${closed}`;
    }
  }
  return `Not asked${closed}`;
}

function hasAgentSession(c) {
  return (c.agentSessions || []).length > 0;
}

function agentCsatResponse(c) {
  if (!hasAgentSession(c)) return DASH;
  return csatDisplay(c.agentCsatState, c.agentCsatSource);
}

function agentCsatTriggered(c) {
  const sessions = c.agentSessions || [];
  if (!sessions.length) return DASH;
  if (sessions.some((s) => s.csatAsked)) return 'Yes';
  const last = sessions[sessions.length - 1];
  return `No (${AGENT_NO_CSAT_REASON[last.outcome] || 'still open'})`;
}

function sessionOutcomeWords(s) {
  return AGENT_NO_CSAT_REASON[s.outcome] || 'still open';
}

function afterMins(seconds) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  const n = Math.round(seconds / 60);
  return n < 1 ? '' : ` after ${n} min`;
}

function agentCsatSession(c) {
  const sessions = c.agentSessions || [];
  if (!sessions.length) return null;
  const asked = sessions.filter((s) => s.csatAsked);
  return asked.length ? asked[asked.length - 1] : sessions[sessions.length - 1];
}

export function agentCsatReason(c) {
  const s = agentCsatSession(c);
  if (!s) return DASH;
  const yes = s.yesRequests > 0 ? ' · agent asked for a Yes' : '';
  if (!s.csatAsked) return `Not asked (${sessionOutcomeWords(s)})${yes}`;
  if (s.csatAnswer === 'yes' || s.csatAnswer === 'no') {
    if (s.csatAnswerSource === 'typed') {
      return `Typed "${clip(s.csatTypedText || s.csatAnswerText || '')}"${yes}`;
    }
    const yn = s.csatAnswer === 'yes' ? 'Yes' : 'No';
    return `Clicked ${yn}${afterMins(s.csatAnswerSeconds)}${yes}`;
  }
  if (s.csatAnswer === 'other') {
    return `Employer wrote something else: "${clip(s.csatTypedText || '')}"${yes}`;
  }
  const times = s.csatAsked > 1 ? ` (asked ${s.csatAsked} times)` : '';
  return `Asked, no answer${times}${yes}`;
}

function csatSourceLabel(source) {
  if (source === 'button') return 'Clicked';
  if (source === 'typed') return 'Typed';
  return DASH;
}

function handoffResults(c) {
  const reqs = c.handoffRequests || [];
  if (!reqs.length) return DASH;
  return reqs.map(requestResultLabel).join('; ');
}

function collapseConsecutive(parts) {
  const out = [];
  for (const text of parts) {
    const last = out[out.length - 1];
    if (last && last.text === text) last.n++;
    else out.push({ text, n: 1 });
  }
  return out.map((x) => (x.n > 1 ? `${x.text} ×${x.n}` : x.text)).join('; ');
}

function handoffReason(c) {
  const d = disp(c);
  const why = d.whyRequested || [];
  if (why.length) {
    return collapseConsecutive(why.map((w) => {
      const trigger = TRIGGER_LABEL[w.trigger] || w.trigger || DASH;
      return `${w.topic || 'Other'} (${trigger})${w.anger ? ' · anger' : ''}`;
    }));
  }
  if (d.requested === 'needed_not_requested' || d.notHappenedReason === 'needed_not_requested') {
    return 'Needed, not requested';
  }
  return DASH;
}

// The reason code the bot passed to agent_handoff (refund, payment_issue, review_delay,
// verification_issue, bot_could_not_answer, customer_request; codes added in prod V342).
export function handoffReasonCodes(c) {
  const codes = (c.toolCalls || []).filter((call) => call.tool === 'agent_handoff').map((call) => {
    const raw = call.input;
    let obj = raw;
    if (typeof raw === 'string') {
      try { obj = JSON.parse(raw); } catch { obj = null; }
      if (!obj) {
        const m = raw.match(/"reason"\s*:\s*"([a-z_]+)"/i);
        return m ? m[1] : null;
      }
    }
    return obj && typeof obj.reason === 'string' ? obj.reason : null;
  }).filter(Boolean);
  return codes.length ? codes.join('; ') : DASH;
}

function angerFlag(c) {
  if ((c.handoffRequests || []).some((r) => r.anger)) return 'Yes';
  if (c.audit && c.audit.frustration) return 'Yes';
  return 'No';
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s*\{delivery=[^}]*\}\s*/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function istClock(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  return new Date(t + 5.5 * 3600 * 1000).toISOString().slice(11, 16);
}

function dropPlatform(m) {
  if (m.kind === 'csat_asked' || m.kind === 'csat_answer' || m.kind === 'csat_thanks') return true;
  if (m.kind === 'csat_followup_asked' || m.kind === 'csat_followup_answer') return true;
  if (m.kind === 'inactivity_timer') return true;
  const text = m.text || '';
  if (PLATFORM_LINES.csatAsked.test(text) || PLATFORM_LINES.csatAnswered.test(text)) return true;
  if (PLATFORM_LINES.csatFollowupAsked.test(text) || PLATFORM_LINES.csatFollowupAnswered.test(text)) return true;
  if (PLATFORM_LINES.inactivityTimer.test(text) && !PLATFORM_LINES.csatNotSent.test(text)) return true;
  if (PLATFORM_LINES.csatThanks.test(text)) return true;
  return false;
}

function platformLine(m, c) {
  const text = m.text || '';
  if (m.kind === 'csat_question' || PLATFORM_LINES.csatQuestion.test(text)) {
    const when = triggerPhrase(c.botCsatTrigger);
    return `[Platform asked: Was your query resolved?${when ? ` (${when})` : ''}]`;
  }
  if (m.kind === 'csat_followup_question' || PLATFORM_LINES.csatFollowupQuestion.test(text)) {
    const shown = PLATFORM_LINES.csatFollowupQuestion.test(text)
      ? 'Do you want to connect with human agent?'
      : clip(stripHtml(text).split('\n')[0], 80);
    return `[Platform asked: ${shown}]`;
  }
  if (m.kind === 'csat_followup_click') {
    return /^\s*yes\s*$/i.test(text) ? '[Employer clicked Yes]' : '[Employer clicked No]';
  }
  if (m.kind === 'csat_click' || (m.kind === 'csat_answer' && PLATFORM_LINES.csatClick.test(text))) {
    const yes = /^\s*yes\s*$/i.test(text) || m.answer === 'yes';
    return yes ? '[Employer clicked Yes]' : '[Employer clicked No]';
  }
  if (m.kind === 'inactivity_message' || PLATFORM_LINES.inactivityMessage.test(text)) {
    return '[Platform: Are you still there?]';
  }
  if (m.kind === 'idle_timeout' || PLATFORM_LINES.idleTimeout.test(text)) {
    return '[Chat closed after inactivity]';
  }
  if (m.kind === 'csat_not_sent' || PLATFORM_LINES.csatNotSent.test(text)) {
    return `[CSAT question not sent: ${notSentLabel(m)}]`;
  }
  if (m.kind === 'closed_after_csat' || PLATFORM_LINES.closedAfterCsat.test(text)) {
    return `[Platform: ${clip(stripHtml(text), 80)}]`;
  }
  if (m.kind === 'agent_handback' || /^Back to the bot \(handed back by /i.test(text)) {
    return `[${stripHtml(text)}]`;
  }
  if (m.kind === 'dr_fallback' || /^AI model unavailable; switched to the backup model$/i.test(text)) {
    return '[AI model unavailable: switched to the backup model]';
  }
  if (m.kind === 'platform_note' || /^\[Platform note:/i.test(text)) {
    const got = stripHtml(text);
    return got.startsWith('[') ? got : `[${got}]`;
  }
  return `[Platform: ${clip(stripHtml(text), 80)}]`;
}

const PLATFORM_SHOW = new Set([
  'csat_question', 'csat_click', 'csat_followup_question', 'csat_followup_click',
  'inactivity_message', 'idle_timeout', 'csat_not_sent', 'closed_after_csat',
  'agent_handback', 'dr_fallback', 'platform_note',
]);

// Shared with the chat transcript: skip technical timer/CSAT duplicates, else the plain event line.
export function displayPlatformLine(m, c) {
  if (!m) return null;
  if (dropPlatform(m)) return '';
  if (m.speaker !== 'Platform' && !PLATFORM_SHOW.has(m.kind)) return null;
  return platformLine(m, c || {});
}

function typedCsatMark(text, c) {
  const got = String(text || '').replace(/\s+/g, ' ').trim();
  const want = String(c.botCsatTypedText || '').replace(/\s+/g, ' ').trim();
  if (want && got === want && c.botCsatSource === 'typed' && (c.botCsatState === 'yes' || c.botCsatState === 'no')) {
    return c.botCsatState === 'yes' ? ' [counted as CSAT Yes (typed)]' : ' [counted as CSAT No (typed)]';
  }
  for (const s of c.agentSessions || []) {
    const typed = String(s.csatTypedText || '').replace(/\s+/g, ' ').trim();
    if (!typed || typed !== got || s.csatAnswerSource !== 'typed') continue;
    if (s.csatAnswer === 'yes') return ' [counted as CSAT Yes (typed)]';
    if (s.csatAnswer === 'no') return ' [counted as CSAT No (typed)]';
  }
  return '';
}

function agentCsatUncountedMark(text, c) {
  const got = String(text || '').replace(/\s+/g, ' ').trim();
  if (!got) return '';
  for (const s of c.agentSessions || []) {
    const typed = String(s.csatTypedText || '').replace(/\s+/g, ' ').trim();
    if (!typed || typed !== got) continue;
    if (s.csatAnswerSource === 'typed' && (s.csatAnswer === 'yes' || s.csatAnswer === 'no')) continue;
    return ' [reply to the CSAT question, not counted]';
  }
  return '';
}

function agentCsatButtonMark(text, c) {
  const got = String(text || '').replace(/\s+/g, ' ').trim();
  if (!got) return '';
  for (const s of c.agentSessions || []) {
    if (s.csatAnswerSource !== 'button' || (s.csatAnswer !== 'yes' && s.csatAnswer !== 'no')) continue;
    const want = String(s.csatAnswerText || '').replace(/\s+/g, ' ').trim();
    if (want && got === want) {
      return ` [CSAT answer: ${s.csatAnswer === 'yes' ? 'Yes' : 'No'} (button)]`;
    }
  }
  return '';
}

function handoffCallLine(c, call) {
  const req = (c.handoffRequests || []).find((r) => r.messageIndex === call.messageIndex);
  const label = req ? requestResultLabel(req) : 'No result recorded';
  return `[Handoff requested · ${label}]`;
}

export function cleanTranscript(c) {
  const lines = [];
  const msgs = c.messages || [];
  (c.toolCalls || [])
    .filter((call) => call.tool === 'agent_handoff' && call.messageIndex < 0)
    .forEach((call) => lines.push(handoffCallLine(c, call)));
  msgs.forEach((m, i) => {
    if (m.speaker === 'Platform' || dropPlatform(m)) {
      if (!dropPlatform(m)) lines.push(platformLine(m, c));
    } else if (m.speaker === 'User') {
      lines.push(`Employer: ${stripHtml(m.text)}${typedCsatMark(m.text, c)}`);
    } else if (m.speaker === 'Bot') {
      lines.push(`Bot: ${stripHtml(m.text)}`);
    } else if (m.speaker === 'Agent') {
      lines.push(`Agent${m.name ? ` (${m.name})` : ''}: ${stripHtml(m.text)}`);
    }
    (c.toolCalls || [])
      .filter((call) => call.tool === 'agent_handoff' && call.messageIndex === i)
      .forEach((call) => lines.push(handoffCallLine(c, call)));
  });
  const timeline = c.humanTimeline || [];
  if (timeline.length) {
    lines.push('', '--- Human support ---');
    for (const item of timeline) {
      const clock = istClock(item.at);
      const prefix = clock ? `[${clock}] ` : '';
      if (item.type === 'event') {
        const label = HUMAN_EVENTS[item.event];
        if (!label) continue;
        lines.push(`${prefix}${label}`);
        continue;
      }
      if (item.speaker === 'Agent') {
        lines.push(`${prefix}Agent${item.name ? ` (${item.name})` : ''}: ${stripHtml(item.text)}`);
      } else {
        lines.push(`${prefix}Employer: ${stripHtml(item.text)}${typedCsatMark(item.text, c) || agentCsatUncountedMark(item.text, c) || agentCsatButtonMark(item.text, c)}`);
      }
    }
  }
  let text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > TRANSCRIPT_MAX) {
    text = `${text.slice(0, TRANSCRIPT_MAX - TRANSCRIPT_CUT.length)}${TRANSCRIPT_CUT}`;
  }
  return text || DASH;
}

function secondsOrDash(v) {
  return v === null || v === undefined || v === '' ? DASH : v;
}

function auditValues(c) {
  const d = disp(c);
  return {
    conversation_id: dash(c.id),
    date_ist: dash(c.dateIST),
    time_ist: dash(c.timeIST),
    chat_type: chatType(c),
    conversation_seconds: secondsOrDash(c.durationSeconds),
    employer_name: dash(c.userName),
    employer_number: dash(c.phoneNumber),
    apna_employer_id: dash(c.apnaEmployerId),
    entry_page: c.entryPage ? plainLabel(c.entryPage) : DASH,
    employer_messages: c.userMessages ?? 0,
    bot_replies: c.botReplies ?? 0,
    agent_messages: c.agentMessages ?? 0,
    outcome: outcomeLabel(c) || DASH,
    bot_score_pct: secondsOrDash(c.botScorePct),
    handoff: handoffExport(c),
    explicitly_resolved: explicitlyResolvedExport(c),
    bot_csat: csatDisplay(c.botCsatState, c.botCsatSource),
    bot_csat_reason: botCsatReason(c),
    agent_csat_response: agentCsatResponse(c),
    agent_csat_reason: agentCsatReason(c),
    agent_csat_triggered: agentCsatTriggered(c),
    handoff_results: handoffResults(c),
    handoff_reason: handoffReason(c),
    not_happened_reason: d.notHappenedReason ? (NOT_HAPPENED_LABEL[d.notHappenedReason] || DASH) : DASH,
    ooo_handling: d.oooHandling ? (OOO_HANDLING_LABEL[d.oooHandling] || DASH) : DASH,
    anger_flag: angerFlag(c),
    csat_asked_count_by_human: c.csatAsked || 0,
    summary: dash(c.summary),
    transcript: cleanTranscript(c),
    chat_end_reason: END_REASON_LABEL[c.endReason] || DASH,
  };
}

export function auditRows(convs, { escalations, reviews } = {}) {
  void escalations;
  const rows = [AUDIT_HEADERS];
  for (const c of convs) {
    const v = auditValues(c);
    const filled = reviews ? auditorFields(reviews[c.id]) : null;
    rows.push(AUDIT_HEADERS.map((h) => {
      if (!AUDITOR_COLUMNS.includes(h)) return v[h];
      return filled ? (filled[h] || '') : '';
    }));
  }
  return rows;
}

function queueNames(c) {
  return (c.categories || []).map((k) => (CATEGORIES.find((x) => x.key === k) || {}).name || humanize(k));
}

function reasonText(c) {
  return (c.categories || []).map((k) => {
    const r = c.audit && c.audit[k];
    if (!r) return '';
    return `${SHORT[k] || humanize(k)}: ${(r.reasons || []).join(' ')}`;
  }).filter(Boolean).join(' | ');
}

function topicSources(c) {
  const reqs = c.handoffRequests || [];
  if (!reqs.length) return DASH;
  return reqs.map((r) => TOPIC_SOURCE_LABEL[r.topicSource] || DASH).join('; ');
}

function requestReasons(c) {
  const reqs = c.handoffRequests || [];
  if (!reqs.length) return DASH;
  return reqs.map(reasonLabelOf).join('; ');
}

export function fullRows(convs, { escalations } = {}) {
  const escNotes = escalations || {};
  const rows = [FULL_HEADERS];
  for (const c of convs) {
    const v = auditValues(c);
    const d = disp(c);
    const trig = triggerPhrase(c.botCsatTrigger);
    const values = {
      conversation_id: v.conversation_id,
      date_ist: v.date_ist,
      time_ist: v.time_ist,
      chat_type: v.chat_type,
      conversation_seconds: v.conversation_seconds,
      employer_name: v.employer_name,
      employer_number: v.employer_number,
      apna_employer_id: v.apna_employer_id,
      company_name: dash(c.companyName),
      entry_page: v.entry_page,
      primary_intent: c.primaryIntent ? plainLabel(c.primaryIntent, INTENT_LABEL) : DASH,
      employer_messages: v.employer_messages,
      bot_replies: v.bot_replies,
      agent_messages: v.agent_messages,
      handoff: v.handoff,
      handoff_detail: dash(c.handoffDetail),
      handoff_wait_seconds: secondsOrDash(c.handoffWaitSeconds),
      outcome: v.outcome,
      explicitly_resolved: v.explicitly_resolved,
      bot_score_pct: v.bot_score_pct,
      helpfulness_10: secondsOrDash(c.helpfulness10),
      bot_csat: v.bot_csat,
      bot_csat_trigger: trig || DASH,
      bot_csat_after_closed: c.botCsatAfterClosed ? 'Yes' : 'No',
      agent_csat: agentCsatResponse(c),
      agent_csat_reason: v.agent_csat_reason,
      handoff_requests: (c.handoffRequests || []).length,
      handoff_happened: d.happened ? 'Yes' : 'No',
      handoff_results: v.handoff_results,
      handoff_reasons: requestReasons(c),
      anger_flag: v.anger_flag,
      support_agents: (c.supportAgents || []).length ? (c.supportAgents || []).join('; ') : DASH,
      csat_asked: c.csatAsked || 0,
      audit_queues: queueNames(c).length ? queueNames(c).join('; ') : DASH,
      needs_check: (c.alerts || []).length ? (c.alerts || []).join('; ') : DASH,
      reasons: reasonText(c) || DASH,
      escalation_note: dash(escNotes[c.id]?.note),
      summary: v.summary,
      transcript: v.transcript,
      handoff_needed: DISPOSITION_NEEDED[d.needed] || DASH,
      handoff_requested: DISPOSITION_REQUESTED[d.requested] || DASH,
      handoff_reason: v.handoff_reason,
      handoff_topic_source: topicSources(c),
      not_happened_reason: v.not_happened_reason,
      ooo_handling: v.ooo_handling,
      missed_handoffs: d.missedCount || 0,
      unneeded_requests: d.unneededRequests || 0,
      bot_csat_reason: v.bot_csat_reason,
      bot_csat_source: csatSourceLabel(c.botCsatSource),
      agent_csat_source: hasAgentSession(c) ? csatSourceLabel(c.agentCsatSource) : DASH,
      agent_csat_triggered: v.agent_csat_triggered,
      handoff_reason_codes: handoffReasonCodes(c),
    };
    rows.push(FULL_HEADERS.map((h) => values[h]));
  }
  return rows;
}

export function csvText(rows) {
  return `\uFEFF${toCSV(rows)}`;
}
