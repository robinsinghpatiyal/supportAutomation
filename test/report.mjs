import { default as assert } from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_HEADERS, auditRows, cleanTranscript } from '../js/exports.js';
import { mergeConversations, parseBlueMachinesExport } from '../js/data.js';
import { agentSessions, OUTCOME_LABEL } from '../js/agents.js';
import { runAudit } from '../js/audit.js';
import { METRICS } from '../js/metrics.js';
import {
  REPORT_COLUMNS, REPORT_COUNT_KEYS, REPORT_DRILL_KEYS, REPORT_DRILL_HEADERS, DASHBOARD_FIELDS,
  reportRows, reportCellChats, reportCategory, reportDrillRow, reportIdentityErrors,
  humanCsatNotSentLabel, handoffCategory, matchesHandoffCategory, chatType,
} from '../js/report.js';

let n = 0;
function chat(overrides = {}) {
  n += 1;
  return {
    id: overrides.id || `r-${n}`,
    dateIST: '2026-12-07',
    timeIST: '10:00:00',
    engaged: true,
    isTest: false,
    inSupportHours: true,
    disposition: {
      happened: false,
      needed: 'not_needed',
      requested: 'not_needed',
      neededWhileClosed: false,
      notHappenedReason: null,
    },
    handoffRequests: [],
    botCsatState: 'not_asked',
    agentCsatState: 'not_asked',
    csatAsked: 0,
    outcome: 'resolved',
    systemIssues: [],
    failureTags: [],
    turns: [],
    durationSeconds: 90,
    userName: 'Employer',
    phoneNumber: '9000000000',
    apnaEmployerId: '42',
    companyName: 'Acme',
    entryPage: 'home',
    messages: [{ speaker: 'User', text: 'hello' }],
    endReason: 'no_end_signal',
    ...overrides,
    disposition: { ...{
      happened: false,
      needed: 'not_needed',
      requested: 'not_needed',
      neededWhileClosed: false,
      notHappenedReason: null,
    }, ...(overrides.disposition || {}) },
  };
}

const convs = [
  chat({ id: 'bot-wh', inSupportHours: true }),
  chat({
    id: 'ooo-handshake',
    dateIST: '2026-12-07',
    timeIST: '21:10:00',
    inSupportHours: false,
    disposition: { happened: false, needed: 'employer_asked', requested: 'bot', neededWhileClosed: true, notHappenedReason: 'support_closed' },
    handoffRequests: [{ source: 'bot', notHappenedReason: 'support_closed', happened: false }],
  }),
  chat({
    id: 'agent-yes',
    inSupportHours: true,
    disposition: { happened: true, needed: 'employer_asked', requested: 'bot', neededWhileClosed: false, notHappenedReason: null },
    botCsatState: 'yes',
    botCsatSource: 'typed',
    botCsatTypedText: 'helpful',
    botCsatTrigger: 'after_ack',
    csatAsked: 1,
    agentCsatState: 'yes',
    agentCsatSource: 'button',
  }),
  chat({
    id: 'csat-no-human',
    inSupportHours: true,
    disposition: { happened: true, needed: 'employer_asked', requested: 'platform_csat_no', neededWhileClosed: false, notHappenedReason: null },
    botCsatState: 'no',
    botCsatTrigger: 'timer',
    handoffRequests: [{ source: 'csat_no', happened: true, notHappenedReason: null }],
    csatAsked: 1,
    agentCsatState: 'no',
  }),
  chat({
    id: 'csat-no-stay',
    inSupportHours: true,
    botCsatState: 'no',
    botCsatTrigger: 'other',
    handoffRequests: [{ source: 'csat_no', happened: false, notHappenedReason: 'support_closed' }],
    disposition: { happened: false, needed: 'employer_asked', requested: 'platform_csat_no', neededWhileClosed: true, notHappenedReason: 'support_closed' },
  }),
  chat({ id: 'csat-other', botCsatState: 'other', botCsatTrigger: 'bot_question' }),
  chat({ id: 'csat-blank', botCsatState: 'no_answer', botCsatTrigger: 'bot_question' }),
  chat({ id: 'human-na', csatAsked: 2, agentCsatState: 'no_answer', disposition: { happened: true } }),
  chat({
    id: 'next-day',
    dateIST: '2026-12-09',
    inSupportHours: false,
    outcome: 'unresolved',
  }),
  chat({
    id: 'agent-unresolved',
    disposition: { happened: true, needed: 'employer_asked', requested: 'bot' },
    csatAsked: 0,
    agentCsatState: 'not_asked',
    agentSessions: [{ outcome: 'agent_unresolved', humanActiveAt: '2026-12-07T05:00:00.000Z', agentMessages: 1 }],
  }),
  chat({
    id: 'failed-wh',
    disposition: {
      happened: false, needed: 'employer_asked', requested: 'bot',
      neededWhileClosed: false, notHappenedReason: 'no_agent_in_hours',
    },
    handoffRequests: [{ source: 'bot', happened: false, notHappenedReason: 'no_agent_in_hours' }],
  }),
  chat({ id: 'opened', engaged: false, userName: 'Silent', messages: [] }),
  chat({ id: 'test-chat', isTest: true, botCsatState: 'yes' }),
  chat({ id: 'out-of-range', dateIST: '2026-11-01' }),
];

