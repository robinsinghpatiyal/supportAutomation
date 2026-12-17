// Daily report counts and the Review drill-down. No DOM.
// Every cell count uses the same predicate as the chat list behind it.
// Display names come from METRICS (the sheet names).

import { END_REASON_LABEL, END_REASONS, NOT_HAPPENED_LABEL, OOO_HANDLING_LABEL, plainLabel } from './config.js';
import { cleanTranscript } from './exports.js';
import { METRICS } from './metrics.js';

const DASH = '—';

export const HANDSHAKE_FAILED_REASONS = [
  ['no_agent_in_hours', 'No agent picked up'],
  ['freshchat_failed', 'Freshchat failed'],
  ['closed_before_agent', 'Chat closed before an agent joined'],
  ['notice_not_accepted', 'Notice not accepted'],
  ['open_chat', 'Employer already has an open chat'],
  ['needed_not_requested', "Bot didn't request"],
  ['said_connecting_only', "Bot said 'connecting' only"],
  ['other', 'Other'],
];

export const OOO_MESSAGE_ISSUES = Object.entries(OOO_HANDLING_LABEL)
  .filter(([key]) => key !== 'correct')
  .map(([key, label]) => [`ooo_issue_${key}`, label]);

export const OOO_NOT_JUDGED_KEY = 'ooo_not_judged';
export const OOO_NOT_JUDGED_LABEL = 'Not judged (platform CSAT No)';

export const HUMAN_CSAT_NOT_SENT = [
  ['customer_ended', 'Customer ended', 'human_csat_not_sent_customer_ended'],
  ['agent_unresolved', "Agent didn't resolve", 'human_csat_not_sent_agent_unresolved'],
  ['still_open', 'Still open', 'human_csat_not_sent_still_open'],
  ['timed_out', 'Timed out', 'human_csat_not_sent_timed_out'],
  ['no_agent', 'No agent', 'human_csat_not_sent_no_agent'],
];

const NOT_SENT_FROM_OUTCOME = {
  closed: 'customer_ended',
  agent_unresolved: 'agent_unresolved',
  open: 'still_open',
  timed_out: 'timed_out',
  resolved: 'still_open',
  failed: 'no_agent',
  no_agent: 'no_agent',
  no_reply: 'no_agent',
};

export const REPORT_COUNT_KEYS = [
  'total_chats',
  'typed_chats',
  'opened',
  'ooo_chats',
  'wh_chats',
  'bot_resolved',
  'bot_resolved_ooo',
  'bot_resolved_wh',
  'handshake_total',
  'handshake_needed_ooo',
  'handshake_done',
  'handshake_failed_wh',
  'handshake_needed_or_requested',
  'handshake_requested',
  ...HANDSHAKE_FAILED_REASONS.map(([reason]) => `handshake_failed_wh_${reason}`),
  'bot_csat_triggered',
  'bot_csat_yes',
  'bot_csat_no',
  'bot_csat_no_to_human',
  'bot_csat_na',
  'bot_csat_after_inactivity',
  'bot_csat_yes_inactive',
  'bot_csat_no_inactive',
  'bot_csat_na_inactive',
  'bot_csat_after_ack',
  'bot_csat_yes_ack',
  'bot_csat_no_ack',
  'bot_csat_na_ack',
  'bot_csat_asked_by_bot',
  'bot_csat_yes_bot',
  'bot_csat_no_bot',
  'bot_csat_na_bot',
  'bot_csat_after_other',
  'bot_csat_yes_other',
  'bot_csat_no_other',
  'bot_csat_na_other',
  'csat_followup_yes',
  'csat_followup_no',
  'csat_followup_na',
  'csat_no_new_flow',
  'human_csat_triggered',
  'human_csat_yes',
  'human_csat_no',
  'human_csat_na',
  'human_csat_on_joined',
  ...HUMAN_CSAT_NOT_SENT.map(([, , key]) => key),
  'ooo_message_correct',
  ...OOO_MESSAGE_ISSUES.map(([key]) => key),
  OOO_NOT_JUDGED_KEY,
  ...END_REASONS.map((reason) => reason.count),
];

