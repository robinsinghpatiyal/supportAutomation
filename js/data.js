// Reads MongoDB exports of the supportPostChat collection and turns every record,
// whatever its shape, into one Conversation object the rest of the app uses.
//
// Two record shapes exist in the collection:
//  1. Raw post-chat records: { conversationId, createdAt, transcript, payload: { user_id, session_id,
//     agentInteractionData: { transcript }, eval }, eval }  ("assistant: ..." / "user: ..." lines)
//  2. Flattened rows (from 14 Oct 2026): { conversation_id, chat_date_ist, agent_handoff, turns: [...],
//     transcript_json: [...], metadata: {...}, ... }

import { BOT_LINES, TEST_CONVERSATION_PATTERNS, TEST_USER_IDS, ANSWER_NO, ANSWER_YES, SUPPORT_HOURS_IST, PLATFORM_LINES, END_REASON_LABEL, plainEvaluatorText } from './config.js';
import { parseCSV } from './csv.js';
import { promptVersionOf } from './versions.js';
import { agentSessions, chatCsat, chatCsatSource, chatCsatState, chatCsatTypedText } from './agents.js';
import { handoffRequests, deriveHandoffStatus, followupForAnswer } from './handoffs.js';
import { classifyTypedCsat } from './csat.js';

const ANSWER = { yes: ANSWER_YES, no: ANSWER_NO };

// ---------- file parsing ----------

// Mongo extended JSON -> plain values ({"$date": ...} -> Date, {"$oid": ...} -> string, numbers)
function revive(_key, value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1) {
      const k = keys[0];
      if (k === '$oid') return value.$oid;
      if (k === '$date') {
        const d = value.$date;
        if (d && typeof d === 'object' && d.$numberLong) return new Date(Number(d.$numberLong));
        return new Date(d);
      }
      if (k === '$numberLong' || k === '$numberInt' || k === '$numberDouble' || k === '$numberDecimal') {
        return Number(value[k]);
      }
    }
  }
  return value;
}

// Accepts a JSON array (Compass export or mongoexport --jsonArray), one document per line
// (mongoexport default), or a single document.
export function parseExport(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) return JSON.parse(trimmed, revive);
  try {
    const one = JSON.parse(trimmed, revive);
    return Array.isArray(one) ? one : [one];
  } catch {
    const docs = [];
    trimmed.split(/\r?\n/).forEach((line, i) => {
      const l = line.trim();
      if (!l) return;
      try { docs.push(JSON.parse(l, revive)); }
      catch { throw new Error(`Line ${i + 1} is not valid JSON`); }
    });
    return docs;
  }
}

// ---------- BlueMachines CSV parsing ----------