const opts = { from: '2026-12-07', to: '2026-12-09', hideTests: true };
const report = reportRows(convs, opts);

assert.deepEqual(report.days.map((d) => d.date), ['2026-12-07', '2026-12-08', '2026-12-09']);
assert.equal(report.days[1].total_chats, 0);
assert.equal(report.opened.total, 1);
assert.equal(report.opened.byDay['2026-12-07'], 1);
assert.equal(report.total.typed_chats, 11);
assert.equal(report.total.total_chats, 12);
assert.equal(report.total.human_csat_not_sent_agent_unresolved, 1);
assert.equal(
  report.total.end_employer_closed
    + report.total.end_agent_resolved
    + report.total.end_agent_never_closed
    + report.total.end_idle_timeout
    + report.total.end_no_end_signal,
  report.total.typed_chats,
);
assert.equal(report.total.handshake_failed_wh_no_agent_in_hours, 1);
assert.ok(reportCellChats(convs, opts, { day: 'total', key: 'total_chats' }).some((c) => c.id === 'opened'));
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'typed_chats' }).some((c) => c.id === 'opened'));
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'total_chats' }).some((c) => c.id === 'test-chat'));
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'opened' }).some((c) => c.id === 'out-of-range'));
assert.equal(humanCsatNotSentLabel(convs.find((c) => c.id === 'agent-unresolved')), "Agent didn't resolve");
assert.equal(humanCsatNotSentLabel(convs.find((c) => c.id === 'opened')), 'No agent');
assert.equal(humanCsatNotSentLabel(convs.find((c) => c.id === 'agent-yes')), '—');

const shown = reportRows(convs, { hideTests: false });
assert.ok(shown.total.total_chats > report.total.total_chats);

for (const row of [report.total, ...report.days]) {
  const where = row.date || 'total';
  const errors = reportIdentityErrors(row);
  assert.deepEqual(errors, [], where);
}

const identitySet = [
  chat({
    id: 'id-correct',
    disposition: {
      happened: false, neededWhileClosed: true, needed: 'employer_asked', requested: 'bot',
      notHappenedReason: 'support_closed', oooHandling: 'correct',
    },
    handoffRequests: [{ source: 'bot', notHappenedReason: 'support_closed', happened: false }],
  }),
  chat({
    id: 'id-wrong-language',
    disposition: {
      happened: false, neededWhileClosed: true, needed: 'employer_asked', requested: 'bot',
      notHappenedReason: 'support_closed', oooHandling: 'wrong_language',
    },
    handoffRequests: [{ source: 'bot', notHappenedReason: 'support_closed', happened: false }],
  }),
  chat({
    id: 'id-platform-csat-no',
    disposition: {
      happened: false, neededWhileClosed: true, needed: 'not_needed', requested: 'platform_csat_no',
      notHappenedReason: 'support_closed', oooHandling: null,
    },
    handoffRequests: [{ source: 'csat_no', notHappenedReason: 'support_closed', happened: false }],
  }),
  chat({
    id: 'id-joined-later',
    disposition: { happened: true, neededWhileClosed: true, needed: 'employer_asked', requested: 'bot', oooHandling: 'correct' },
    csatAsked: 1,
    agentCsatState: 'yes',
    agentSessions: [{ outcome: 'resolved', humanActiveAt: '2026-12-07T05:00:00.000Z', agentMessages: 1 }],
  }),
  chat({
    id: 'id-customer-ended',
    disposition: { happened: true, needed: 'employer_asked', requested: 'bot' },
    csatAsked: 0,
    agentSessions: [{ outcome: 'closed', humanActiveAt: '2026-12-07T05:00:00.000Z', agentMessages: 1 }],
  }),
  chat({
    id: 'id-agent-unresolved',
    disposition: { happened: true },
    csatAsked: 0,
    agentSessions: [{ outcome: 'agent_unresolved', humanActiveAt: '2026-12-07T05:00:00.000Z', agentMessages: 1 }],
  }),
  chat({
    id: 'id-timed-out',
    disposition: { happened: true },
    csatAsked: 0,
    agentSessions: [{ outcome: 'timed_out', humanActiveAt: '2026-12-07T05:00:00.000Z', agentMessages: 1 }],
  }),
];
const identity = reportRows(identitySet, { hideTests: false }).total;
const notSent = identity.human_csat_not_sent_customer_ended
  + identity.human_csat_not_sent_agent_unresolved
  + identity.human_csat_not_sent_still_open
  + identity.human_csat_not_sent_timed_out
  + identity.human_csat_not_sent_no_agent;