function col(key, group) {
  const m = METRICS[key];
  return { key, label: m ? m.label : key, group };
}

// On-screen table, left to right. Date is not a count.
export const REPORT_COLUMNS = [
  col('date', ''),
  col('typed_chats', ''),
  col('bot_resolved', 'Bot Resolved'),
  col('bot_resolved_ooo', 'Bot Resolved'),
  col('bot_resolved_wh', 'Bot Resolved'),
  col('handshake_total', 'Handshake'),
  col('handshake_needed_ooo', 'Handshake'),
  col('handshake_done', 'Handshake'),
  col('bot_csat_triggered', 'Bot CSAT'),
  col('bot_csat_yes', 'Bot CSAT'),
  col('bot_csat_no', 'Bot CSAT'),
  col('bot_csat_no_to_human', 'Bot CSAT'),
  col('bot_csat_na', 'Bot CSAT'),
  col('human_csat_triggered', 'Human connect CSAT'),
  col('human_csat_yes', 'Human connect CSAT'),
  col('human_csat_no', 'Human connect CSAT'),
  col('human_csat_na', 'Human connect CSAT'),
];

export const REPORT_GROUPS = [
  { title: '', span: 2 },
  { title: 'Bot Resolved', span: 3 },
  { title: 'Handshake', span: 3 },
  { title: 'Bot CSAT', span: 5 },
  { title: 'Human connect CSAT', span: 4 },
];

export const REPORT_CELL_LABELS = {
  ...Object.fromEntries(Object.values(METRICS).map((m) => [m.key, m.label])),
  ...Object.fromEntries(OOO_MESSAGE_ISSUES),
  [OOO_NOT_JUDGED_KEY]: OOO_NOT_JUDGED_LABEL,
};

export const REPORT_DRILL_KEYS = [
  'conversation_id',
  'date_ist',
  'time_ist',
  'conversation_seconds',
  'employer_name',
  'employer_number',
  'apna_employer_id',
  'company_name',
  'entry_page',
  'employer_messages',
  'bot_replies',
  'agent_messages',
  'handoff',
  'transcript',
  'chat_type',
  'bot_csat_sent',
  'bot_csat_response',
  'human_csat_triggered',
  'human_csat_response',
  'human_csat_not_sent_reason',
  'end_reason',
];

export const REPORT_DRILL_HEADERS = [
  'conversation_id',
  'date_ist',
  'time_ist',
  'conversation_seconds',
  'employer_name',
  'employer_number',
  'apna_employer_id',
  'company_name',
  'entry_page',
  'employer_messages',
  'bot_replies',
  'agent_messages',
  'handoff',
  'Transcript',
  'Chat type',
  'BOT CSAT Sent',
  'BOT CSAT response',
  'Human CSAT Triggered',
  'Human CSAT Response',
  'Human CSAT not sent reason',
  'Chat end reason',
];

