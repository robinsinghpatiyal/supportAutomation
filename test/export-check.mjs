// Run: node test/export-check.mjs path/to/export.csv
//   or: node test/export-check.mjs path/to/export.json
// Parses with the app, builds audit and full CSV rows, exits 1 if a cell is empty
// (except the five auditor columns), a raw code leaks, or identity checks fail.
import { readFileSync } from 'node:fs';
import { parseExport, parseBlueMachinesExport, mergeConversations } from '../js/data.js';
import { runAudit } from '../js/audit.js';
import { AUDIT_HEADERS, AUDITOR_COLUMNS, FULL_HEADERS, auditRows, fullRows } from '../js/exports.js';
import { METRICS } from '../js/metrics.js';
import { REPORT_COLUMNS, REPORT_COUNT_KEYS, reportIdentityErrors, reportRows, sheetLine } from '../js/report.js';

const RAW_CODE = /\b(agent_joined|support_closed|no_agent_in_hours|freshchat_failed|after_ack|handed_off|handoff_closed_hours|refund_payment|asked_for_person|external_data|turn_index)\b/;
const COUNT_COLS = [
  'outcome', 'handoff', 'explicitly_resolved', 'bot_csat',
  'agent_csat_response', 'agent_csat_reason', 'agent_csat_triggered',
  'not_happened_reason', 'ooo_handling',
];

const file = process.argv[2];
if (!file) {
  console.error('Usage: node test/export-check.mjs <file.csv|file.json>');
  process.exit(1);
}

const text = readFileSync(file, 'utf8');
const docs = /\.csv$/i.test(file) ? parseBlueMachinesExport(text) : parseExport(text);
const { conversations } = mergeConversations([], docs);
runAudit(conversations, {});

const audit = auditRows(conversations, { escalations: {} });
const full = fullRows(conversations, { escalations: {} });
const fail = [];

if (JSON.stringify(audit[0]) !== JSON.stringify(AUDIT_HEADERS)) {
  fail.push('audit header does not match AUDIT_HEADERS');
}
if (JSON.stringify(full[0]) !== JSON.stringify(FULL_HEADERS)) {
  fail.push('full header does not match FULL_HEADERS');
}
if (FULL_HEADERS.some((h) => h.startsWith('disp_'))) {
  fail.push('full export still has disp_ columns');
}

function checkTable(name, rows) {
  const head = rows[0];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.length !== head.length) {
      fail.push(`${name} row ${i} has ${row.length} cells, expected ${head.length}`);
      continue;
    }
    for (let j = 0; j < head.length; j++) {
      const col = head[j];
      const cell = row[j];
      const empty = cell === null || cell === undefined || cell === '';
      if (name === 'audit' && empty && !AUDITOR_COLUMNS.includes(col)) {
        fail.push(`${name} ${conversations[i - 1]?.id || i} ${col} is empty`);
      }
      if (col === 'agent_csat_reason' && empty) {
        fail.push(`${name} ${conversations[i - 1]?.id || i} agent_csat_reason is empty`);
      }
      const text = cell === null || cell === undefined ? '' : String(cell);
      if (RAW_CODE.test(text)) fail.push(`${name} ${conversations[i - 1]?.id || i} ${col} has a raw code: ${text.slice(0, 80)}`);
      if (col === 'transcript' && (text.includes('{delivery=') || text.includes('<b>'))) {
        fail.push(`${name} ${conversations[i - 1]?.id || i} transcript has delivery receipts or HTML`);
      }
    }
  }
}

checkTable('audit', audit);
checkTable('full', full);

const auditByCol = (col) => {
  const i = AUDIT_HEADERS.indexOf(col);
  return audit.slice(1).map((row) => row[i]);
};

const handoffCol = auditByCol('handoff');
const handoffYesEngaged = conversations.filter((c, i) => c.engaged && handoffCol[i] === 'Agent joined').length;
const joinedNoEmployerMessage = conversations.filter((c, i) => !c.engaged && handoffCol[i] === 'Agent joined').length;