assert.equal(identity.human_csat_not_sent_customer_ended, 1);
assert.equal(identity.human_csat_not_sent_agent_unresolved, 1);
assert.equal(identity.human_csat_not_sent_timed_out, 1);
assert.equal(identity.human_csat_triggered + notSent, identity.handshake_done);
assert.equal(identity.ooo_message_correct, 1);
assert.equal(identity.ooo_issue_wrong_language, 1);
assert.equal(identity.ooo_not_judged, 1);
assert.equal(identity.handshake_needed_ooo, 3);
assert.equal(
  identity.ooo_message_correct + identity.ooo_issue_wrong_language + identity.ooo_not_judged,
  identity.handshake_needed_ooo,
);
assert.ok(!reportCellChats(identitySet, { hideTests: false }, { day: 'total', key: 'ooo_message_correct' }).some((c) => c.id === 'id-joined-later'));
assert.ok(!reportCellChats(identitySet, { hideTests: false }, { day: 'total', key: 'handshake_needed_ooo' }).some((c) => c.id === 'id-joined-later'));
assert.deepEqual(reportIdentityErrors(identity), []);
assert.equal(
  report.total.bot_csat_triggered,
  report.total.bot_csat_after_inactivity
    + report.total.bot_csat_after_ack
    + report.total.bot_csat_asked_by_bot
    + report.total.bot_csat_after_other,
  'Total CSAT triggered = after inactivity + after acknowledgement + asked by the bot + after another trigger',
);
for (const key of REPORT_COUNT_KEYS) {
  const sum = report.days.reduce((total, d) => total + d[key], 0);
  assert.equal(sum, report.total[key], key);
  for (const day of [...report.days.map((d) => d.date), 'total']) {
    const listed = reportCellChats(convs, opts, { day, key });
    const count = day === 'total' ? report.total[key] : report.days.find((d) => d.date === day)[key];
    assert.equal(listed.length, count, `${day} ${key}`);
  }
}
assert.equal(reportCellChats(convs, opts, { day: 'total', key: 'opened' }).length, report.opened.total);
assert.equal(reportCellChats(convs, opts, { day: '2026-12-07', key: 'opened' }).length, report.opened.byDay['2026-12-07']);
assert.equal(reportCellChats(convs, opts, { day: 'total', key: 'not_a_key' }).length, 0);