export const DASHBOARD_GROUPS = [
  {
    id: 'bot_inactive',
    title: 'Total CSAT triggered for bot conversation after inactivity',
    keys: ['bot_csat_after_inactivity', 'bot_csat_yes_inactive', 'bot_csat_no_inactive', 'bot_csat_na_inactive'],
  },
  {
    id: 'bot_ack',
    title: 'Total CSAT triggered for bot conversation after acknowledgement',
    keys: ['bot_csat_after_ack', 'bot_csat_yes_ack', 'bot_csat_no_ack', 'bot_csat_na_ack'],
  },
  {
    id: 'bot_question',
    title: 'Total CSAT triggered for bot conversation, asked by the bot',
    keys: ['bot_csat_asked_by_bot', 'bot_csat_yes_bot', 'bot_csat_no_bot', 'bot_csat_na_bot'],
  },
  {
    id: 'bot_other',
    title: 'Total CSAT triggered for bot conversation after another trigger',
    keys: ['bot_csat_after_other', 'bot_csat_yes_other', 'bot_csat_no_other', 'bot_csat_na_other'],
  },
  {
    id: 'csat_followup',
    title: 'CSAT No follow-up',
    keys: ['csat_followup_yes', 'csat_followup_no', 'csat_followup_na'],
  },
  {
    id: 'failed_wh',
    title: 'Handshake failed working hrs Count',
    keys: ['handshake_failed_wh', ...HANDSHAKE_FAILED_REASONS.map(([reason]) => `handshake_failed_wh_${reason}`)],
  },
  {
    id: 'ooo_message',
    title: 'Out-of-hours message',
    keys: ['ooo_message_correct'],
  },
  {
    id: 'human_not_sent',
    title: 'Human CSAT not sent',
    keys: HUMAN_CSAT_NOT_SENT.map(([, , key]) => key),
  },
];

export const DASHBOARD_FIELDS = DASHBOARD_GROUPS.flatMap((g) => g.keys.map((key) => {
  const m = METRICS[key] || {};
  const shared = DASHBOARD_GROUPS.flatMap((group) => group.keys)
    .filter((k) => (METRICS[k] || {}).label === m.label).length > 1;
  const header = shared && m.group ? `${m.group} · ${m.label}` : (m.label || key);
  return { key, label: m.label || key, help: m.help || '', group: g.title, header, csv: header };
}));

function disp(c) {
  return (c && c.disposition) || {};
}

function agentJoined(c) {
  return !!(c && c.disposition && c.disposition.happened);
}

function isEngaged(c) {
  return !!(c && c.engaged);
}

export function handshakeNeededOoo(c) {
  if (!c || agentJoined(c)) return false;
  const d = disp(c);
  if (d.neededWhileClosed) return true;
  return (c.handoffRequests || []).some((r) => r.notHappenedReason === 'support_closed');
}

function oooMessagePart(c) {
  if (!isEngaged(c) || !handshakeNeededOoo(c)) return null;
  const handling = disp(c).oooHandling;
  if (handling === 'correct') return 'correct';
  if (handling && OOO_HANDLING_LABEL[handling]) return handling;
  return 'not_judged';
}

function personNeededOrRequested(c) {
  const d = disp(c);
  if (d.needed && d.needed !== 'not_needed') return true;
  if (d.requested && d.requested !== 'not_needed') return true;
  return (c.handoffRequests || []).length > 0;
}

export function handshakeFailedWh(c) {
  return isEngaged(c) && !agentJoined(c) && !handshakeNeededOoo(c) && personNeededOrRequested(c);
}

function failedReasonKey(c) {
  const reason = disp(c).notHappenedReason || 'other';
  return HANDSHAKE_FAILED_REASONS.some(([key]) => key === reason) ? reason : 'other';
}

function botCsatTriggered(c) {
  return isEngaged(c) && !!c.botCsatState && c.botCsatState !== 'not_asked';
}

function humanCsatTriggered(c) {
  return isEngaged(c) && Number(c.csatAsked) > 0;
}

function sessionJoined(s) {
  return !!(s && (s.humanActiveAt || s.agentMessages > 0 || s.outcome === 'resolved' || s.outcome === 'agent_unresolved'));
}

export function humanCsatNotSentReason(c) {
  if (!c || Number(c.csatAsked) > 0) return null;
  const joined = (c.agentSessions || []).filter(sessionJoined);
  if (!agentJoined(c) || !joined.length) return 'no_agent';
  const last = joined[joined.length - 1];
  return NOT_SENT_FROM_OUTCOME[last.outcome] || 'no_agent';
}