function jsonCell(value, fallback) {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function numberCell(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function blueMachinesBody(raw) {
  const text = String(raw || '');
  const marker = text.match(/===\s*TRANSCRIPT\s*===/i);
  return marker ? text.slice(marker.index + marker[0].length) : text;
}

// Returns a complete JSON object beginning at or after start, respecting braces in strings.
function jsonObjectAfter(text, start) {
  const begin = text.indexOf('{', start);
  if (begin < 0) return null;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = begin; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return { text: text.slice(begin, i + 1), end: i + 1 };
  }
  return null;
}

function blueMachinesVariables(raw) {
  const body = blueMachinesBody(raw);
  const marker = body.search(/^\[Variables\]\s*$/m);
  if (marker < 0) return {};
  const object = jsonObjectAfter(body, marker);
  if (object) {
    try {
      const wrapper = JSON.parse(object.text);
      const input = wrapper?.details?.['Input Variables'];
      if (typeof input === 'string') return JSON.parse(input);
      if (input && typeof input === 'object') return input;
    } catch { /* fall through to field regexes */ }
  }
  const field = (name) => {
    const match = body.slice(marker, object?.end || marker + 5000)
      .match(new RegExp(`\\\\?"${name}\\\\?"\\s*:\\s*\\\\?"([^"\\\\}]*)`, 'i'));
    return match ? match[1].replace(/\\"/g, '"') : null;
  };
  return {
    apnaEmployerId: field('apnaEmployerId'),
    userId: field('userId'),
    employerId: field('employerId'),
    companyName: field('companyName'),
    apnaSupportPage: field('apnaSupportPage'),
  };
}

function blueMachinesToolCalls(raw) {
  const body = blueMachinesBody(raw);
  const userPositions = [...body.matchAll(/^User:\s/gmi)].map((m) => m.index);
  const calls = [];
  for (const marker of body.matchAll(/^\[Tool:\s*([^\]]+)\]\s*$/gmi)) {
    const fallbackName = marker[1].trim();
    const object = jsonObjectAfter(body, marker.index + marker[0].length);
    const segmentEnd = object?.end || body.slice(marker.index + marker[0].length).search(/\n(?:AI agent|User|\[Tool:|\[External Data\])/i);
    const segment = object?.text || body.slice(marker.index, segmentEnd > 0 ? marker.index + segmentEnd : undefined);
    let parsed = null;
    try { parsed = object ? JSON.parse(object.text) : null; } catch { /* regex fallback below */ }
    const details = parsed?.details || {};
    const metricText = Array.isArray(parsed?.metrics) ? parsed.metrics.join(' ') : segment;
    const latency = metricText.match(/Latency:\s*([\d.]+)\s*ms/i);
    const fallback = (label) => {
      const match = segment.match(new RegExp(`"${label}"\\s*:\\s*"((?:\\\\.|[^"])*)"`, 'i'));
      return match ? match[1].replace(/\\"/g, '"').replace(/\\\\n/g, '\n') : null;
    };
    calls.push({
      tool: details['Tool name'] || fallback('Tool name') || fallbackName,
      input: details['Tool input'] ?? fallback('Tool input'),
      output: details.Output ?? fallback('Output'),
      latencyMs: latency ? Number(latency[1]) : null,
      userMessageNo: userPositions.filter((position) => position < marker.index).length,
    });
  }
  return calls;
}

function handbackAgentFromExternalData(jsonText) {
  const match = String(jsonText || '').match(/handed back from\s+([^"<\n]+)/i);
  if (!match) return 'the agent';
  return match[1].replace(/[.,;]+$/g, '').trim() || 'the agent';
}

function reservedBracketTitle(title) {
  return /^(Variables|evaluation)$/i.test(title) || /^Tool:/i.test(title);
}

// "[Title]" is a platform block only when the next non-empty line starts JSON with a "type" field.
function bracketPlatformBlock(lines, i) {
  const line = lines[i];
  const titleMatch = String(line || '').match(/^\s*\[([^\]]+)\]\s*$/);
  if (!titleMatch) return null;
  const title = titleMatch[1].trim();
  if (reservedBracketTitle(title)) return null;
  let j = i + 1;
  while (j < lines.length && !String(lines[j] || '').trim()) j++;
  if (j >= lines.length) return null;
  if (!/^\s*\{/.test(lines[j])) return null;
  const rest = lines.slice(j).join('\n');
  const object = jsonObjectAfter(rest, 0);
  if (!object) return null;
  let parsed = null;
  try { parsed = JSON.parse(object.text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.type) return null;
  const jsonLines = rest.slice(0, object.end).split(/\r?\n/).length;
  return { title, type: parsed.type, parsed, consumed: (j - i) + jsonLines };
}

function platformBlockSpeech(block) {
  const type = String(block.type || '').toLowerCase();
  if (type === 'external_data') {
    const who = handbackAgentFromExternalData(JSON.stringify(block.parsed || {}));
    return { text: `Back to the bot (handed back by ${who})` };
  }
  if (type === 'dr_fallback') {
    const details = (block.parsed && block.parsed.details) || {};
    return {
      text: 'AI model unavailable; switched to the backup model',
      fallback: { failed: details['Failed provider'] || '', to: details['Fell back to'] || '' },
    };
  }
  return { text: `[Platform note: ${block.title}]` };
}

const SYNTHESIZED_PLATFORM_KINDS = new Set(['agent_handback', 'dr_fallback', 'platform_note']);

// The BlueMachines transcript also contains variables, tool payloads and debugger output.
// Keep only the lines visibly spoken by the AI, employer or human support agent.
function blueMachinesTranscript(raw, modelFallbacks) {
  const body = blueMachinesBody(raw);
  const messages = [];
  const lines = body.split(/\r?\n/);
  let current = null;
  const flush = () => {
    if (!current) return;
    const text = current.lines.join('\n').trim();
    if (text) messages.push(`${current.speaker}: ${text}`);
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const block = bracketPlatformBlock(lines, i);
    if (block) {
      flush();
      const speech = platformBlockSpeech(block);
      messages.push(`platform: ${speech.text}`);
      if (speech.fallback && Array.isArray(modelFallbacks)) modelFallbacks.push(speech.fallback);
      i += block.consumed - 1;
      continue;
    }
    const spoken = line.match(/^(AI agent|Assistant|Bot|User|Employer|Human agent|Support agent|Agent|Platform):\s*(.*)$/i);
    if (spoken) {
      flush();
      const who = spoken[1].toLowerCase();
      const text = spoken[2];
      let speaker = /user|employer/.test(who) ? 'user' : /human|support/.test(who) || who === 'agent' ? 'agent' : who === 'platform' ? 'platform' : 'assistant';
      if (speaker !== 'agent' && (PLATFORM_LINES.employerSide.test(text) || PLATFORM_LINES.botSide.test(text))) speaker = 'platform';
      current = { speaker, lines: [text] };
      continue;
    }
    if (/^\s*debugger\s*:/.test(line) || /^\s*\[(?:Variables|Tool:)/i.test(line)) {
      flush();
      continue;
    }
    if (current) current.lines.push(line);
  }
  flush();
  return messages.join('\n');
}

// "[time] Name (Agent): text {delivery=...}" / "[time] Customer: text {delivery=...}"
// -> spoken support messages. Handoff lifecycle event lines are left out (they used to be glued onto the message above).
function blueMachinesHumanTranscript(raw) {
  return blueMachinesHumanTimeline(raw)
    .filter((item) => item.type === 'message')
    .map(({ speaker, name, text, at }) => ({ speaker, name, text, at }));
}

// The human-support part in file order, handoff events and messages together, each with its time:
// [{ type: 'event', at, event } | { type: 'message', at, speaker: 'Agent'|'User', name, text }]
function blueMachinesHumanTimeline(raw) {
  const items = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const text = current.lines
      .map((line) => String(line || '').replace(/\s*\{delivery=[^}]*\}\s*$/i, '').trim())
      .filter(Boolean)
      .join('\n')
      .replace(/\s*\{delivery=[^}]*\}\s*$/i, '')
      .trim();
    if (text) items.push({ type: 'message', at: current.at, speaker: current.speaker, name: current.name, text });
    current = null;
  };
  for (const line of String(raw || '').split(/\r?\n/)) {
    const event = line.match(/^\[([^\]]+)\]\s+(?:[─-]+\s*)?agent_handoff\.([a-z_]+)/i);
    if (event) {
      flush();
      items.push({ type: 'event', at: event[1], event: event[2].toLowerCase() });
      continue;
    }
    const match = line.match(/^\[([^\]]+)\]\s+(.+?):\s*(.*)$/);
    if (match) {
      flush();
      const [, at, actor, rawText] = match;
      const isAgent = /\(agent\)\s*$/i.test(actor);
      const isUser = /^(customer|user|employer)$/i.test(actor.trim());
      if (!isAgent && !isUser) continue;
      current = {
        speaker: isAgent ? 'Agent' : 'User',
        name: isAgent ? actor.replace(/\s*\(agent\)\s*$/i, '').trim() : 'Customer',
        lines: [rawText],
        at,
      };
    } else if (current) {
      current.lines.push(line.trim());
    }
  }
  flush();
  return items;
}

function blueMachinesHandoffEvents(raw) {
  const events = [];
  for (const event of blueMachinesHandoffLog(raw)) {
    if (!events.includes(event)) events.push(event);
  }
  return events;
}

// Every handoff event in order, repeats included ("requested", "failed", "ai_resumed", "requested", ...)
function blueMachinesHandoffLog(raw) {
  return [...String(raw || '').matchAll(/agent_handoff\.([a-z_]+)/gi)].map((match) => match[1].toLowerCase());
}

// apna Unlimited subscriber by the preloaded accounts (the bot's [[preload_accounts]])
function unlimitedPlan(value) {
  return /"plan_type"\s*:\s*"apna Unlimited"/i.test(typeof value === 'string' ? value : JSON.stringify(value || ''));
}

// The jobs BlueMachines preloaded for the chat (the bot's [[preload_jobs]]): id, title and status
function preloadedJobs(value) {
  let list = value;
  if (typeof value === 'string') {
    try { list = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(list)) return [];
  return list.filter((job) => job && typeof job === 'object')
    .map((job) => ({ id: job.id ?? null, title: job.title ?? null, status: job.status ?? null }));
}

function booleanCell(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (['yes', 'true', '1'].includes(normalized)) return true;
  if (['no', 'false', '0'].includes(normalized)) return false;
  return null;
}

// Converts the CSV downloaded directly from BlueMachines into the raw record shape
// already understood by normalize(). Throws when the file is some other kind of CSV.
export function parseBlueMachinesExport(text) {
  const rows = parseCSV(text);
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim().replace(/^\uFEFF/, ''));
  const index = new Map(headers.map((h, i) => [h, i]));
  if (!index.has('conversationId') || !index.has('transcript')) {
    throw new Error('Not a BlueMachines conversation export');
  }

  return rows.slice(1).map((cells) => {
    const get = (name) => cells[index.get(name)] ?? '';
    const humanTranscript = get('humanTranscript');
    const rawTranscript = get('transcript');
    const modelFallbacks = [];
    const spokenTranscript = blueMachinesTranscript(rawTranscript, modelFallbacks);
    const variables = blueMachinesVariables(rawTranscript);
    const variableEmployerId = variables.apnaEmployerId || variables.userId || null;
    const evaluated = get('callAnalysisStatus').toLowerCase() === 'ok' || !!get('evaluation.eval_version');
    const identity = jsonCell(get('evaluation.identity'), {});
    const evaluation = evaluated ? {
      checks: jsonCell(get('evaluation.checks'), {}),
      csat: jsonCell(get('evaluation.csat'), null),
      employer_sentiment_end: get('evaluation.employer_sentiment_end') || null,
      entry_page: get('evaluation.entry_page') || null,
      eval_version: get('evaluation.eval_version') || null,
      failure_tags: jsonCell(get('evaluation.failure_tags'), []),
      fix_suggestion: get('evaluation.fix_suggestion') || null,
      flag_for_review: jsonCell(get('evaluation.flag_for_review'), false),
      helpfulness_10: numberCell(get('evaluation.helpfulness_10')),
      human_handoff: jsonCell(get('evaluation.human_handoff'), {}),
      identity,
      languages: jsonCell(get('evaluation.languages'), []),
      outcome: get('evaluation.outcome') || null,
      primary_intent: get('evaluation.primary_intent') || null,
      resolution_feedback: jsonCell(get('evaluation.resolution_feedback'), {}),
      score: numberCell(get('evaluation.score')),
      summary: get('evaluation.summary') || null,
      system_issues: jsonCell(get('evaluation.system_issues'), []),
      tools_visible: jsonCell(get('evaluation.tools_visible'), null),
      turn_by_turn: jsonCell(get('evaluation.turn_by_turn'), []),
      what_went_wrong: get('evaluation.what_went_wrong') || null,
    } : null;

    return {
      _source: 'bluemachines_csv',
      conversationId: get('conversationId'),
      createdAt: get('interactionDate'),
      transcript: spokenTranscript,
      humanTranscript: blueMachinesHumanTranscript(humanTranscript),
      humanTimeline: blueMachinesHumanTimeline(humanTranscript),
      handoffEvents: blueMachinesHandoffEvents(humanTranscript),
      handoffLog: blueMachinesHandoffLog(humanTranscript),
      toolCalls: blueMachinesToolCalls(rawTranscript),
      variables,
      userId: identity.apna_employer_id || variableEmployerId,
      eval: evaluation,
      payload: {
        user_id: identity.apna_employer_id || variableEmployerId,
        session_id: identity.session_id || null,
      },
      blueMachines: {
        userDisplayName: get('userDisplayName') || null,
        userPhoneNumber: get('userPhoneNumber') || get('externalUserId') || null,
        externalUserId: get('externalUserId') || null,
        agentName: get('agentName') || null,
        durationSeconds: numberCell(get('durationSeconds')),
        statusType: get('statusType') || null,
        medium: get('medium') || null,
        interactionEnvironment: get('interactionEnvironment') || null,
        hasHumanHandoff: booleanCell(get('hasHumanHandoff')),
        handoffAgentName: get('handoffAgentName') || null,
        handoffPhase: get('handoffPhase') || null,
        handoffMessageCount: numberCell(get('handoffMessageCount')),
        handoffRequestedAt: get('handoffRequestedAt') || null,
        handoffHumanActiveAt: get('handoffHumanActiveAt') || null,
        handoffResolvedAt: get('handoffResolvedAt') || null,
        workflowId: get('workflowId') || null,
        workflowExecutionId: get('workflowExecutionId') || null,
        modelFallbacks,
      },
    };
  }).filter((record) => record.conversationId);
}

// ---------- helpers ----------

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export function toIST(date) {
  if (!(date instanceof Date) || isNaN(date)) return { date: '', time: '' };
  const d = new Date(date.getTime() + IST_OFFSET_MS).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

export function isSupportHoursIST(time) {
  return typeof time === 'string' && time >= SUPPORT_HOURS_IST.start && time < SUPPORT_HOURS_IST.end;
}

function asDate(v) {
  if (v instanceof Date) return isNaN(v) ? null : v;
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }
  return null;
}

function yesNo(v) {
  if (v === true || v === 'yes') return true;
  if (v === false || v === 'no') return false;
  return null;
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

function str(v) {
  return v === null || v === undefined || v === '' ? null : String(v);
}

function evalText(v) {
  const s = str(v);
  return s == null ? null : plainEvaluatorText(s);
}

function list(v) {
  if (Array.isArray(v)) return v.filter(Boolean).map(String);
  if (typeof v === 'string' && v.trim()) return v.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

const SPEAKERS = { assistant: 'Bot', user: 'User', freshchatassistant: 'Agent', agent: 'Agent', bot: 'Bot', platform: 'Platform' };
const LINE_RE = /^(assistant|user|freshchatAssistant|agent|bot|platform)\s*:\s?(.*)$/i;
const SPEAKER_NORM = { assistant: 'Bot', bot: 'Bot', user: 'User', employer: 'User', agent: 'Agent', platform: 'Platform' };

function origSpeakerFromText(text) {
  if (PLATFORM_LINES.employerSide.test(text) || PLATFORM_LINES.csatClick.test(text)) return 'User';
  if (PLATFORM_LINES.botSide.test(text) || PLATFORM_LINES.closedAfterCsat.test(text)) return 'Bot';
  return 'User';
}

function platformKindFromText(text) {
  const csatNot = String(text || '').match(PLATFORM_LINES.csatNotSent);
  if (csatNot) return { kind: 'csat_not_sent', reason: csatNot[1] };
  const followAnswered = String(text || '').match(PLATFORM_LINES.csatFollowupAnswered);
  if (followAnswered) return { kind: 'csat_followup_answer', answer: followAnswered[1].toLowerCase() === 'yes' ? 'yes' : 'no' };
  if (PLATFORM_LINES.csatFollowupAsked.test(text)) return { kind: 'csat_followup_asked' };
  if (PLATFORM_LINES.csatFollowupQuestion.test(text)) return { kind: 'csat_followup_question' };
  const answered = String(text || '').match(PLATFORM_LINES.csatAnswered);
  if (answered) return { kind: 'csat_answer', answer: answered[1].toLowerCase() === 'yes' ? 'yes' : 'no' };
  if (PLATFORM_LINES.csatAsked.test(text)) return { kind: 'csat_asked' };
  if (PLATFORM_LINES.inactivityTimer.test(text)) return { kind: 'inactivity_timer' };
  if (PLATFORM_LINES.idleTimeout.test(text)) return { kind: 'idle_timeout' };
  if (PLATFORM_LINES.inactivityMessage.test(text)) return { kind: 'inactivity_message' };
  if (PLATFORM_LINES.csatQuestion.test(text)) return { kind: 'csat_question' };
  if (PLATFORM_LINES.csatThanks.test(text)) return { kind: 'csat_thanks' };
  if (PLATFORM_LINES.csatNoReply.test(text)) return { kind: 'csat_no_reply' };
  if (PLATFORM_LINES.csatNoOffer.test(text)) return { kind: 'csat_no_offer' };
  if (PLATFORM_LINES.closedAfterCsat.test(text)) return { kind: 'closed_after_csat' };
  if (PLATFORM_LINES.csatClick.test(text)) return { kind: 'csat_click' };
  if (/^Back to the bot \(handed back by /i.test(text)) return { kind: 'agent_handback' };
  if (/^AI model unavailable; switched to the backup model$/i.test(text)) return { kind: 'dr_fallback' };
  if (/^\[Platform note:/i.test(text)) return { kind: 'platform_note' };
  return { kind: 'other' };
}

function setPlatform(message, kind) {
  message.speaker = 'Platform';
  Object.assign(message, kind);
}

function precededByCsatNoThanks(messages, index) {
  let j = index - 1;
  while (j >= 0 && (messages[j].kind === 'csat_thanks' || messages[j].kind === 'csat_no_reply' || messages[j].kind === 'csat_no_offer')) j--;
  return j >= 0 && messages[j].kind === 'csat_answer' && messages[j].answer === 'no';
}

// Trigger of the first platform CSAT question: the nearest preceding timer line or
// request_csat call in transcript order. A later request_csat (skipped because CSAT
// was already asked) does not flip an inactivity send to after_ack.
// No platform question, only the bot's own question: bot_question.
// A platform question with neither trigger: other.
function botCsatTriggerFromTranscript(c) {
  const events = c.platformEvents || [];
  const asked = events.find((e) => e.kind === 'csat_asked');
  if (!asked) {
    const botAsked = (c.messages || []).some((m) => m.speaker === 'Bot' && BOT_LINES.resolveQuestion.test(m.text || ''));
    return botAsked ? 'bot_question' : null;
  }
  const at = asked.index;
  let timerAt = -Infinity;
  for (const e of events) {
    if (e.index >= at) continue;
    if (e.kind === 'inactivity_timer' && PLATFORM_LINES.timerCsat.test(e.text || '') && e.index > timerAt) {
      timerAt = e.index;
    }
  }
  let ackAt = -Infinity;
  for (const call of c.csatRequests || []) {
    const i = Number.isInteger(call.messageIndex) ? call.messageIndex : -1;
    if (i >= 0 && i < at && i > ackAt) ackAt = i;
  }
  let trigger = null;
  if (timerAt === -Infinity && ackAt === -Infinity) {
    if ((c.csatRequests || []).length) trigger = 'after_ack';
    else if (events.some((e) => e.kind === 'inactivity_timer' && PLATFORM_LINES.timerCsat.test(e.text || ''))) trigger = 'timer';
  } else if (timerAt === -Infinity) trigger = 'after_ack';
  else if (ackAt === -Infinity) trigger = 'timer';
  else trigger = timerAt >= ackAt ? 'timer' : 'after_ack';
  return trigger || 'other';
}

// Reclassify BlueMachines platform events so they never count as employer or bot messages.
// Called at the start of enrich() so it covers BM CSV, raw Mongo and flattened rows.
export function markPlatform(messages) {
  if (!Array.isArray(messages)) return messages;
  for (const m of messages) {
    const normalized = SPEAKER_NORM[String(m.speaker || '').toLowerCase()];
    if (normalized) m.speaker = normalized;
    if (!m.origSpeaker) {
      const kind = platformKindFromText(m.text).kind;
      m.origSpeaker = m.speaker === 'Platform' && SYNTHESIZED_PLATFORM_KINDS.has(kind)
        ? 'Platform'
        : (m.speaker === 'Platform' ? origSpeakerFromText(m.text) : m.speaker);
    }
  }
  for (const m of messages) {
    if ((m.speaker === 'User' || (m.speaker === 'Platform' && m.origSpeaker === 'User'))
      && PLATFORM_LINES.employerSide.test(m.text)) {
      setPlatform(m, platformKindFromText(m.text));
    }
    if ((m.speaker === 'Bot' || (m.speaker === 'Platform' && m.origSpeaker === 'Bot'))
      && PLATFORM_LINES.botSide.test(m.text)) {
      setPlatform(m, platformKindFromText(m.text));
    }
  }
  // "CSAT follow-up asked:" names the platform question, whatever the bot line said.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.kind !== 'csat_followup_asked') continue;
    const prev = messages[i - 1];
    if (prev && (prev.speaker === 'Bot' || prev.kind === 'csat_followup_question')) {
      setPlatform(prev, { kind: 'csat_followup_question' });
    }
  }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const next = messages[i + 1];
    if (m.speaker !== 'User' || !PLATFORM_LINES.csatClick.test(m.text)) continue;
    if (next && (next.kind === 'csat_followup_answer' || PLATFORM_LINES.csatFollowupAnswered.test(next.text))) {
      setPlatform(m, { kind: 'csat_followup_click' });
    } else if (next && (next.kind === 'csat_answer' || PLATFORM_LINES.csatAnswered.test(next.text))) {
      setPlatform(m, { kind: 'csat_click' });
    }
  }
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.speaker !== 'Bot' || !PLATFORM_LINES.closedAfterCsat.test(m.text)) continue;
    if (precededByCsatNoThanks(messages, i)) setPlatform(m, { kind: 'closed_after_csat' });
  }
  for (const m of messages) {
    if (m.speaker === 'Platform' && !m.kind) Object.assign(m, platformKindFromText(m.text));
  }
  return messages;
}

// "assistant: ...\nuser: ..." -> [{ speaker, text }]; lines without a prefix continue the message above
export function parseTranscript(text) {
  const msgs = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(LINE_RE);
    if (m) msgs.push({ speaker: SPEAKERS[m[1].toLowerCase()], text: m[2] });
    else if (msgs.length) msgs[msgs.length - 1].text += '\n' + line;
  }
  msgs.forEach((m) => { m.text = m.text.trim(); });
  return msgs;
}

function csatFrom(evalCsat, rowCsat) {
  if (rowCsat === 'yes' || rowCsat === 'no') return rowCsat;
  const c = evalCsat;
  if (c && typeof c === 'object') {
    if (!c.given) return null;
    const raw = String(c.rating_raw ?? '').trim().toLowerCase();
    if (['yes', 'y', 'haan', '1'].includes(raw)) return 'yes';
    if (['no', 'n', 'nahi', '0'].includes(raw)) return 'no';
    return { positive: 'yes', negative: 'no' }[c.csat_sentiment] || null;
  }
  if (typeof c === 'string' && ['yes', 'no'].includes(c.toLowerCase())) return c.toLowerCase();
  return null;
}

function toolsFromCalls(calls) {
  return (calls || []).map((c) => ({
    tool: c.tool || null,
    intent: c.intent || null,
    result: c.result || null,
    error: c.error || null,
  }));
}

// "apna_chat_query:GET_JOB_STATUS,agent_handoff:-" -> tool list
function toolsFromString(s) {
  return list(s).map((part) => {
    const [tool, intent] = part.split(':');
    return { tool, intent: intent && intent !== '-' ? intent : null, result: null, error: null };
  });
}

// ---------- normalisation ----------

function fromRaw(rec) {
  const payload = rec.payload || {};
  const bm = rec.blueMachines || {};
  const variables = rec.variables || {};
  const ev = (rec.eval && typeof rec.eval === 'object') ? rec.eval : (payload.eval && typeof payload.eval === 'object' ? payload.eval : null);
  const hasEval = !!(ev && Array.isArray(ev.turn_by_turn));
  const ident = (ev && ev.identity) || {};
  const hh = (ev && ev.human_handoff) || {};
  const rf = (ev && ev.resolution_feedback) || {};
  const transcriptText = rec.transcript || (payload.agentInteractionData || {}).transcript || '';
  const turns = hasEval ? ev.turn_by_turn.map((t) => ({
    no: t.turn,
    userInput: t.user_input ?? null,
    botOutput: t.bot_output ?? null,
    replyType: t.reply_type || null,
    score: num(t.turn_score),
    whatWentWrong: evalText(t.what_went_wrong),
    tags: list(t.tags),
    tools: toolsFromCalls(t.tool_calls),
  })) : [];
  return {
    shape: 'raw',
    id: str(rec.conversationId) || str(payload.conversation_id) || str(rec._id),
    mongoId: str(rec._id),
    createdAt: asDate(rec.createdAt) || asDate(rec.updatedAt),
    durationSeconds: num(rec.durationSeconds) ?? num(rec.blueMachines && rec.blueMachines.durationSeconds),
    apnaEmployerId: str(payload.user_id) || str(rec.userId) || str(ident.apna_employer_id)
      || str(variables.apnaEmployerId) || str(variables.userId),
    employerId: str(ident.employer_id) || str(variables.employerId),
    userName: str(rec.userDisplayName) || str(rec.blueMachines && rec.blueMachines.userDisplayName)
      || str(payload.user_name) || str(ident.user_name) || str(ident.employer_name),
    agentName: str(bm.agentName),
    statusType: str(bm.statusType),
    interactionEnvironment: str(bm.interactionEnvironment),
    phoneNumber: str(rec.userPhoneNumber) || str(rec.blueMachines && rec.blueMachines.userPhoneNumber)
      || str(payload.user_phone_number) || str(payload.phone_number) || str(ident.phone_number),
    companyName: str(ident.company_name) || str(variables.companyName),
    sessionId: str(payload.session_id) || str(ident.session_id),
    entryPage: str(ev && ev.entry_page) || str(variables.apnaSupportPage),
    messages: parseTranscript(transcriptText),
    humanMessages: Array.isArray(rec.humanTranscript) ? rec.humanTranscript : [],
    humanTimeline: Array.isArray(rec.humanTimeline) ? rec.humanTimeline : [],
    toolCalls: Array.isArray(rec.toolCalls) ? rec.toolCalls : [],
    handoffEvents: Array.isArray(rec.handoffEvents) ? rec.handoffEvents : [],
    handoffLog: Array.isArray(rec.handoffLog) ? rec.handoffLog : [],
    preloadJobs: preloadedJobs(variables.jobs),
    onUnlimited: unlimitedPlan(variables.accounts),
    isBanned: booleanCell(variables.isBanned),
    humanHandoff: bm.hasHumanHandoff === true,
    handoffAgentName: str(bm.handoffAgentName),
    handoffPhase: str(bm.handoffPhase),
    handoffMessageCount: num(bm.handoffMessageCount),
    handoffRequestedAt: asDate(bm.handoffRequestedAt),
    handoffHumanActiveAt: asDate(bm.handoffHumanActiveAt),
    handoffResolvedAt: asDate(bm.handoffResolvedAt),
    hasEval,
    evalVersion: str(ev && ev.eval_version),
    score5: hasEval ? num(ev.score) : null,
    helpfulness10: hasEval ? num(ev.helpfulness_10) : null,
    botScorePct: null, // computed from turns below
    outcome: hasEval ? str(ev.outcome) : null,
    primaryIntent: hasEval ? str(ev.primary_intent) : null,
    sentimentEnd: hasEval ? str(ev.employer_sentiment_end) : null,
    languages: hasEval ? list(ev.languages) : [],
    flagForReview: hasEval ? !!ev.flag_for_review : null,
    failureTags: hasEval ? list(ev.failure_tags) : [],
    evalHandoff: hasEval ? yesNo(hh.happened) : null,
    handoffReason: str(hh.reason),
    agentJoined: yesNo(hh.agent_joined),
    resolvedByEmployer: str(rf.last_response),
    resolutionFeedback: rf,
    evalCsat: csatFrom(ev && ev.csat, bm.csat),
    evalHandoffRequests: Array.isArray(hh.requests) ? hh.requests : [],
    missedHandoffs: Array.isArray(ev && ev.missed_handoffs) ? ev.missed_handoffs : [],
    jobCount: (() => { const n = Number(variables.jobCount); return Number.isFinite(n) ? n : null; })(),
    preloadAccounts: preloadedJobs(variables.accounts),
    summary: evalText(ev && ev.summary),
    whatWentWrong: evalText(ev && ev.what_went_wrong),
    fixSuggestion: evalText(ev && ev.fix_suggestion),
    checks: (ev && ev.checks) || {},
    systemIssues: [
      ...((ev && Array.isArray(ev.system_issues)) ? ev.system_issues : []),
      ...(bm.modelFallbacks || []).map((f) => ({
        text: `AI model fallback: ${f.failed} → ${f.to}`,
      })),
    ],
    turns,
    raw: rec,
  };
}

function fromFlat(rec) {
  const meta = rec.metadata || {};
  const ident = meta.identity || {};
  const hh = meta.human_handoff || {};
  const hasEval = rec.has_evaluation === 'yes';
  let messages = Array.isArray(rec.transcript_json) && rec.transcript_json.length
    ? [...rec.transcript_json].sort((a, b) => (a.seq || 0) - (b.seq || 0)).map((m) => ({ speaker: m.speaker, text: String(m.text || '').trim() }))
    : parseTranscript(rec.transcript);
  if (Array.isArray(rec.human_transcript_json) && rec.human_transcript_json.length) {
    const known = new Set(messages.map((m) => m.speaker + '|' + m.text));
    rec.human_transcript_json.forEach((m) => {
      const msg = { speaker: m.speaker || 'Agent', text: String(m.text || '').trim() };
      if (!known.has(msg.speaker + '|' + msg.text)) messages.push(msg);
    });
  }
  const turns = (rec.turns || []).map((t) => ({
    no: t.turn_no ?? t.turn,
    userInput: t.user_input ?? null,
    botOutput: t.bot_output ?? null,
    replyType: t.reply_type || null,
    score: num(t.turn_score),
    whatWentWrong: evalText(t.what_went_wrong),
    tags: list(t.tags),
    tools: Array.isArray(t.tool_calls_json) && t.tool_calls_json.length ? toolsFromCalls(t.tool_calls_json) : toolsFromString(t.tools_used),
  }));
  const botSessionSeconds = num(rec.bot_session_seconds);
  const humanSessionSeconds = num(rec.human_session_seconds);
  const durationSeconds = num(rec.duration_seconds)
    ?? (botSessionSeconds !== null || humanSessionSeconds !== null ? (botSessionSeconds || 0) + (humanSessionSeconds || 0) : null);
  return {
    shape: 'flat',
    id: str(rec.conversation_id) || str(rec.conversationId) || str(rec._id),
    mongoId: str(rec._id),
    createdAt: asDate(rec.received_at_utc) || asDate(rec.createdAt) || asDate(rec.started_at_utc),
    durationSeconds,
    apnaEmployerId: str(rec.apna_employer_id) || str(ident.apna_employer_id),
    employerId: str(rec.employer_id) || str(ident.employer_id),
    userName: str(rec.user_display_name) || str(rec.user_name) || str(ident.user_name) || str(ident.employer_name),
    agentName: str(rec.agent_name),
    statusType: str(rec.status_type) || str(rec.statusType),
    interactionEnvironment: str(rec.interaction_environment),
    phoneNumber: str(rec.user_phone_number) || str(rec.phone_number) || str(ident.phone_number),
    companyName: str(rec.company_name) || str(ident.company_name),
    sessionId: str(rec.session_id) || str(ident.session_id),
    entryPage: str(rec.entry_page),
    messages,
    humanMessages: [],
    humanTimeline: [],
    onUnlimited: false,
    isBanned: null,
    toolCalls: [],
    handoffEvents: [],
    humanHandoff: !!(rec.human_transcript_json && rec.human_transcript_json.length),
    handoffAgentName: str(rec.handoff_agent_name),
    handoffPhase: str(rec.handoff_phase),
    handoffMessageCount: num(rec.handoff_message_count),
    handoffRequestedAt: asDate(rec.handoff_requested_at),
    handoffHumanActiveAt: asDate(rec.handoff_human_active_at),
    handoffResolvedAt: asDate(rec.handoff_resolved_at),
    hasEval,
    evalVersion: str(rec.eval_version),
    score5: num(rec.overall_score_5),
    helpfulness10: num(rec.helpfulness_10),
    botScorePct: num(rec.bot_score_pct),
    outcome: str(rec.outcome),
    primaryIntent: str(rec.primary_intent),
    sentimentEnd: str(rec.sentiment_end),
    languages: list(rec.languages),
    flagForReview: hasEval ? rec.flag_for_review === 'yes' : null,
    failureTags: list(rec.failure_tags),
    evalHandoff: yesNo(rec.agent_handoff),
    handoffReason: str(rec.handoff_reason),
    agentJoined: yesNo(rec.agent_joined),
    resolvedByEmployer: str(rec.resolved_by_employer),
    resolutionFeedback: (meta.resolution_feedback && typeof meta.resolution_feedback === 'object') ? meta.resolution_feedback : {},
    evalCsat: csatFrom(meta.csat, rec.csat),
    evalHandoffRequests: Array.isArray((meta.human_handoff || {}).requests) ? meta.human_handoff.requests : [],
    missedHandoffs: Array.isArray(meta.missed_handoffs) ? meta.missed_handoffs : [],
    jobCount: num(rec.job_count),
    preloadAccounts: [],
    summary: evalText(rec.summary),
    whatWentWrong: evalText(rec.what_went_wrong),
    fixSuggestion: evalText(rec.fix_suggestion),
    checks: meta.checks || {},
    systemIssues: Array.isArray(meta.system_issues) ? meta.system_issues : [],
    turns,
    botSessionSeconds,
    humanSessionSeconds,
    raw: rec,
  };
}

// Platform "Was your query resolved?" and the bot's own "Did this resolve your query?",
// in transcript order. A question's window ends at the next question. A platform button
// in the window wins; otherwise the first employer message before the next Bot line.
function applyBotCsatCapture(c) {
  const msgs = c.messages || [];
  const events = c.platformEvents || [];
  const asked = [
    ...events.filter((e) => e.kind === 'csat_asked').map((e) => ({ index: e.index, origin: 'platform' })),
    ...msgs.map((m, index) => (
      m.speaker === 'Bot' && BOT_LINES.resolveQuestion.test(m.text || '') ? { index, origin: 'bot' } : null
    )).filter(Boolean),
  ].sort((a, b) => a.index - b.index);
  const questions = asked.map((q, qi) => {
    const start = q.index;
    const end = qi + 1 < asked.length ? asked[qi + 1].index : msgs.length;
    const button = events.find((e) => e.kind === 'csat_answer' && e.index > start && e.index < end);
    if (button) return { origin: q.origin, state: button.answer, source: 'button', text: null, answerIndex: button.index };
    let typed = null;
    let typedAt = null;
    for (let i = start + 1; i < end; i++) {
      const m = msgs[i];
      if (m.speaker === 'Bot') break;
      if (m.speaker === 'User') { typed = m; typedAt = i; break; }
    }
    if (!typed) return { origin: q.origin, state: 'no_answer', source: null, text: null, answerIndex: null };
    const classified = classifyTypedCsat(typed.text);
    if (classified === 'yes' || classified === 'no') {
      return { origin: q.origin, state: classified, source: 'typed', text: typed.text, answerIndex: typedAt };
    }
    return { origin: q.origin, state: 'other', source: 'typed', text: typed.text, answerIndex: typedAt };
  });
  const lastYn = [...questions].reverse().find((q) => q.state === 'yes' || q.state === 'no');
  c.botCsat = lastYn ? lastYn.state : null;
  c.botCsatSource = lastYn ? lastYn.source : null;
  const rf = c.resolutionFeedback || {};
  const evalSource = String(rf.answer_source || '').toLowerCase();
  if (lastYn && (evalSource === 'button' || evalSource === 'typed')) c.botCsatSource = evalSource;
  if (lastYn && lastYn.source === 'typed') c.botCsatTypedText = lastYn.text;
  else if (!lastYn) {
    const other = [...questions].reverse().find((q) => q.state === 'other');
    c.botCsatTypedText = other ? other.text : null;
  } else c.botCsatTypedText = null;
  if (lastYn) c.botCsatState = lastYn.state;
  else if (questions.some((q) => q.state === 'other')) c.botCsatState = 'other';
  else if (questions.length) c.botCsatState = 'no_answer';
  else c.botCsatState = 'not_asked';
  const counted = lastYn || questions[0] || null;
  c.botCsatAskedBy = counted ? counted.origin : null;
  c.botCsatAnswerIndex = lastYn && Number.isInteger(lastYn.answerIndex) ? lastYn.answerIndex : null;
}

const END_EVENTS = ['resolved', 'closed', 'timed_out', 'failed'];

// One ending per chat. First match wins. TIMED_OUT and FAILED are not endings.
export function chatEndReason(c) {
  const phase = String(c.handoffPhase || '').toUpperCase();
  const timeline = Array.isArray(c.humanTimeline) ? c.humanTimeline : [];
  const ends = timeline
    .filter((item) => item.type === 'event' && END_EVENTS.includes(item.event))
    .map((item) => item.event);
  const logEnds = (c.handoffLog || []).filter((event) => END_EVENTS.includes(event));
  const lastEnd = (ends.length ? ends : logEnds).at(-1) || null;
  const anyResolved = phase === 'RESOLVED' || ends.includes('resolved') || logEnds.includes('resolved');
  if (phase === 'CLOSED_BY_USER' || lastEnd === 'closed') return 'employer_closed';
  if (anyResolved) return 'agent_resolved';
  let lastJoin = -1;
  timeline.forEach((item, i) => {
    if (item.type === 'event' && item.event === 'human_active') lastJoin = i;
  });
  if (lastJoin >= 0) {
    const after = timeline.slice(lastJoin + 1).some((item) => item.type === 'event' && END_EVENTS.includes(item.event));
    if (!after) return 'agent_never_closed';
  } else if (phase === 'HUMAN_ACTIVE') {
    return 'agent_never_closed';
  }
  const idle = (c.messages || []).some((m) => m.kind === 'idle_timeout' || PLATFORM_LINES.idleTimeout.test(m.text || ''));
  if (idle) return 'idle_timeout';
  return 'no_end_signal';
}

export function idleSilenceSeconds(c) {
  let seconds = null;
  for (const m of c.messages || []) {
    const text = String(m.text || '');
    if (m.kind !== 'idle_timeout' && !PLATFORM_LINES.idleTimeout.test(text)) continue;
    const match = text.match(/\((\d+)\s*s\)/i);
    if (match) seconds = Number(match[1]);
  }
  return seconds;
}

export function chatEndedPhrase(c) {
  if (c && c.endReason === 'idle_timeout') {
    const seconds = idleSilenceSeconds(c);
    if (seconds != null) return `idle timeout after ${Math.round(seconds / 60)} min of silence`;
    return 'idle timeout';
  }
  return END_REASON_LABEL[c && c.endReason] || END_REASON_LABEL.no_end_signal;
}

// Derived facts used by the audit rules and the screens
function enrich(c) {
  markPlatform(c.messages);
  const msgs = c.messages;
  const humanMsgs = Array.isArray(c.humanMessages) ? c.humanMessages : [];
  c.toolCalls = Array.isArray(c.toolCalls) ? c.toolCalls : [];
  c.handoffEvents = Array.isArray(c.handoffEvents) ? c.handoffEvents : [];
  c.handoffLog = Array.isArray(c.handoffLog) ? c.handoffLog : [];
  c.preloadJobs = Array.isArray(c.preloadJobs) ? c.preloadJobs : [];
  c.preloadAccounts = Array.isArray(c.preloadAccounts) ? c.preloadAccounts : [];
  c.evalHandoffRequests = Array.isArray(c.evalHandoffRequests) ? c.evalHandoffRequests : [];
  c.missedHandoffs = Array.isArray(c.missedHandoffs) ? c.missedHandoffs : [];
  // A credits result in the chat can show the subscription too
  c.onUnlimited = !!c.onUnlimited || c.toolCalls.some((call) => /plan_type\\?"\s*:\s*\\?"apna Unlimited/i.test(String(call.output || '')));
  const { date, time } = toIST(c.createdAt);
  c.dateIST = date;
  c.timeIST = time;
  // The prompt the bot ran on: evalVersion, or "Old Text prompt" for v126+ evaluators before 16 Dec 12:40 IST
  c.promptVersion = promptVersionOf(c);
  c.inSupportHours = isSupportHoursIST(time);
  c.userMessages = msgs.filter((m) => m.speaker === 'User').length;
  c.botMessages = msgs.filter((m) => m.speaker === 'Bot').length;
  c.agentMessages = msgs.filter((m) => m.speaker === 'Agent').length
    + humanMsgs.filter((m) => m.speaker === 'Agent').length;
  // bot replies after the employer's first message (the welcome line is not a reply)
  const firstUser = msgs.findIndex((m) => m.speaker === 'User');
  c.botReplies = firstUser < 0 ? 0 : msgs.slice(firstUser).filter((m) => m.speaker === 'Bot').length;
  // Set again once bot and human CSAT clicks are known. A click is not a typed message.
  const lastSpoken = [...msgs].reverse().find((m) => m.speaker !== 'Platform');
  c.lastSpeaker = lastSpoken ? lastSpoken.speaker : null;
  c.platformEvents = msgs.map((m, index) => (m.speaker === 'Platform'
    ? { index, kind: m.kind, answer: m.answer || null, reason: m.reason || null, text: m.text }
    : null)).filter(Boolean);

  // Answers to "Did this resolve your query?"
  c.resolveAnswers = [];
  msgs.forEach((m, i) => {
    if (m.speaker !== 'Bot' || !BOT_LINES.resolveQuestion.test(m.text)) return;
    const reply = msgs.slice(i + 1).find((x) => x.speaker !== 'Bot' && x.speaker !== 'Platform');
    if (!reply || reply.speaker !== 'User') { c.resolveAnswers.push({ index: i, answer: 'no_reply' }); return; }
    const idx = msgs.indexOf(reply);
    let answer = 'other';
    if (ANSWER.no.test(reply.text)) answer = 'no';
    else if (ANSWER.yes.test(reply.text)) answer = 'yes';
    c.resolveAnswers.push({ index: idx, answer, text: reply.text });
  });
  c.closingSent = msgs.some((m) => m.speaker === 'Bot' && BOT_LINES.closing.test(m.text));

  // Tie raw BlueMachines calls to the User: line that triggered each one (platform
  // lines that were raw User: lines stay in this index; synthesized bracketed blocks do not).
  const userIndices = msgs.map((m, i) => (
    m.origSpeaker === 'User' && !SYNTHESIZED_PLATFORM_KINDS.has(m.kind) ? i : -1
  )).filter((i) => i >= 0);
  c.toolCalls = c.toolCalls.map((call) => ({
    ...call,
    messageIndex: Number.isInteger(call.messageIndex)
      ? call.messageIndex
      : (userIndices[Math.max(0, Number(call.userMessageNo || 1) - 1)] ?? -1),
  }));
  c.csatRequests = c.toolCalls.filter((call) => call.tool === 'request_csat')
    .map((call) => ({ messageIndex: call.messageIndex, latencyMs: call.latencyMs, output: call.output }));

  // Handoff: evaluator evidence, raw tool calls, lifecycle events, timestamps, or an agent message.
  const evaluatorToolHandoff = c.turns.some((t) => t.tools.some((x) => x.tool === 'agent_handoff'));
  const rawHandoffCalls = c.toolCalls.filter((call) => call.tool === 'agent_handoff');
  const lastRawHandoff = rawHandoffCalls[rawHandoffCalls.length - 1] || null;
  const lastOutput = String(lastRawHandoff?.output || '');
  const event = (name) => c.handoffEvents.includes(name);
  const lineHandoff = msgs.some((m) => m.speaker === 'Bot' && BOT_LINES.handoff.test(m.text));
  const closedLine = msgs.some((m) => m.speaker === 'Bot' && BOT_LINES.supportClosed.test(m.text));
  const hasToolData = c.turns.length > 0 || c.toolCalls.length > 0;
  c.handoff = !!(c.evalHandoff || evaluatorToolHandoff || rawHandoffCalls.length
    || c.humanHandoff || c.handoffRequestedAt || event('requested') || c.agentMessages > 0);
  if (!hasToolData && lineHandoff) c.handoff = true; // Raw Mongo transcripts have no tool evidence.

  const agentJoined = c.agentMessages > 0 || c.agentJoined || event('human_active') || c.handoffHumanActiveAt;
  const supportClosedOutput = /closed right now|reopens at/i.test(lastOutput);
  if (agentJoined) c.handoffStatus = 'agent_joined';
  else if (c.handoff && (supportClosedOutput || closedLine || c.outcome === 'handoff_closed_hours')) c.handoffStatus = 'support_closed';
  else if (c.handoff) c.handoffStatus = 'requested';
  else if (lineHandoff) c.handoffStatus = 'said_only';
  else c.handoffStatus = 'none';

  const waits = rawHandoffCalls.map((call) => Number(call.latencyMs)).filter(Number.isFinite);
  c.handoffWaitSeconds = waits.length ? Math.round(Math.max(...waits) / 1000) : null;
  c.handoffDetail = null;
  if (c.handoffStatus === 'requested') {
    if (/human support could not be reached/i.test(lastOutput)) {
      c.handoffDetail = 'Support could not be reached';
    } else if (/support service is temporarily unavailable/i.test(lastOutput)) {
      c.handoffDetail = 'Support service unavailable';
    } else if (lastRawHandoff && !lastOutput.trim() && !event('requested')) {
      const waited = c.handoffWaitSeconds === null ? '' : ` after ${c.handoffWaitSeconds} s`;
      c.handoffDetail = `No result${waited}, no Freshchat request (usually the employer did not accept the handoff prompt)`;
    } else if (event('failed')) {
      c.handoffDetail = 'Freshchat failed the request and the bot resumed, with no result sent to the bot';
    } else if (event('requested') && !event('assigned') && !event('human_active')) {
      c.handoffDetail = 'Sent to Freshchat, no agent assigned';
    }
  }

  if (c.botScorePct === null) {
    const scores = c.turns.map((t) => t.score).filter((s) => s !== null);
    c.botScorePct = scores.length ? Math.round((1000 * scores.reduce((a, b) => a + b, 0)) / (5 * scores.length)) / 10 : null;
  }
  c.isTest = TEST_CONVERSATION_PATTERNS.some((re) => re.test(c.id || ''))
    || TEST_USER_IDS.has(c.apnaEmployerId || '')
    || /test/i.test(c.agentName || '')
    || !!(c.interactionEnvironment && c.interactionEnvironment.toUpperCase() !== 'LIVE');
  // Agent sessions and CSAT from the human-support transcript (BlueMachines CSV only).
  c.agentSessions = agentSessions(c);
  c.supportAgents = [...new Set(c.agentSessions.flatMap((s) => s.agents))];
  c.csatAsked = c.agentSessions.reduce((t, s) => t + s.csatAsked, 0);
  c.agentCsat = chatCsat(c.agentSessions);
  c.agentCsatSource = chatCsatSource(c.agentSessions);
  c.agentCsatState = chatCsatState(c.agentSessions);
  c.agentCsatTypedText = chatCsatTypedText(c.agentSessions);
  const botAnswers = c.platformEvents.filter((e) => e.kind === 'csat_answer');
  applyBotCsatCapture(c);
  const follow = (c.botCsatState === 'no' && Number.isInteger(c.botCsatAnswerIndex))
    ? followupForAnswer(c, c.botCsatAnswerIndex)
    : null;
  c.csatFollowup = follow ? (follow.answer || 'na') : null;
  const botClick = botAnswers.some((e) => e.answer === 'yes' || e.answer === 'no');
  const followClick = c.platformEvents.some((e) => e.kind === 'csat_followup_click'
    || (e.kind === 'csat_followup_answer' && (e.answer === 'yes' || e.answer === 'no')));
  const humanClick = c.agentSessions.some((s) => s.csatAnswerSource === 'button' && (s.csatAnswer === 'yes' || s.csatAnswer === 'no'));
  c.engaged = c.userMessages > 0 || botClick || followClick || humanClick;
  c.botCsatAsked = c.platformEvents.filter((e) => e.kind === 'csat_asked').length;
  c.botCsatNoMessage = c.userMessages === 0 && (c.botCsatAsked > 0 || c.botCsat !== null);
  c.botCsatTrigger = botCsatTriggerFromTranscript(c);
  c.evalCsat = c.evalCsat ?? null;

  c.handoffRequests = handoffRequests(c);
  const derived = deriveHandoffStatus(c, {
    agentJoined: !!(c.agentMessages > 0 || c.agentJoined || event('human_active') || c.handoffHumanActiveAt),
    lineHandoff,
    supportClosedOutput,
    closedLine,
  });
  if (c.handoffRequests.length) c.handoff = true;
  c.handoffStatus = derived.status;
  c.botCsatNotSentEarlier = (c.platformEvents || []).filter((e) => e.kind === 'csat_not_sent'
    && /earlier CSAT unanswered/i.test(`${e.reason || ''} ${e.text || ''}`)).length;
  const lastBotAnswer = botAnswers[botAnswers.length - 1];
  c.botCsatAfterClosed = !!(lastBotAnswer && (c.handoffRequests || []).some((r) => r.result === 'support_closed'
    && r.messageIndex < lastBotAnswer.index));

  c.endReason = chatEndReason(c);

  c.searchText = [c.id, c.apnaEmployerId, c.employerId, c.userName, c.phoneNumber, c.companyName, c.sessionId, c.primaryIntent,
    ...msgs.map((m) => m.text), ...humanMsgs.map((m) => m.text)].filter(Boolean).join(' ').toLowerCase();
  return c;
}

export function normalize(rec) {
  const isFlat = !rec.payload && (Array.isArray(rec.turns) || 'transcript_json' in rec || 'has_evaluation' in rec);
  return enrich(isFlat ? fromFlat(rec) : fromRaw(rec));
}

// How much of the chat a record holds: a later export of the same chat has more messages, handoff
// events and tool calls (for example the agent part finished after the earlier export was taken).
const contentSize = (c) => c.messages.length + (c.humanTimeline || []).length + (c.toolCalls || []).length;

// Keep one record per conversation: the most complete one. When only the shorter copy was evaluated,
// its evaluation is kept on the complete copy. Equal copies: the evaluated one, then the most recent.
function better(a, b) {
  const sa = contentSize(a);
  const sb = contentSize(b);
  if (sa !== sb) {
    const base = sa > sb ? a : b;
    const other = base === a ? b : a;
    if (!base.hasEval && other.hasEval && base.raw?._source === 'bluemachines_csv' && other.raw?.eval) {
      return normalize({ ...base.raw, eval: other.raw.eval });
    }
    return base;
  }
  if (a.hasEval !== b.hasEval) return a.hasEval ? a : b;
  const ta = a.createdAt ? a.createdAt.getTime() : 0;
  const tb = b.createdAt ? b.createdAt.getTime() : 0;
  return tb > ta ? b : a;
}

export function mergeConversations(existing, records) {
  const byId = new Map(existing.map((c) => [c.id, c]));
  let skipped = 0;
  let added = 0;
  let updated = 0;
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') { skipped++; continue; }
    let c;
    try { c = normalize(rec); } catch (e) { skipped++; continue; }
    if (!c.id) { skipped++; continue; }
    const prev = byId.get(c.id);
    if (!prev) {
      added++;
      byId.set(c.id, c);
      continue;
    }
    const kept = better(prev, c);
    if (kept !== prev) updated++;
    byId.set(c.id, kept);
  }
  const all = [...byId.values()].sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  const testPhoneNumbers = new Set(all
    .filter((c) => TEST_USER_IDS.has(c.apnaEmployerId || '') && c.phoneNumber)
    .map((c) => c.phoneNumber));
  all.forEach((c) => {
    if (c.phoneNumber && testPhoneNumbers.has(c.phoneNumber)) c.isTest = true;
  });
  return { conversations: all, skipped, added, updated };
}