assert.equal(reportCategory(chat({ disposition: { happened: true } })), 'Agent joined');
assert.equal(reportCategory(chat({
  disposition: { happened: false, neededWhileClosed: true, needed: 'employer_asked', requested: 'bot', notHappenedReason: 'support_closed' },
  handoffRequests: [{ notHappenedReason: 'support_closed', happened: false }],
})), 'Handshake needed - OOO');
assert.equal(reportCategory(chat({
  disposition: { happened: false, needed: 'employer_asked', requested: 'bot', neededWhileClosed: false, notHappenedReason: 'freshchat_failed' },
  handoffRequests: [{ notHappenedReason: 'freshchat_failed', happened: false, source: 'bot' }],
})), 'Edge case (Handshake failure: Freshchat failed)');
assert.equal(reportCategory(chat({
  systemIssues: [{ lookup: 'GET_JOB_STATUS', error: 'timeout' }],
})), 'Edge case (API failure)');
assert.equal(reportCategory(chat({ failureTags: ['TOOL_ERROR'] })), 'Edge case (API failure)');
assert.equal(reportCategory(chat({ turns: [{ tags: ['SESSION_ERROR'] }] })), 'Edge case (API failure)');
assert.equal(reportCategory(chat({
  systemIssues: [{ text: 'AI model fallback: provider-a → provider-b' }],
})), 'BOT resolved');
assert.equal(reportCategory(chat({
  systemIssues: [{ lookup: 'agent_handoff', error: 'failed' }],
})), 'BOT resolved');
assert.equal(reportCategory(chat({ outcome: 'unresolved' })), 'Edge case (Unresolved by bot)');
assert.equal(reportCategory(chat({ outcome: 'resolved' })), 'BOT resolved');
assert.equal(reportCategory(chat({
  outcome: 'unresolved',
  disposition: { happened: true },
})), 'Agent joined');

const full = chat({
  id: 'drill-1',
  dateIST: '2026-12-07',
  timeIST: '11:05:00',
  durationSeconds: 125,
  userName: 'Rita',
  phoneNumber: '9811111111',
  apnaEmployerId: '77',
  companyName: 'Rita Co',
  entryPage: 'plans',
  inSupportHours: true,
  botCsatState: 'yes',
  csatAsked: 1,
  agentCsatState: 'no',
  disposition: { happened: true },
  messages: [{ speaker: 'User', text: 'Need a refund' }],
});
const drill = reportDrillRow(full);
assert.deepEqual(Object.keys(drill), REPORT_DRILL_KEYS);
assert.equal(drill.conversation_id, 'drill-1');
assert.equal(drill.date_ist, '2026-12-07');
assert.equal(drill.time_ist, '11:05:00');
assert.equal(drill.conversation_seconds, 125);
assert.equal(drill.employer_name, 'Rita');
assert.equal(drill.employer_number, '9811111111');
assert.equal(drill.apna_employer_id, '77');
assert.equal(drill.company_name, 'Rita Co');
assert.equal(drill.entry_page, 'Plans');
assert.equal(drill.employer_messages, 0);
assert.equal(drill.bot_replies, 0);
assert.equal(drill.agent_messages, 0);
assert.equal(drill.handoff, 'Agent joined');
assert.equal(drill.transcript, cleanTranscript(full));
assert.match(drill.transcript, /Need a refund/);
assert.equal(drill.chat_type, 'Working hours');
assert.equal(drill.bot_csat_sent, 'Sent');
assert.equal(drill.bot_csat_response, 'Yes');
assert.equal(drill.human_csat_triggered, 'Sent');
assert.equal(drill.human_csat_response, 'No');
assert.equal(drill.human_csat_not_sent_reason, '—');

const sparse = reportDrillRow({
  id: '',
  engaged: true,
  inSupportHours: false,
  messages: [],
  botCsatState: 'not_asked',
  csatAsked: 0,
});
assert.equal(sparse.conversation_id, '—');
assert.equal(sparse.date_ist, '—');
assert.equal(sparse.company_name, '—');
assert.equal(sparse.entry_page, '—');
assert.equal(sparse.chat_type, 'Non Working hours');
assert.equal(sparse.human_csat_not_sent_reason, 'No agent');
assert.equal(sparse.bot_csat_sent, 'Not Sent');
assert.equal(sparse.bot_csat_response, '—');
assert.equal(sparse.human_csat_triggered, 'Not Sent');
assert.equal(sparse.human_csat_response, '—');
assert.equal(sparse.handoff, 'BOT resolved');