export function humanCsatNotSentLabel(c) {
  if (!c || Number(c.csatAsked) > 0) return DASH;
  const reason = humanCsatNotSentReason(c);
  const row = HUMAN_CSAT_NOT_SENT.find(([key]) => key === reason);
  return row ? row[1] : 'No agent';
}

function handshakeRequested(c) {
  if (!isEngaged(c)) return false;
  const d = disp(c);
  if (d.requested === 'bot' || d.requested === 'platform_csat_no') return true;
  return (c.handoffRequests || []).some((r) => r.source === 'bot' || r.source === 'csat_no');
}

function botTrigger(c, trigger) {
  return botCsatTriggered(c) && c.botCsatTrigger === trigger;
}

function botCsatNoToHuman(c) {
  if (!botCsatTriggered(c) || c.botCsatState !== 'no') return false;
  const reqs = c.handoffRequests || [];
  if (c.csatFollowup) {
    return c.csatFollowup === 'yes' && reqs.some((r) => r.trigger === 'csat_followup_yes' && r.happened === true);
  }
  if (reqs.some((r) => r.source === 'csat_no' && r.happened === true)) return true;
  // Send message flow (prod V342): the platform offers support after the No and the bot connects on a yes.
  const offered = (c.messages || []).some((m) => m.kind === 'csat_no_offer');
  if ((c.botCsatAskedBy !== 'bot' && !offered) || !Number.isInteger(c.botCsatAnswerIndex)) return false;
  const at = c.botCsatAnswerIndex;
  return reqs.some((r) => r.source === 'bot' && r.happened === true
    && Number.isInteger(r.messageIndex) && r.messageIndex >= at);
}

const PREDICATES = {
  total_chats: () => true,
  typed_chats: (c) => isEngaged(c),
  opened: (c) => !isEngaged(c),
  ooo_chats: (c) => isEngaged(c) && c.inSupportHours === false,
  wh_chats: (c) => isEngaged(c) && c.inSupportHours === true,
  bot_resolved: (c) => isEngaged(c) && !agentJoined(c),
  bot_resolved_ooo: (c) => isEngaged(c) && !agentJoined(c) && c.inSupportHours === false,
  bot_resolved_wh: (c) => isEngaged(c) && !agentJoined(c) && c.inSupportHours === true,
  handshake_needed_ooo: (c) => isEngaged(c) && handshakeNeededOoo(c),
  handshake_done: (c) => isEngaged(c) && agentJoined(c),
  handshake_failed_wh: (c) => handshakeFailedWh(c),
  handshake_total: (c) => (isEngaged(c) && handshakeNeededOoo(c)) || (isEngaged(c) && agentJoined(c)),
  handshake_needed_or_requested: (c) => (isEngaged(c) && handshakeNeededOoo(c)) || handshakeFailedWh(c) || (isEngaged(c) && agentJoined(c)),
  handshake_requested: (c) => handshakeRequested(c),
  bot_csat_triggered: (c) => botCsatTriggered(c),
  bot_csat_yes: (c) => botCsatTriggered(c) && c.botCsatState === 'yes',
  bot_csat_no: (c) => botCsatTriggered(c) && c.botCsatState === 'no',
  bot_csat_no_to_human: (c) => botCsatNoToHuman(c),
  bot_csat_na: (c) => botCsatTriggered(c) && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  csat_no_new_flow: (c) => botCsatTriggered(c) && c.botCsatState === 'no' && !!c.csatFollowup,
  csat_followup_yes: (c) => botCsatTriggered(c) && c.csatFollowup === 'yes',
  csat_followup_no: (c) => botCsatTriggered(c) && c.csatFollowup === 'no',
  csat_followup_na: (c) => botCsatTriggered(c) && c.csatFollowup === 'na',
  bot_csat_after_inactivity: (c) => botTrigger(c, 'timer'),
  bot_csat_yes_inactive: (c) => botTrigger(c, 'timer') && c.botCsatState === 'yes',
  bot_csat_no_inactive: (c) => botTrigger(c, 'timer') && c.botCsatState === 'no',
  bot_csat_na_inactive: (c) => botTrigger(c, 'timer') && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  bot_csat_after_ack: (c) => botTrigger(c, 'after_ack'),
  bot_csat_yes_ack: (c) => botTrigger(c, 'after_ack') && c.botCsatState === 'yes',
  bot_csat_no_ack: (c) => botTrigger(c, 'after_ack') && c.botCsatState === 'no',
  bot_csat_na_ack: (c) => botTrigger(c, 'after_ack') && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  bot_csat_asked_by_bot: (c) => botTrigger(c, 'bot_question'),
  bot_csat_yes_bot: (c) => botTrigger(c, 'bot_question') && c.botCsatState === 'yes',
  bot_csat_no_bot: (c) => botTrigger(c, 'bot_question') && c.botCsatState === 'no',
  bot_csat_na_bot: (c) => botTrigger(c, 'bot_question') && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  bot_csat_after_other: (c) => botTrigger(c, 'other'),
  bot_csat_yes_other: (c) => botTrigger(c, 'other') && c.botCsatState === 'yes',
  bot_csat_no_other: (c) => botTrigger(c, 'other') && c.botCsatState === 'no',
  bot_csat_na_other: (c) => botTrigger(c, 'other') && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  human_csat_triggered: (c) => humanCsatTriggered(c),
  human_csat_yes: (c) => humanCsatTriggered(c) && c.agentCsatState === 'yes',
  human_csat_no: (c) => humanCsatTriggered(c) && c.agentCsatState === 'no',
  human_csat_na: (c) => humanCsatTriggered(c) && c.agentCsatState !== 'yes' && c.agentCsatState !== 'no',
  human_csat_on_joined: (c) => isEngaged(c) && agentJoined(c) && Number(c.csatAsked) > 0,
  ooo_message_correct: (c) => oooMessagePart(c) === 'correct',
  [OOO_NOT_JUDGED_KEY]: (c) => oooMessagePart(c) === 'not_judged',
};

