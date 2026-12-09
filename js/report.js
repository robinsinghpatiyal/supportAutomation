// Daily report counts and the Review drill-down. No DOM.
// Every cell count uses the same predicate as the chat list behind it.

import { NOT_HAPPENED_LABEL, plainLabel } from './config.js';
import { cleanTranscript } from './exports.js';

const DASH = '—';

export const REPORT_COUNT_KEYS = [
  'total_chats',
  'ooo_chats',
  'wh_chats',
  'bot_resolved',
  'bot_resolved_ooo',
  'bot_resolved_wh',
  'handshake_total',
  'handshake_needed_ooo',
  'handshake_done',
  'bot_csat_triggered',
  'bot_csat_yes',
  'bot_csat_no',
  'bot_csat_no_to_human',
  'bot_csat_na',
  'human_csat_triggered',
  'human_csat_yes',
  'human_csat_no',
  'human_csat_na',
];

// On-screen table, left to right. Date is not a count.
export const REPORT_COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'total_chats', label: 'Total chats' },
  { key: 'bot_resolved', label: 'Total Bot Resolved', group: 'Bot resolved' },
  { key: 'bot_resolved_ooo', label: 'Bot Resolved OOO', group: 'Bot resolved' },
  { key: 'bot_resolved_wh', label: 'Bot Resolved Working hrs', group: 'Bot resolved' },
  { key: 'handshake_total', label: 'Total Handshake / Handshake needed', group: 'Handshake' },
  { key: 'handshake_needed_ooo', label: 'Handshake needed OOO', group: 'Handshake' },
  { key: 'handshake_done', label: 'Handshake done (working hrs)', group: 'Handshake' },
  { key: 'bot_csat_triggered', label: 'Total CSAT triggered for bot conversation', group: 'Bot CSAT' },
  { key: 'bot_csat_yes', label: 'CSAT Yes', group: 'Bot CSAT' },
  { key: 'bot_csat_no', label: 'CSAT No', group: 'Bot CSAT' },
  { key: 'bot_csat_no_to_human', label: 'CSAT No passed to human', group: 'Bot CSAT' },
  { key: 'bot_csat_na', label: 'CSAT NA', group: 'Bot CSAT' },
  { key: 'human_csat_triggered', label: 'Human connect CSAT triggered', group: 'Human connect CSAT' },
  { key: 'human_csat_yes', label: 'CSAT Yes', group: 'Human connect CSAT' },
  { key: 'human_csat_no', label: 'CSAT No', group: 'Human connect CSAT' },
  { key: 'human_csat_na', label: 'CSAT NA', group: 'Human connect CSAT' },
];

export const REPORT_GROUPS = [
  { title: '', span: 2 },
  { title: 'Bot resolved', span: 3 },
  { title: 'Handshake', span: 3 },
  { title: 'Bot CSAT', span: 5 },
  { title: 'Human connect CSAT', span: 4 },
];

export const REPORT_CELL_LABELS = {
  date: 'Date',
  opened: 'Opened, no message',
  total_chats: 'Total chats',
  ooo_chats: 'OOO chat count',
  wh_chats: 'Working hours chat count',
  bot_resolved: 'Total Bot Resolved',
  bot_resolved_ooo: 'Bot Resolved OOO',
  bot_resolved_wh: 'Bot Resolved Working hrs',
  handshake_total: 'Total Handshake / Handshake needed',
  handshake_needed_ooo: 'Handshake needed OOO',
  handshake_done: 'Handshake done (working hrs)',
  bot_csat_triggered: 'Total CSAT triggered for bot conversation',
  bot_csat_yes: 'CSAT Yes',
  bot_csat_no: 'CSAT No',
  bot_csat_no_to_human: 'CSAT No passed to human',
  bot_csat_na: 'CSAT NA',
  human_csat_triggered: 'Human connect CSAT triggered',
  human_csat_yes: 'CSAT Yes',
  human_csat_no: 'CSAT No',
  human_csat_na: 'CSAT NA',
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
  'handoff',
  'transcript',
  'chat_type',
  'bot_csat_sent',
  'bot_csat_response',
  'human_csat_triggered',
  'human_csat_response',
];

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

function botCsatTriggered(c) {
  return isEngaged(c) && !!c.botCsatState && c.botCsatState !== 'not_asked';
}

function humanCsatTriggered(c) {
  return isEngaged(c) && Number(c.csatAsked) > 0;
}

