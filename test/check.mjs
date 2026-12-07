// Run: node test/check.mjs path/to/export.json
//   or: node test/check.mjs path/to/bluemachines-export.csv
// Prints how the app reads the export and how many chats land in each audit queue.
import { readFileSync } from 'node:fs';
import { parseExport, parseBlueMachinesExport, mergeConversations } from '../js/data.js';
import { runAudit } from '../js/audit.js';
import { summarize, daily, topIntents, topTags } from '../js/metrics.js';
import { CATEGORIES } from '../js/config.js';

const file = process.argv[2];
const text = readFileSync(file, 'utf8');
const docs = /\.csv$/i.test(file) ? parseBlueMachinesExport(text) : parseExport(text);
const { conversations, skipped } = mergeConversations([], docs);
runAudit(conversations, {});
const live = conversations.filter((c) => !c.isTest);
console.log(`records ${docs.length}, conversations ${conversations.length} (tests ${conversations.length - live.length}), skipped ${skipped}`);
console.log('shapes', conversations.reduce((m, c) => ({ ...m, [c.shape]: (m[c.shape] || 0) + 1 }), {}));
const s = summarize(live);
console.log(JSON.stringify({ ...s, categoryCounts: undefined, categoryAlerts: undefined }, (k, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v)));
for (const cat of CATEGORIES) console.log(`${cat.name.padEnd(36)} ${String(s.categoryCounts[cat.key]).padStart(4)}  alerts ${s.categoryAlerts[cat.key]}`);
console.log('daily', daily(live));
console.log('intents', topIntents(live).map((r) => `${r.name}:${r.count}`).join(' | '));
console.log('tags', topTags(live).map((r) => `${r.name}:${r.count}`).join(' | '));
const show = (key, n = 3) => {
  console.log(`\n--- ${key}`);
  live.filter((c) => c.audit[key]).slice(0, n).forEach((c) => console.log(c.id, c.dateIST, c.timeIST, '|', c.audit[key].reasons.join(' / '), c.audit[key].alert ? `[ALERT ${c.audit[key].alert}]` : ''));
};
for (const cat of CATEGORIES) show(cat.key);

const reqs = live.flatMap((c) => c.handoffRequests || []);
const countBy = (key) => {
  const m = {};
  for (const r of reqs) m[r[key]] = (m[r[key]] || 0) + 1;
  return m;
};
const engaged = live.filter((c) => c.engaged);
const noReplyReasons = live.flatMap((c) => (c.audit.flow_checks?.reasons || []).filter((r) => /^No reply:/.test(r)));
const botAsked = live.filter((c) => c.botCsatAsked > 0 || c.botCsat !== null);
const typedAnswers = live.filter((c) => !c.botCsatNoMessage && (c.botCsat === 'yes' || c.botCsat === 'no'));
console.log('\n--- handoff and CSAT ---');
console.log('engaged', engaged.length);
console.log('handoff requests', reqs.length, 'in', new Set(reqs.map((r) => r.conversationId)).size, 'chats');
console.log('source', countBy('source'));
console.log('result', countBy('result'));
console.log('reason', countBy('reason'));
const clip = (text, n = 180) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, n);
const lastBotBefore = (messages, index) => {
  const start = Math.min(Number(index) || 0, messages.length) - 1;
  for (let i = start; i >= 0; i--) {
    if (messages[i] && messages[i].speaker === 'Bot') return messages[i].text || '';
  }
  return '';
};
console.log('\n--- not_clear requests ---');
let notClear = 0;
for (const c of live) {
  for (const r of c.handoffRequests || []) {
    if (r.reason !== 'not_clear') continue;
    notClear++;
    console.log(`${c.id} | employer: ${clip(r.employerText)} | prevBot: ${clip(lastBotBefore(c.messages, r.messageIndex))}`);
  }
}
console.log(`not_clear remaining ${notClear}`);
const fromCtx = [];
for (const c of live) {
  for (const r of c.handoffRequests || []) {
    if (!r.fromContext) continue;
    fromCtx.push({
      id: c.id,
      employer: clip(r.employerText),
      prevBot: clip(lastBotBefore(c.messages, r.messageIndex)),
      reason: r.reason,
    });
  }
}
for (let i = fromCtx.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [fromCtx[i], fromCtx[j]] = [fromCtx[j], fromCtx[i]];
}
console.log(`\n--- fromContext sample (${Math.min(10, fromCtx.length)} of ${fromCtx.length}) ---`);
fromCtx.slice(0, 10).forEach((r) => {
  console.log(`${r.id} | ${r.reason} | employer: ${r.employer} | prevBot: ${r.prevBot}`);
});
console.log('bot CSAT asked', botAsked.length, 'no employer message', live.filter((c) => c.botCsatNoMessage).length,
  'Yes', typedAnswers.filter((c) => c.botCsat === 'yes').length, 'No', typedAnswers.filter((c) => c.botCsat === 'no').length);
console.log('No reply reasons', noReplyReasons.length);
console.log('High-Volume Abandonment', s.categoryCounts.high_volume);