for (const [reason] of HANDSHAKE_FAILED_REASONS) {
  PREDICATES[`handshake_failed_wh_${reason}`] = (c) => handshakeFailedWh(c) && failedReasonKey(c) === reason;
}
for (const [reason, , key] of HUMAN_CSAT_NOT_SENT) {
  PREDICATES[key] = (c) => isEngaged(c) && agentJoined(c) && !humanCsatTriggered(c) && humanCsatNotSentReason(c) === reason;
}
for (const [key] of OOO_MESSAGE_ISSUES) {
  const handling = key.slice('ooo_issue_'.length);
  PREDICATES[key] = (c) => oooMessagePart(c) === handling;
}
for (const reason of END_REASONS) {
  PREDICATES[reason.count] = (c) => isEngaged(c) && c.endReason === reason.key;
}

function emptyCounts() {
  return Object.fromEntries(REPORT_COUNT_KEYS.map((key) => [key, 0]));
}

function countChats(list) {
  const row = emptyCounts();
  for (const c of list) {
    for (const key of REPORT_COUNT_KEYS) {
      if (PREDICATES[key](c)) row[key]++;
    }
  }
  return row;
}

function inUniverse(c, from, to, hideTests) {
  if (!c || !c.dateIST) return false;
  if (hideTests && c.isTest) return false;
  if (from && c.dateIST < from) return false;
  if (to && c.dateIST > to) return false;
  return true;
}

function nextDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  return dt.toISOString().slice(0, 10);
}

function eachDay(start, end) {
  if (!start || !end || start > end) return [];
  const out = [];
  let d = start;
  while (d && d <= end && out.length < 4000) {
    out.push(d);
    d = nextDay(d);
  }
  return out;
}