function personNeededOrRequested(c) {
  const d = disp(c);
  return (!!d.needed && d.needed !== 'not_needed') || (!!d.requested && d.requested !== 'not_needed');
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

const PREDICATES = {
  total_chats: (c) => isEngaged(c),
  ooo_chats: (c) => isEngaged(c) && c.inSupportHours === false,
  wh_chats: (c) => isEngaged(c) && c.inSupportHours === true,
  bot_resolved: (c) => isEngaged(c) && !agentJoined(c),
  bot_resolved_ooo: (c) => isEngaged(c) && !agentJoined(c) && c.inSupportHours === false,
  bot_resolved_wh: (c) => isEngaged(c) && !agentJoined(c) && c.inSupportHours === true,
  handshake_needed_ooo: (c) => isEngaged(c) && handshakeNeededOoo(c),
  handshake_done: (c) => isEngaged(c) && agentJoined(c),
  handshake_total: (c) => (isEngaged(c) && handshakeNeededOoo(c)) || (isEngaged(c) && agentJoined(c)),
  bot_csat_triggered: (c) => botCsatTriggered(c),
  bot_csat_yes: (c) => botCsatTriggered(c) && c.botCsatState === 'yes',
  bot_csat_no: (c) => botCsatTriggered(c) && c.botCsatState === 'no',
  bot_csat_no_to_human: (c) => botCsatTriggered(c) && c.botCsatState === 'no'
    && (c.handoffRequests || []).some((r) => r.source === 'csat_no' && r.happened === true),
  bot_csat_na: (c) => botCsatTriggered(c) && c.botCsatState !== 'yes' && c.botCsatState !== 'no',
  human_csat_triggered: (c) => humanCsatTriggered(c),
  human_csat_yes: (c) => humanCsatTriggered(c) && c.agentCsatState === 'yes',
  human_csat_no: (c) => humanCsatTriggered(c) && c.agentCsatState === 'no',
  human_csat_na: (c) => humanCsatTriggered(c) && c.agentCsatState !== 'yes' && c.agentCsatState !== 'no',
  opened: (c) => !isEngaged(c),
};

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

// A chosen From/To is every calendar day in that window (zeros included).
// With no dates selected, only days that actually have a chat.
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

export function reportCategory(c) {
  if (!c) return 'BOT resolved';
  if (agentJoined(c)) return 'Agent joined';
  if (handshakeNeededOoo(c)) return 'Handshake needed - OOO';
  if (personNeededOrRequested(c) && disp(c).notHappenedReason) {
    const reason = disp(c).notHappenedReason;
    const label = NOT_HAPPENED_LABEL[reason] || reason;
    return `Edge case (Handshake failure: ${label})`;
  }
  if (lookupFailed(c)) return 'Edge case (API failure)';
  if (String(c.outcome || '').toLowerCase() === 'unresolved') return 'Edge case (Unresolved by bot)';
  return 'BOT resolved';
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
    handoff: reportCategory(chat),
    transcript: cleanTranscript(chat),
    chat_type: chat.inSupportHours === true ? 'Working hours' : 'Non working hours',
    bot_csat_sent: bot.sent,
    bot_csat_response: bot.response,
    human_csat_triggered: human.sent,
    human_csat_response: human.response,
  };
}

export function reportIdentityErrors(row) {
  if (!row) return ['missing row'];
  const err = [];
  const eq = (a, b, msg) => { if (a !== b) err.push(`${msg}: ${a} !== ${b}`); };
  const lte = (a, b, msg) => { if (a > b) err.push(`${msg}: ${a} > ${b}`); };
  eq(row.total_chats, row.bot_resolved + row.handshake_done, 'total_chats = bot_resolved + handshake_done');
  eq(row.bot_resolved, row.bot_resolved_ooo + row.bot_resolved_wh, 'bot_resolved = bot_resolved_ooo + bot_resolved_wh');
  eq(row.total_chats, row.ooo_chats + row.wh_chats, 'total_chats = ooo_chats + wh_chats');
  eq(row.handshake_total, row.handshake_needed_ooo + row.handshake_done, 'handshake_total = handshake_needed_ooo + handshake_done');
  lte(row.handshake_needed_ooo, row.bot_resolved, 'handshake_needed_ooo ≤ bot_resolved');
  eq(row.bot_csat_triggered, row.bot_csat_yes + row.bot_csat_no + row.bot_csat_na, 'bot_csat_triggered = yes + no + na');
  lte(row.bot_csat_no_to_human, row.bot_csat_no, 'bot_csat_no_to_human ≤ bot_csat_no');
  eq(row.human_csat_triggered, row.human_csat_yes + row.human_csat_no + row.human_csat_na, 'human_csat_triggered = yes + no + na');
  return err;
}