const csatDsat = auditByCol('explicitly_resolved').filter((v) => v === 'CSAT' || v === 'DSAT').length;
const expectedCsatDsat = conversations.filter((c) => {
  if (c.botCsatState === 'yes' || c.botCsatState === 'no') return true;
  if (c.botCsatState && c.botCsatState !== 'not_asked') return false;
  const answers = (c.resolveAnswers || []).filter((a) => a.answer === 'yes' || a.answer === 'no');
  if (answers.length) return true;
  const v = String(c.resolvedByEmployer || '').toLowerCase();
  return v === 'yes' || v === 'no';
}).length;
if (csatDsat !== expectedCsatDsat) {
  fail.push(`explicitly_resolved CSAT+DSAT ${csatDsat} !== chats with bot CSAT yes/no plus older answers ${expectedCsatDsat}`);
}

for (const c of conversations) {
  for (const r of c.handoffRequests || []) {
    if (r.source !== 'bot') continue;
    if (!Number.isInteger(r.messageIndex) || r.messageIndex < 0) continue;
    const m = c.messages[r.messageIndex];
    if (!m || m.speaker !== 'User') {
      fail.push(`${c.id} bot handoff request #${r.no} messageIndex ${r.messageIndex} is ${m ? m.speaker : 'missing'}, not a User message`);
    }
  }
}

const failedThenJoinAt = conversations.findIndex((c) => c.id === 'fx-failed-then-join');
if (failedThenJoinAt >= 0) {
  const c = conversations[failedThenJoinAt];
  const results = auditByCol('handoff_results')[failedThenJoinAt];
  const reason = auditByCol('handoff_reason')[failedThenJoinAt];
  const transcript = String(auditByCol('transcript')[failedThenJoinAt] || '');
  if (c.handoffRequests.length !== 2) fail.push(`fx-failed-then-join requests ${c.handoffRequests.length}, expected 2`);
  if (c.handoffRequests.some((r) => r.source === 'session_only')) fail.push('fx-failed-then-join has a session_only request');
  if (results !== 'Freshchat failed; Agent joined') fail.push(`fx-failed-then-join handoff_results ${results}`);
  if (reason !== 'Not stated (Employer asked for a person) ×2') fail.push(`fx-failed-then-join handoff_reason ${reason}`);
  if (!transcript.includes('[Handoff requested · Freshchat failed]')
    || !transcript.includes('[Handoff requested · Agent joined]')) {
    fail.push('fx-failed-then-join transcript is missing the two handoff call lines');
  }
}

const report = reportRows(conversations, { hideTests: false });
if (handoffYesEngaged !== report.total.handshake_done) {
  fail.push(`handoff Yes (engaged) ${handoffYesEngaged} !== No. of Handshake done working hrs ${report.total.handshake_done}`);
}
for (const row of [report.total, ...report.days]) {
  const where = row.date || 'total';
  for (const msg of reportIdentityErrors(row)) fail.push(`report ${where}: ${msg}`);
}
for (const key of REPORT_COUNT_KEYS) {
  const sum = report.days.reduce((n, day) => n + day[key], 0);
  if (sum !== report.total[key]) fail.push(`report total ${key} ${report.total[key]} !== sum of days ${sum}`);
}

const counts = (col) => {
  const m = {};
  for (const v of auditByCol(col)) m[v] = (m[v] || 0) + 1;
  return m;
};

console.log(`file ${file}`);
console.log(`conversations ${conversations.length}, audit rows ${audit.length - 1}, full rows ${full.length - 1}`);
console.log('agent-joined chats with no employer message', joinedNoEmployerMessage);
for (const col of COUNT_COLS) {
  const m = counts(col);
  console.log(col, Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(' | ') || '(none)');
}

console.log('report total', sheetLine(report.total));
console.log('report volume', ['total_chats', 'typed_chats', 'ooo_chats', 'wh_chats', 'opened', 'handshake_failed_wh', 'handshake_needed_or_requested']
  .map((key) => `${METRICS[key].label}=${report.total[key]}`).join(' | '));

if (fail.length) {
  console.error(`\nFAILED ${fail.length}\n${fail.join('\n')}`);
  process.exit(1);
}
console.log('\nExport checks passed.');