function istToday() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysInRange(universe, from, to) {
  const present = [...new Set(universe.map((c) => c.dateIST))].sort();
  if (!from && !to) return present;
  const start = from || present[0] || to;
  const end = to || istToday();
  const days = eachDay(start, end);
  for (const date of present) {
    if (date && !days.includes(date)) days.push(date);
  }
  return days.sort();
}

export function reportRows(convs, { from = '', to = '', hideTests = false } = {}) {
  const universe = (convs || []).filter((c) => inUniverse(c, from, to, hideTests));
  const days = daysInRange(universe, from, to);
  const byDay = new Map(days.map((date) => [date, []]));
  for (const c of universe) {
    if (!byDay.has(c.dateIST)) byDay.set(c.dateIST, []);
    byDay.get(c.dateIST).push(c);
  }
  const dayList = [...byDay.keys()].sort();
  const dayRows = dayList.map((date) => ({ date, ...countChats(byDay.get(date)) }));
  const openedByDay = {};
  for (const date of dayList) {
    openedByDay[date] = (byDay.get(date) || []).filter(PREDICATES.opened).length;
  }
  return {
    days: dayRows,
    total: countChats(universe),
    opened: {
      byDay: openedByDay,
      total: universe.filter(PREDICATES.opened).length,
    },
  };
}

export function dashboardKpis(convs) {
  const report = reportRows(convs, { hideTests: false });
  return { ...report.total, days: report.days };
}

export function reportCellChats(convs, opts, { day, key } = {}) {
  const { from = '', to = '', hideTests = false } = opts || {};
  const predicate = PREDICATES[key];
  if (!predicate) return [];
  return (convs || []).filter((c) => {
    if (!inUniverse(c, from, to, hideTests)) return false;
    if (day && day !== 'total' && c.dateIST !== day) return false;
    return predicate(c);
  });
}

// One handoff value per chat, first match wins. Used by the Reports download, the Review list,
// the chat page, Export for audit and the transcript download, so every place shows the same value.
// key: agent_joined | needed_ooo | edge | bot_resolved; edge: handshake | api | unresolved | null.
export function handoffCategory(c) {
  if (!c) return { key: 'bot_resolved', edge: null, label: 'BOT resolved', detail: '' };
  if (agentJoined(c)) return { key: 'agent_joined', edge: null, label: 'Agent joined', detail: '' };
  if (handshakeNeededOoo(c)) return { key: 'needed_ooo', edge: null, label: 'Handshake needed - OOO', detail: '' };
  if (personNeededOrRequested(c) && disp(c).notHappenedReason) {
    const reason = disp(c).notHappenedReason;
    const detail = `Handshake failure: ${NOT_HAPPENED_LABEL[reason] || reason}`;
    return { key: 'edge', edge: 'handshake', reason, label: `Edge case (${detail})`, detail };
  }
  if (lookupFailed(c)) return { key: 'edge', edge: 'api', label: 'Edge case (API failure)', detail: 'API failure' };
  if (String(c.outcome || '').toLowerCase() === 'unresolved') {
    return { key: 'edge', edge: 'unresolved', label: 'Edge case (Unresolved by bot)', detail: 'Unresolved by bot' };
  }
  return { key: 'bot_resolved', edge: null, label: 'BOT resolved', detail: '' };
}

// Working hours / Non Working hours from the 9:00–19:00 IST chat-start clock. Used by the
// Reports download, the Review list, the chat page, Export for audit and the transcript download.
export function chatType(c) {
  return c && c.inSupportHours === true ? 'Working hours' : 'Non Working hours';
}

export function reportCategory(c) {
  return handoffCategory(c).label;
}

// Review filter values (HANDOFF_CATEGORY_FILTERS): a top-level key, 'edge' for any edge case,
// or 'edge_<type>' for one edge-case type.
export function matchesHandoffCategory(c, value) {
  if (!value) return true;
  const cat = handoffCategory(c);
  if (value === 'edge') return cat.key === 'edge';
  if (value.startsWith('edge_')) return cat.key === 'edge' && cat.edge === value.slice(5);
  return cat.key === value;
}

