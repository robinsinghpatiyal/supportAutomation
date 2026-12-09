import { default as assert } from 'node:assert/strict';
import { cleanTranscript } from '../js/exports.js';
import {
  REPORT_COUNT_KEYS, REPORT_DRILL_KEYS, reportRows, reportCellChats, reportCategory,
  reportDrillRow, reportIdentityErrors,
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
    csatAsked: 1,
    agentCsatState: 'yes',
    agentCsatSource: 'button',
  }),
  chat({
    id: 'csat-no-human',
    inSupportHours: true,
    disposition: { happened: true, needed: 'employer_asked', requested: 'platform_csat_no', neededWhileClosed: false, notHappenedReason: null },
    botCsatState: 'no',
    handoffRequests: [{ source: 'csat_no', happened: true, notHappenedReason: null }],
    csatAsked: 1,
    agentCsatState: 'no',
  }),
  chat({
    id: 'csat-no-stay',
    inSupportHours: true,
    botCsatState: 'no',
    handoffRequests: [{ source: 'csat_no', happened: false, notHappenedReason: 'support_closed' }],
    disposition: { happened: false, needed: 'employer_asked', requested: 'platform_csat_no', neededWhileClosed: true, notHappenedReason: 'support_closed' },
  }),
  chat({ id: 'csat-other', botCsatState: 'other' }),
  chat({ id: 'csat-blank', botCsatState: 'no_answer' }),
  chat({ id: 'human-na', csatAsked: 2, agentCsatState: 'no_answer', disposition: { happened: true } }),
  chat({
    id: 'next-day',
    dateIST: '2026-12-09',
    inSupportHours: false,
    outcome: 'unresolved',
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
assert.equal(report.total.total_chats, 9);
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'total_chats' }).some((c) => c.id === 'opened'));
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'total_chats' }).some((c) => c.id === 'test-chat'));
assert.ok(!reportCellChats(convs, opts, { day: 'total', key: 'opened' }).some((c) => c.id === 'out-of-range'));

const shown = reportRows(convs, { hideTests: false });
assert.ok(shown.total.total_chats > report.total.total_chats);

for (const row of [report.total, ...report.days]) {
  const where = row.date || 'total';
  const errors = reportIdentityErrors(row);
  assert.deepEqual(errors, [], where);
}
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
assert.equal(drill.handoff, 'Agent joined');
assert.equal(drill.transcript, cleanTranscript(full));
assert.match(drill.transcript, /Need a refund/);
assert.equal(drill.chat_type, 'Working hours');
assert.equal(drill.bot_csat_sent, 'Sent');
assert.equal(drill.bot_csat_response, 'Yes');
assert.equal(drill.human_csat_triggered, 'Sent');
assert.equal(drill.human_csat_response, 'No');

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
assert.equal(sparse.chat_type, 'Non working hours');
assert.equal(sparse.bot_csat_sent, 'Not Sent');
assert.equal(sparse.bot_csat_response, '—');
assert.equal(sparse.human_csat_triggered, 'Not Sent');
assert.equal(sparse.human_csat_response, '—');
assert.equal(sparse.handoff, 'BOT resolved');

const na = reportDrillRow(chat({ botCsatState: 'other', csatAsked: 1, agentCsatState: 'other' }));
assert.equal(na.bot_csat_response, 'NA');
assert.equal(na.human_csat_response, 'NA');

console.log('Report model checks passed.');