const fixturePath = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'export-check.csv');
const { conversations: fixtureChats } = mergeConversations([], parseBlueMachinesExport(readFileSync(fixturePath, 'utf8')));
runAudit(fixtureChats, {});
const fixtureAudit = auditRows(fixtureChats, {});
const employerCol = AUDIT_HEADERS.indexOf('employer_messages');
const repliesCol = AUDIT_HEADERS.indexOf('bot_replies');
const agentCol = AUDIT_HEADERS.indexOf('agent_messages');
assert.equal(agentCol, repliesCol + 1);
assert.equal(REPORT_DRILL_KEYS.indexOf('agent_messages'), REPORT_DRILL_KEYS.indexOf('bot_replies') + 1);
assert.equal(REPORT_DRILL_HEADERS[REPORT_DRILL_KEYS.indexOf('agent_messages')], 'agent_messages');
const endCol = AUDIT_HEADERS.indexOf('chat_end_reason');
assert.equal(endCol, AUDIT_HEADERS.length - 1);
assert.equal(REPORT_DRILL_KEYS.at(-1), 'end_reason');
assert.equal(REPORT_DRILL_HEADERS.at(-1), 'Chat end reason');
fixtureChats.forEach((c, i) => {
  const row = reportDrillRow(c);
  assert.equal(row.employer_messages, fixtureAudit[i + 1][employerCol], `${c.id} employer_messages`);
  assert.equal(row.bot_replies, fixtureAudit[i + 1][repliesCol], `${c.id} bot_replies`);
  assert.equal(row.agent_messages, fixtureAudit[i + 1][agentCol], `${c.id} agent_messages`);
  assert.equal(row.end_reason, fixtureAudit[i + 1][endCol], `${c.id} end_reason`);
});
assert.equal(reportDrillRow(chat({ endReason: 'agent_resolved' })).end_reason, 'Agent resolved');

const na = reportDrillRow(chat({ botCsatState: 'other', csatAsked: 1, agentCsatState: 'other' }));
assert.equal(na.bot_csat_response, 'NA');
assert.equal(na.human_csat_response, 'NA');

const labels = new Map();
for (const m of Object.values(METRICS)) {
  const id = `${m.group || ''}|${m.label}`;
  assert.ok(!labels.has(id), `duplicate metric label ${m.label} in group ${m.group || '(none)'}`);
  labels.set(id, m.key);
}
const byLabel = new Map();
for (const m of Object.values(METRICS)) {
  const list = byLabel.get(m.label) || [];
  list.push(m);
  byLabel.set(m.label, list);
}
for (const [label, list] of byLabel) {
  if (list.length === 1) {
    continue;
  }
  const groups = list.map((m) => m.group);
  assert.equal(new Set(groups).size, list.length, `${label} repeats without a distinct group`);
  assert.ok(groups.every(Boolean), `${label} repeats with an empty group`);
}
for (const col of REPORT_COLUMNS) assert.equal(METRICS[col.key].label, col.label, col.key);
for (const field of DASHBOARD_FIELDS) assert.equal(field.header.includes(field.label) || field.header === field.label, true);

const RETIRED = [
  'Engaged chats',
  'Chats handled',
  'Contained by the bot',
  'Handed off to support',
  'Handoff needed',
  'Needed a human',
  'Agent CSAT',
  'Bot CSAT (no agent)',
  'Resolve = No',
  'No agent joined',
  'Handshake done (working hrs)',
  'Bot CSAT triggered',
  'CSAT asked',
];
const jsDir = join(dirname(fileURLToPath(import.meta.url)), '../js');
for (const file of readdirSync(jsDir).filter((name) => name.endsWith('.js'))) {
  const text = readFileSync(join(jsDir, file), 'utf8');
  for (const phrase of RETIRED) {
    assert.equal(text.includes(phrase), false, `${file} contains retired name "${phrase}"`);
  }
}
for (const field of DASHBOARD_FIELDS) {
  for (const phrase of RETIRED) assert.equal(String(field.header).includes(phrase), false, field.header);
}

function sessionChat(statusType, events) {
  return {
    id: 'session',
    statusType,
    humanTimeline: events,
    messages: [],
    createdAt: new Date('2026-12-07T06:00:00.000Z'),
  };
}
const joinedEvents = [
  { type: 'event', at: '2026-12-07T06:00:00.000Z', event: 'requested' },
  { type: 'event', at: '2026-12-07T06:00:10.000Z', event: 'human_active' },
  { type: 'message', at: '2026-12-07T06:01:00.000Z', speaker: 'Agent', name: 'Priya', text: 'Hello' },
];
assert.equal(agentSessions(sessionChat('COMPLETED', joinedEvents))[0].outcome, 'agent_unresolved');
assert.equal(agentSessions(sessionChat('OPEN', joinedEvents))[0].outcome, 'open');
assert.equal(agentSessions(sessionChat('COMPLETED', [
  ...joinedEvents,
  { type: 'event', at: '2026-12-07T06:02:00.000Z', event: 'ai_resumed' },
]))[0].outcome, 'open');
assert.equal(agentSessions(sessionChat('COMPLETED', [
  ...joinedEvents,
  { type: 'event', at: '2026-12-07T06:02:00.000Z', event: 'resolved' },
]))[0].outcome, 'resolved');
assert.equal(OUTCOME_LABEL.agent_unresolved, "Agent didn't resolve (no CSAT sent)");
assert.equal(OUTCOME_LABEL.open, 'Still open at export');