function issueText(issue) {
  if (issue == null) return '';
  if (typeof issue !== 'object') return String(issue);
  return [issue.text, issue.error, issue.lookup, issue.tool, issue.name, issue.type].filter(Boolean).join(' ');
}

function isModelFallbackIssue(issue) {
  const text = issueText(issue);
  const kind = String((issue && (issue.type || issue.kind)) || '');
  return /AI model fallback/i.test(text) || /dr_fallback/i.test(kind);
}

function isHandoffIssue(issue) {
  const lookup = String((issue && (issue.lookup || issue.tool || issue.name)) || '').toLowerCase();
  if (lookup === 'handoff' || lookup === 'agent_handoff') return true;
  const text = issueText(issue).toLowerCase();
  return /\bagent_handoff\b/.test(text) && !/\b(get_|lookup|query|apna_chat)\b/.test(text);
}

function lookupFailed(c) {
  const issues = (c.systemIssues || []).filter((s) => issueText(s).trim() && !isModelFallbackIssue(s) && !isHandoffIssue(s));
  if (issues.length) return true;
  const tags = [
    ...(c.failureTags || []),
    ...(c.turns || []).flatMap((t) => t.tags || []),
  ];
  return tags.includes('TOOL_ERROR') || tags.includes('SESSION_ERROR');
}

function dash(v) {
  return v === null || v === undefined || v === '' ? DASH : v;
}

function ynSent(sent, state) {
  if (!sent) return { sent: 'Not Sent', response: DASH };
  if (state === 'yes') return { sent: 'Sent', response: 'Yes' };
  if (state === 'no') return { sent: 'Sent', response: 'No' };
  return { sent: 'Sent', response: 'NA' };
}

export function reportDrillRow(c) {
  const chat = c || {};
  const bot = ynSent(!!chat.botCsatState && chat.botCsatState !== 'not_asked', chat.botCsatState);
  const human = ynSent(Number(chat.csatAsked) > 0, chat.agentCsatState);
  const entry = chat.entryPage ? plainLabel(chat.entryPage) : DASH;
  return {
    conversation_id: dash(chat.id),
    date_ist: dash(chat.dateIST),
    time_ist: dash(chat.timeIST),
    conversation_seconds: dash(chat.durationSeconds),
    employer_name: dash(chat.userName),
    employer_number: dash(chat.phoneNumber),
    apna_employer_id: dash(chat.apnaEmployerId),
    company_name: dash(chat.companyName),
    entry_page: entry === '–' ? DASH : entry,
    employer_messages: chat.userMessages ?? 0,
    bot_replies: chat.botReplies ?? 0,
    agent_messages: chat.agentMessages ?? 0,
    handoff: reportCategory(chat),
    transcript: cleanTranscript(chat),
    chat_type: chatType(chat),
    bot_csat_sent: bot.sent,
    bot_csat_response: bot.response,
    human_csat_triggered: human.sent,
    human_csat_response: human.response,
    human_csat_not_sent_reason: humanCsatNotSentLabel(chat),
    end_reason: END_REASON_LABEL[chat.endReason] || DASH,
  };
}