const audited = {
  id: 'audit-unresolved',
  messages: [{ speaker: 'User', text: 'hello' }, { speaker: 'Bot', text: 'Hi there.' }],
  turns: [],
  toolCalls: [],
  handoffLog: [],
  handoffRequests: [],
  humanMessages: [],
  agentSessions: [{ outcome: 'agent_unresolved' }],
  failureTags: [],
  hasEval: false,
  engaged: true,
  userMessages: 1,
  botReplies: 1,
  handoff: false,
  lastSpeaker: 'Bot',
  resolveAnswers: [],
  closingSent: false,
  botCsat: null,
  agentCsat: null,
  evalCsat: null,
  resolvedByEmployer: null,
  score5: null,
  flagForReview: false,
  inSupportHours: true,
  dateIST: '2026-12-07',
  timeIST: '11:00',
  evalVersion: 'v100',
  onUnlimited: false,
  isBanned: false,
  jobCount: 1,
  preloadAccounts: [{}],
  handoffStatus: 'none',
  handoffDetail: null,
  handoffWaitSeconds: null,
};
runAudit([audited]);
assert.equal(audited.audit.flow_checks.alert, "Agent didn't resolve the chat, so no CSAT was sent");

// Handoff category: one value per chat, the same in the Reports download, Export for audit and
// the Review filter.
const handoffCol = AUDIT_HEADERS.indexOf('handoff');
fixtureChats.forEach((c, i) => {
  const cat = handoffCategory(c);
  assert.equal(cat.label, reportCategory(c), `${c.id} category label`);
  assert.equal(fixtureAudit[i + 1][handoffCol], reportCategory(c), `${c.id} audit handoff`);
  assert.equal(reportDrillRow(c).handoff, reportCategory(c), `${c.id} drill handoff`);
  assert.ok(['agent_joined', 'bot_resolved', 'needed_ooo', 'edge'].includes(cat.key), `${c.id} key ${cat.key}`);
  assert.equal(matchesHandoffCategory(c, cat.key), true);
  assert.equal(matchesHandoffCategory(c, ''), true);
  if (cat.key === 'edge') {
    assert.equal(matchesHandoffCategory(c, 'edge'), true);
    assert.equal(matchesHandoffCategory(c, `edge_${cat.edge}`), true);
  } else {
    assert.equal(matchesHandoffCategory(c, 'edge'), false);
  }
});
assert.deepEqual(handoffCategory(chat({ disposition: { happened: true } })), { key: 'agent_joined', edge: null, label: 'Agent joined', detail: '' });
assert.equal(handoffCategory(chat({ outcome: 'unresolved' })).edge, 'unresolved');
assert.equal(handoffCategory(chat({ outcome: 'unresolved' })).label, 'Edge case (Unresolved by bot)');
assert.equal(matchesHandoffCategory(chat({ outcome: 'unresolved' }), 'edge_api'), false);
assert.equal(handoffCategory(chat({ systemIssues: [{ lookup: 'get_job', error: 'timeout' }] })).label, 'Edge case (API failure)');

// Chat type: same value in the Reports download and Export for audit (right after time_ist).
const chatTypeCol = AUDIT_HEADERS.indexOf('chat_type');
assert.equal(chatTypeCol, AUDIT_HEADERS.indexOf('time_ist') + 1);
fixtureChats.forEach((c, i) => {
  assert.equal(fixtureAudit[i + 1][chatTypeCol], chatType(c), `${c.id} audit chat_type`);
  assert.equal(reportDrillRow(c).chat_type, chatType(c), `${c.id} drill chat_type`);
});
assert.equal(chatType(chat({ inSupportHours: true })), 'Working hours');
assert.equal(chatType(chat({ inSupportHours: false })), 'Non Working hours');
assert.equal(chatType(chat({ inSupportHours: null })), 'Non Working hours');

console.log('Report model checks passed.');