export function reportIdentityErrors(row) {
  if (!row) return ['missing row'];
  const err = [];
  const eq = (a, b, msg) => { if (a !== b) err.push(`${msg}: ${a} !== ${b}`); };
  const lte = (a, b, msg) => { if (a > b) err.push(`${msg}: ${a} > ${b}`); };
  const sum = (keys) => keys.reduce((n, key) => n + (row[key] || 0), 0);
  eq(row.total_chats, row.typed_chats + row.opened, 'Total Chats = Chats where employer responded + Opened, no response');
  eq(row.typed_chats, row.bot_resolved + row.handshake_done, 'Chats where employer responded = Total Bot Resolved + No. of Handshake done working hrs');
  eq(row.typed_chats, row.ooo_chats + row.wh_chats, 'Chats where employer responded = OOO chat count + Working hours chat count');
  eq(row.bot_resolved, row.bot_resolved_ooo + row.bot_resolved_wh, 'Total Bot Resolved = OOO + Working hrs');
  eq(row.handshake_total, row.handshake_needed_ooo + row.handshake_done, 'Total Handshake / Handshake needed Count = Count OOO + done');
  eq(row.handshake_needed_or_requested, row.handshake_needed_ooo + row.handshake_failed_wh + row.handshake_done, 'Handshake needed or requested = Count OOO + Handshake failed working hrs Count + done');
  lte(row.handshake_needed_ooo, row.bot_resolved, 'Handshake / Handshake needed Count OOO ≤ Total Bot Resolved');
  lte(row.handshake_failed_wh, row.bot_resolved, 'Handshake failed working hrs Count ≤ Total Bot Resolved');
  eq(row.handshake_failed_wh, sum(HANDSHAKE_FAILED_REASONS.map(([reason]) => `handshake_failed_wh_${reason}`)), 'Handshake failed working hrs Count = reasons');
  eq(row.bot_csat_triggered, row.bot_csat_yes + row.bot_csat_no + row.bot_csat_na, 'Total CSAT triggered for bot conversation = Yes + No + NA');
  lte(row.bot_csat_no_to_human, row.bot_csat_no, 'CSAT No passed to human Count ≤ CSAT No');
  eq(row.human_csat_triggered, row.human_csat_yes + row.human_csat_no + row.human_csat_na, 'Human connect CSAT triggered = Yes + No + NA');
  eq(row.handshake_done, row.human_csat_triggered + sum(HUMAN_CSAT_NOT_SENT.map(([, , key]) => key)), 'Human connect CSAT triggered + not-sent reasons = No. of Handshake done working hrs');
  eq(row.handshake_needed_ooo, row.ooo_message_correct + sum(OOO_MESSAGE_ISSUES.map(([key]) => key)) + row[OOO_NOT_JUDGED_KEY], 'Out-of-hours message correct + issue chips + not judged = Handshake / Handshake needed Count OOO');
  eq(row.bot_csat_after_inactivity, row.bot_csat_yes_inactive + row.bot_csat_no_inactive + row.bot_csat_na_inactive, 'after inactivity = Yes + No + NA');
  eq(row.bot_csat_after_ack, row.bot_csat_yes_ack + row.bot_csat_no_ack + row.bot_csat_na_ack, 'after acknowledgement = Yes + No + NA');
  eq(row.bot_csat_asked_by_bot, row.bot_csat_yes_bot + row.bot_csat_no_bot + row.bot_csat_na_bot, 'asked by the bot = Yes + No + NA');
  eq(row.bot_csat_after_other, row.bot_csat_yes_other + row.bot_csat_no_other + row.bot_csat_na_other, 'after another trigger = Yes + No + NA');
  eq(row.csat_followup_yes + row.csat_followup_no + row.csat_followup_na, row.csat_no_new_flow, 'CSAT No follow-up Yes + No + No answer = new-flow CSAT No');
  eq(
    row.bot_csat_triggered,
    row.bot_csat_after_inactivity + row.bot_csat_after_ack + row.bot_csat_asked_by_bot + row.bot_csat_after_other,
    'Total CSAT triggered = after inactivity + after acknowledgement + asked by the bot + after another trigger',
  );
  eq(
    row.typed_chats,
    sum(END_REASONS.map((reason) => reason.count)),
    'Chats where employer responded = Employer closed (with agent) + Agent resolved + Agent never closed + Idle timeout + No end signal',
  );
  return err;
}

export function sheetLine(row) {
  return REPORT_COLUMNS
    .filter((c) => c.key !== 'date')
    .map((c) => `${c.label}=${row[c.key]}`)
    .join(' | ');
}
