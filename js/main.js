// Apna Expert Audit: app shell, routing and screens.
// All data stays in this browser tab: files are read locally and never uploaded.

import { parseExport, parseBlueMachinesExport, mergeConversations, chatEndedPhrase } from './data.js';
import { runAudit, explicitlyResolved, turnForUserMessage } from './audit.js';
import { summarize, daily, botQuality, METRICS } from './metrics.js';
import {
  REPORT_COLUMNS, REPORT_GROUPS as REPORT_HEAD_GROUPS, REPORT_CELL_LABELS, REPORT_DRILL_KEYS, REPORT_DRILL_HEADERS,
  DASHBOARD_FIELDS, DASHBOARD_GROUPS, HANDSHAKE_FAILED_REASONS, HUMAN_CSAT_NOT_SENT,
  OOO_MESSAGE_ISSUES, OOO_NOT_JUDGED_KEY, OOO_NOT_JUDGED_LABEL,
  reportRows, reportCellChats, reportDrillRow, dashboardKpis,
  handoffCategory, matchesHandoffCategory, chatType,
} from './report.js';
import { outcomeLabel } from './handoffs.js';
import { BUILD } from './version.js';
import {
  CATEGORIES, THRESHOLDS, HANDOFF_SOURCE_LABEL, HANDOFF_TOPIC_LABEL, RULES_LIVE_FROM,
  DISPOSITION_NEEDED, DISPOSITION_REQUESTED, NOT_HAPPENED_LABEL, NOT_HAPPENED_CHIP, TRIGGER_LABEL,
  OOO_HANDLING_LABEL, OUTCOME_DISPLAY, FAILURE_TAG_LABEL, INTENT_LABEL, EVALUATOR_CHECK_LABEL,
  REPLY_TYPE_LABEL, TOOL_NAME_LABEL, TOOL_RESULT_LABEL, HANDOFF_PHASE_LABEL, HANDOFF_STATUS_LABEL,
  LANGUAGE_LABEL, END_REASONS, END_REASON_LABEL, END_REASON_HELP, END_REASON_COLUMN_HELP, END_REASON_NOTE,
  EMPLOYER_MESSAGES_HELP, BOT_REPLIES_HELP, AGENT_MESSAGES_HELP, HANDOFF_CATEGORY_HELP, HANDOFF_CATEGORY_FILTERS, CHAT_TYPE_HELP,
  lookupLabel, plainLabel,
} from './config.js';
import { dailyChart } from './chart.js';
import { agentSummary, csatCounts, csatDaily, OUTCOME_LABEL, ANSWER_LABEL, NO_AGENT } from './agents.js';
import { csatDisplay, CSAT_FILTERS, matchesCsatFilter } from './csat.js';
import { auditRows, fullRows, csvText, cleanTranscript, displayPlatformLine, agentCsatReason, botCsatReviewTip, AUDIT_HEADERS, FULL_HEADERS } from './exports.js';
import { esc, fmtPct, fmtDate, toast, download, toCSV, parseCSV } from './ui.js';
import {
  REVIEW_RESULTS, REVIEW_OWNERS, REVIEW_RESULT_KEYS, REVIEW_VIEWS,
  getReview, allReviews, setReview, getReviewerName, setReviewerName,
  loadSavedView, saveView, matchesView, importReviews, exportReviewRows,
} from './reviews.js';

const ESC_KEY = 'apnaExpertAudit.escalations.v2';
const LEGACY_ESC_KEY = 'apnaExpertAudit.escalations.v1';
const PAGE_SIZE = 50;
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
const state = {
  convs: [],
  files: [],
  escalations: loadEscalations(),
  filters: {
    from: '', to: '', q: '', cat: '', handoff: '', handoffResult: '', handoffReason: '',
    handoffHappened: '', notHappened: '', oooHandling: '', handoffTopic: '', trigger: '',
    needed: '', requested: '', neededWhileClosed: '', outcome: '', endReason: '', handoffCat: '', chatType: '',
    botCsat: '', agentCsat: '', tag: '', yesRequest: '', evalVersion: '', hideTests: true, engagedOnly: true,
  },
  agentFilters: { agent: '', answer: '', outcome: '', q: '', sort: 'chats' },
  agentPageFilters: { name: '', role: 'all', answer: '', outcome: '', q: '' },
  detailBack: null,
  page: 1,
  agentPage: 1,
  agentChatPage: 1,
  reviewView: loadSavedView(),
  listLayout: 'audit',
  reportKey: '',
  moreFiltersOpen: false,
  hideEvalNotes: false,
  agentMoreCols: false,
};

const app = document.getElementById('app');

// ---------- escalations (stored in this browser) ----------

function loadEscalations() {
  try {
    const current = localStorage.getItem(ESC_KEY);
    if (current) return JSON.parse(current) || {};
    const legacy = JSON.parse(localStorage.getItem(LEGACY_ESC_KEY) || '{}') || {};
    const imported = Object.values(legacy).filter((e) => e && e.source === 'csv');
    const emptyImports = imported.filter((e) => !e.note && !e.by);
    // Older app versions could mistake a full conversation CSV for an escalation list.
    // Discard that polluted store instead of migrating thousands of false escalations.
    const polluted = imported.length >= 20 && emptyImports.length / imported.length >= 0.9;
    const migrated = polluted ? {} : legacy;
    localStorage.setItem(ESC_KEY, JSON.stringify(migrated));
    localStorage.removeItem(LEGACY_ESC_KEY);
    return migrated;
  } catch {
    return {};
  }
}
function saveEscalations() {
  try { localStorage.setItem(ESC_KEY, JSON.stringify(state.escalations)); } catch { /* storage blocked: kept for this tab only */ }
}
function importEscalations(text, name) {
  const rows = parseCSV(text);
  if (!rows.length) return 0;
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const fullExportColumns = ['audit_queues', 'bot_score_pct', 'employer_messages', 'primary_intent', 'explicitly_resolved'];
  if (fullExportColumns.filter((h) => head.includes(h)).length >= 2) {
    throw new Error('This is a full conversation export, not an escalations CSV');
  }
  let idCol = head.findIndex((h) => /conversation/.test(h));
  if (idCol < 0) idCol = head.findIndex((h) => h === 'id');
  const hasHeader = idCol >= 0;
  if (idCol < 0) idCol = 0;
  const noteCol = head.findIndex((h) => /note|comment|reason|issue/.test(h));
  const byCol = head.findIndex((h) => /^(by|agent|name|owner|reported by|flagged by)$/.test(h));
  let n = 0;
  rows.slice(hasHeader ? 1 : 0).forEach((r) => {
    const id = (r[idCol] || '').trim();
    if (!id) return;
    state.escalations[id] = {
      source: 'csv',
      note: noteCol >= 0 ? (r[noteCol] || '').trim() : '',
      by: byCol >= 0 ? (r[byCol] || '').trim() : '',
      at: new Date().toISOString(),
      file: name,
    };
    n++;
  });
  saveEscalations();
  return n;
}

// ---------- loading files ----------

// Remembers a loaded export: its records, the chats it added or completed, and its IST date range
function noteFile(name, kind, docs, res) {
  const ids = new Set(docs.map((d) => String(d.conversationId || d.conversation_id || d._id || '')));
  const dates = state.convs.filter((c) => ids.has(c.id)).map((c) => c.dateIST).filter(Boolean).sort();
  state.files.push({ name, kind, records: docs.length, added: res.added || 0, updated: res.updated || 0, from: dates[0] || '', to: dates[dates.length - 1] || '' });
}

async function loadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const messages = [];
  let skipped = 0;
  let added = 0;
  let updated = 0;
  let loaded = 0;
  for (const f of files) {
    const text = await f.text();
    if (/\.csv$/i.test(f.name)) {
      try {
        const docs = parseBlueMachinesExport(text);
        const res = mergeConversations(state.convs, docs);
        state.convs = res.conversations;
        skipped += res.skipped;
        added += res.added;
        updated += res.updated;
        loaded++;
        noteFile(f.name, 'BlueMachines CSV', docs, res);
      } catch (e) {
        if (e.message !== 'Not a BlueMachines conversation export') {
          messages.push(`Could not read ${f.name}: ${e.message}`);
          continue;
        }
        try {
          const n = importEscalations(text, f.name);
          messages.push(`${n} escalations from ${f.name}`);
        } catch (importError) {
          messages.push(`Could not read ${f.name}: ${importError.message}`);
        }
      }
      continue;
    }
    try {
      const docs = parseExport(text);
      const res = mergeConversations(state.convs, docs);
      state.convs = res.conversations;
      skipped += res.skipped;
      added += res.added;
      updated += res.updated;
      loaded++;
      noteFile(f.name, 'MongoDB export', docs, res);
    } catch (e) {
      messages.push(`Could not read ${f.name}: ${e.message}`);
    }
  }
  runAudit(state.convs, state.escalations);
  if (loaded) {
    const parts = [`${added} new chats`];
    if (updated) parts.push(`${updated} updated with a more complete copy`);
    messages.unshift(`${loaded} file${loaded > 1 ? 's' : ''} read: ${parts.join(', ')}`);
  }
  if (skipped) messages.push(`${skipped} records skipped`);
  toast(messages.join(' · ') || 'Nothing new in that file');
  updateStatus();
  route();
}

function loadText(text, name) {
  const csv = /\.csv$/i.test(name);
  const docs = csv ? parseBlueMachinesExport(text) : parseExport(text);
  const res = mergeConversations(state.convs, docs);
  state.convs = res.conversations;
  noteFile(name, csv ? 'BlueMachines CSV' : 'MongoDB export', docs, res);
  runAudit(state.convs, state.escalations);
  updateStatus();
  route();
}

function updateStatus() {
  const el = document.getElementById('data-status');
  const has = state.convs.length > 0;
  document.querySelectorAll('[data-needs-data]').forEach((b) => { b.disabled = !has; });
  if (!has) { el.textContent = 'No data loaded'; return; }
  const dates = state.convs.map((c) => c.dateIST).filter(Boolean).sort();
  const files = state.files.length;
  el.textContent = `${state.convs.length} chats${files ? ` from ${files} file${files > 1 ? 's' : ''}` : ''} · ${fmtDate(dates[0])} to ${fmtDate(dates[dates.length - 1])}`;
}

// ---------- filtering ----------

function inRange(c) {
  const f = state.filters;
  if (f.hideTests && c.isTest) return false;
  if (f.from && c.dateIST < f.from) return false;
  if (f.to && c.dateIST > f.to) return false;
  if (f.evalVersion && c.promptVersion !== f.evalVersion) return false;
  return true;
}

const TOPIC_FILTER_LABELS = [...new Set(Object.values(HANDOFF_TOPIC_LABEL))];
const ACTUALLY_REQUESTED = new Set(['bot', 'platform_csat_no', 'session_only']);

function matchesDispositionFilters(c, f) {
  const d = c.disposition || {};
  if (f.handoffHappened === 'yes' && !d.happened) return false;
  if (f.handoffHappened === 'no' && (d.happened || (d.needed === 'not_needed' && d.requested === 'not_needed'))) return false;
  if (f.handoffHappened === 'not_needed' && !(d.needed === 'not_needed' && d.requested === 'not_needed')) return false;
  if (f.notHappened && d.notHappenedReason !== f.notHappened) return false;
  if (f.oooHandling === 'any_issue' && !(d.oooHandling && d.oooHandling !== 'correct')) return false;
  if (f.oooHandling && f.oooHandling !== 'any_issue' && d.oooHandling !== f.oooHandling) return false;
  if (f.handoffTopic) {
    const hit = (c.handoffRequests || []).some((r) => r.topic === f.handoffTopic)
      || (d.whyRequested || []).some((w) => w.topic === f.handoffTopic);
    if (!hit) return false;
  }
  if (f.trigger) {
    const hit = (c.handoffRequests || []).some((r) => r.trigger === f.trigger)
      || (d.whyRequested || []).some((w) => w.trigger === f.trigger);
    if (!hit) return false;
  }
  if (f.needed === 'yes' && !(d.needed && d.needed !== 'not_needed')) return false;
  if (f.requested === 'yes' && !ACTUALLY_REQUESTED.has(d.requested)) return false;
  if (f.neededWhileClosed === 'yes' && !d.neededWhileClosed) return false;
  if (f.outcome && outcomeLabel(c) !== f.outcome) return false;
  if (f.endReason && c.endReason !== f.endReason) return false;
  if (f.handoffCat && !matchesHandoffCategory(c, f.handoffCat)) return false;
  if (f.chatType && (chatType(c) === 'Working hours') !== (f.chatType === 'wh')) return false;
  return true;
}

function listHref(params) {
  const q = new URLSearchParams(params).toString();
  return q ? `#/list?${q}` : '#/list';
}

function matchesListFilters(c) {
  const f = state.filters;
  const q = f.q.trim().toLowerCase();
  if (!inRange(c)) return false;
  if (f.engagedOnly && !c.engaged) return false;
  if (f.handoff === 'yes' && !c.handoff) return false;
  if (f.handoff === 'no' && c.handoff) return false;
  if (!matchesDispositionFilters(c, f)) return false;
  if (f.botCsat && !matchesCsatFilter(c.botCsatState, c.botCsatSource, f.botCsat)) return false;
  if (f.agentCsat && !matchesCsatFilter(c.agentCsatState, c.agentCsatSource, f.agentCsat)) return false;
  if (f.tag && !(c.failureTags || []).includes(f.tag)) return false;
  if (f.yesRequest === 'yes' && !(c.agentSessions || []).some((s) => s.yesRequests > 0)) return false;
  if (f.cat === 'any' && !c.categories.length) return false;
  if (f.cat === 'alerts' && !c.alerts.length) return false;
  if (f.cat && f.cat !== 'any' && f.cat !== 'alerts' && !c.audit[f.cat]) return false;
  if (q && !c.searchText.includes(q)) return false;
  return true;
}

function listFiltered() {
  const view = state.reviewView || 'alerts';
  return state.convs.filter((c) => matchesListFilters(c) && matchesView(c, view, getReview(c.id)));
}

function listRows() {
  const report = parseReportParam(listParams());
  if (report) return reportCellChats(reportUniverse(), reportFilterOpts(), report);
  return listFiltered();
}

function viewCounts() {
  const counts = Object.fromEntries(REVIEW_VIEWS.map((v) => [v.id, 0]));
  for (const c of state.convs) {
    if (!matchesListFilters(c)) continue;
    const review = getReview(c.id);
    for (const v of REVIEW_VIEWS) {
      if (matchesView(c, v.id, review)) counts[v.id]++;
    }
  }
  return counts;
}

function renderViewCounts() {
  const counts = viewCounts();
  app.querySelectorAll('#review-views [data-view]').forEach((b) => {
    const n = b.querySelector('.view-count');
    if (n) n.textContent = counts[b.dataset.view] ?? 0;
  });
}

function transcriptUserId(c) {
  return c.apnaEmployerId || c.employerId || '';
}

function fmtDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '–';
  const total = Math.max(0, Math.round(Number(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function istToday() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
function daysAgo(n) {
  return new Date(Date.now() + 5.5 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
}

function promptVersions() {
  return [...new Set(state.convs.map((c) => c.promptVersion).filter(Boolean))].sort();
}

function addIstDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

function rangePreset() {
  const f = state.filters;
  const today = istToday();
  const yest = daysAgo(1);
  if (!f.from && !f.to) return 'all';
  if (f.from === today && (!f.to || f.to === today)) return 'today';
  if (f.from === yest && f.to === yest) return 'yesterday';
  if (f.from === daysAgo(6) && (!f.to || f.to === today)) return '7';
  if (f.from === daysAgo(29) && (!f.to || f.to === today)) return '30';
  return '';
}

function formatRangeText(from, to) {
  if (!from && !to) return '';
  if (!to || from === to) return `${fmtDate(from)} ${from.slice(0, 4)}`;
  const left = `${fmtDate(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : ` ${from.slice(0, 4)}`}`;
  return `${left} – ${fmtDate(to)} ${to.slice(0, 4)}`;
}

function chosenRangeText() {
  const f = state.filters;
  const dates = state.convs.map((c) => c.dateIST).filter(Boolean).sort();
  if (!f.from && !f.to) return dates.length ? formatRangeText(dates[0], dates[dates.length - 1]) : '';
  return formatRangeText(f.from || dates[0] || f.to, f.to || istToday());
}

function dateFilters(opts = {}) {
  const f = state.filters;
  const range = rangePreset();
  const versions = promptVersions();
  const rangeText = chosenRangeText();
  return `
    <div class="field"><label>Range</label>
      <div class="seg" data-range>
        <button type="button" data-r="all" class="${range === 'all' ? 'on' : ''}">All</button>
        <button type="button" data-r="today" class="${range === 'today' ? 'on' : ''}">Today</button>
        <button type="button" data-r="yesterday" class="${range === 'yesterday' ? 'on' : ''}">Yesterday</button>
        <button type="button" data-r="7" class="${range === '7' ? 'on' : ''}">7 days</button>
        <button type="button" data-r="30" class="${range === '30' ? 'on' : ''}">30 days</button>
      </div>
    </div>
    <div class="field"><label for="f-from">From (IST)</label><input type="date" id="f-from" value="${esc(f.from)}"></div>
    <div class="field"><label for="f-to">To (IST)</label><input type="date" id="f-to" value="${esc(f.to)}"></div>
    ${rangeText ? `<span class="range-text">${esc(rangeText)}</span>` : ''}
    <div class="field"><label for="f-version">Prompt version</label>
      <select id="f-version">
        <option value="">All versions</option>
        ${versions.map((v) => `<option value="${esc(v)}" ${f.evalVersion === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select></div>
    <label class="check"><input type="checkbox" id="f-tests" ${f.hideTests ? 'checked' : ''}> Hide test chats</label>
    ${opts.hint ? `<span class="filter-hint">${esc(opts.hint)}</span>` : ''}`;
}

function bindDateFilters(root, onChange) {
  root.querySelectorAll('[data-range] button').forEach((b) => b.addEventListener('click', () => {
    const r = b.dataset.r;
    if (r === 'all') {
      state.filters.from = '';
      state.filters.to = '';
    } else if (r === 'today') {
      state.filters.from = istToday();
      state.filters.to = '';
    } else if (r === 'yesterday') {
      state.filters.from = daysAgo(1);
      state.filters.to = daysAgo(1);
    } else {
      state.filters.from = daysAgo(Number(r) - 1);
      state.filters.to = '';
    }
    state.page = 1;
    onChange(true);
  }));
  root.querySelector('#f-from').addEventListener('change', (e) => { state.filters.from = e.target.value; state.page = 1; onChange(true); });
  root.querySelector('#f-to').addEventListener('change', (e) => { state.filters.to = e.target.value; state.page = 1; onChange(true); });
  root.querySelector('#f-tests').addEventListener('change', (e) => { state.filters.hideTests = e.target.checked; state.page = 1; onChange(false); });
  root.querySelector('#f-version')?.addEventListener('change', (e) => { state.filters.evalVersion = e.target.value; state.page = 1; onChange(false); });
}

function sharedFilterPages(path) {
  return path === '/' || path === '' || path.startsWith('/dashboard') || path.startsWith('/list') || path.startsWith('/agents');
}

function syncSharedFilters(path) {
  const bar = document.getElementById('shared-filters');
  if (!bar) return;
  const show = state.convs.length && sharedFilterPages(path);
  if (!show) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  const hint = path.startsWith('/agents') ? 'Agent sessions are dated by the handoff request' : '';
  bar.innerHTML = dateFilters({ hint });
  bindDateFilters(bar, () => route());
}

function previousSpan() {
  const f = state.filters;
  if (!f.from && !f.to) return null;
  const to = f.to || istToday();
  const from = f.from || to;
  const t0 = Date.parse(`${from}T00:00:00+05:30`);
  const t1 = Date.parse(`${to}T00:00:00+05:30`);
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) return null;
  const days = Math.round((t1 - t0) / 86400000) + 1;
  return { from: addIstDays(from, -days), to: addIstDays(from, -1) };
}

function previousPeriodConvs() {
  const span = previousSpan();
  if (!span) return null;
  const f = state.filters;
  const list = state.convs.filter((c) => {
    if (f.hideTests && c.isTest) return false;
    if (f.evalVersion && c.promptVersion !== f.evalVersion) return false;
    return c.dateIST >= span.from && c.dateIST <= span.to;
  });
  return list.length ? list : null;
}

function previousPeriodSessions() {
  const span = previousSpan();
  if (!span) return null;
  const f = state.filters;
  const sessions = state.convs
    .filter((c) => !(f.hideTests && c.isTest))
    .filter((c) => !f.evalVersion || c.promptVersion === f.evalVersion)
    .flatMap((c) => c.agentSessions || [])
    .filter((s) => s.dateIST >= span.from && s.dateIST <= span.to);
  return sessions.length ? sessions : null;
}

function countDelta(curr, prev) {
  if (prev == null || curr == null || !Number.isFinite(Number(curr)) || !Number.isFinite(Number(prev))) return null;
  const diff = Number(curr) - Number(prev);
  if (!diff) return null;
  return { dir: diff > 0 ? 'up' : 'down', text: String(Math.abs(Math.round(diff * 10) / 10)) };
}

function pctDelta(curr, prev) {
  const d = countDelta(curr, prev);
  return d ? { ...d, text: `${d.text}%` } : null;
}

function valueClass(value) {
  const s = String(value ?? '').trim();
  if (s === '–' || /^\d+$/.test(s) || /^\d+(\.\d+)?%$/.test(s)) return 'value num';
  return 'value num value-text';
}

function metricTile(key, value, base, delta, href) {
  const m = METRICS[key];
  const label = m ? m.label : key;
  const help = m ? m.help : '';
  const deltaHtml = delta
    ? `<div class="delta ${esc(delta.dir)}">${delta.dir === 'up' ? '▲' : '▼'} ${esc(delta.text)}</div>`
    : '';
  const inner = `
    <div class="tile-head"><div class="label">${esc(label)}</div>
      ${help ? infoBtn(help, label) : ''}</div>
    <div class="${valueClass(value)}">${esc(value)}</div>
    ${base ? `<div class="sub">${esc(base)}</div>` : ''}
    ${deltaHtml}`;
  return href
    ? `<a class="card tile tile-link" href="${esc(href)}">${inner}</a>`
    : `<div class="card tile">${inner}</div>`;
}

function csatValueAndBase(yes, no, asked) {
  const y = Number(yes) || 0;
  const n = Number(no) || 0;
  const answers = y + n;
  const askedN = asked == null ? answers : Number(asked) || 0;
  if (!askedN && !answers) return { value: '–', base: 'none in this range' };
  if (answers < THRESHOLDS.minCsatAnswers) {
    return { value: `${y} Yes · ${n} No`, base: 'too few answers for a %' };
  }
  const p = Math.round((1000 * y) / answers) / 10;
  return { value: `${p}%`, base: `${answers} of ${askedN} answered` };
}

function csatShareCell(yes, no) {
  const y = Number(yes) || 0;
  const n = Number(no) || 0;
  if (y + n < THRESHOLDS.minCsatAnswers) {
    return `<td class="small" title="Too few answers for a %">—</td>`;
  }
  const p = Math.round((1000 * y) / (y + n)) / 10;
  return `<td class="small">${p}%</td>`;
}

// ---------- screens ----------

function renderUpload() {
  app.innerHTML = `
    <div class="dropzone" id="dropzone">
      <h1>Audit Apna Expert chats</h1>
      <p>Drop one or more MongoDB <b>supportPostChat</b> exports or BlueMachines transcripts CSVs here.</p>
      <p class="muted small">JSON, NDJSON or BlueMachines CSV. Select several files at once (Ctrl or Cmd click), drop them together, or add more later. A chat that is in more than one file is kept once, in its most complete copy.</p>
      <button class="btn primary" id="pick">Choose export files</button>
      <div class="howto">
        <b>How to export from MongoDB</b>
        <ol>
          <li>Compass: open the <code>supportPostChat</code> collection, optionally filter by date, then <i>Export Data → Export the full collection → JSON</i>.</li>
          <li>Or the command line: <code>mongoexport --uri "&lt;uri&gt;" --collection supportPostChat --jsonArray --out chats.json</code></li>
          <li>Or download the transcripts CSV directly from BlueMachines and drop it here.</li>
        </ol>
        <b>Support escalations</b>
        <p>To bring in chats your team escalated, drop a CSV with a <code>conversation_id</code> column (optional <code>note</code> and <code>by</code> columns). You can also mark chats inside the app.</p>
      </div>
      <p class="privacy">Files are read in your browser only. Nothing is uploaded or stored on a server, and closing or refreshing the tab clears the chats (escalation notes stay in this browser).</p>
    </div>`;
  app.querySelector('#pick').addEventListener('click', () => document.getElementById('file-input').click());
}

function renderOverview() {
  app.innerHTML = `
    <div class="section-head"><h2>Overview</h2></div>
    <div id="ov-body"></div>`;
  renderOverviewBody();
}

function funnelBar(label, n, max, href) {
  const w = max ? Math.max(n ? 2 : 0, (100 * n) / max) : 0;
  return `<a class="funnel-row" href="${esc(href)}">
    <span class="funnel-label">${esc(label)}</span>
    <span class="funnel-track"><span class="funnel-fill" style="width:${w}%"></span></span>
    <span class="funnel-n num">${n}</span>
  </a>`;
}

function reportCountLink(key, n) {
  const value = Number(n) || 0;
  if (!value) return '0';
  return `<a href="${esc(reportHref('total', key))}">${value}</a>`;
}

function humanNotSentLine(t) {
  const parts = HUMAN_CSAT_NOT_SENT.map(([, label, key]) => ({
    label: label.charAt(0).toLowerCase() + label.slice(1),
    key,
    n: t[key] || 0,
  })).filter((part) => part.n > 0);
  const total = parts.reduce((n, part) => n + part.n, 0);
  if (!total) return 'Human CSAT not sent 0';
  const reasons = parts.map((part) => `${part.label} ${reportCountLink(part.key, part.n)}`).join(' · ');
  return `Human CSAT not sent ${total}: ${reasons}`;
}

function oooMessageChips(t) {
  const chips = [
    ...OOO_MESSAGE_ISSUES.map(([key, label]) => ({ key, label, n: t[key] || 0 })),
    { key: OOO_NOT_JUDGED_KEY, label: OOO_NOT_JUDGED_LABEL, n: t[OOO_NOT_JUDGED_KEY] || 0 },
  ].filter((chip) => chip.n > 0);
  if (!chips.length) return '';
  return `<span class="chips">${chips.map((chip) => `<a class="chip warn" href="${esc(reportHref('total', chip.key))}">${esc(chip.label)} ${chip.n}</a>`).join('')}</span>`;
}

function csatPanel(report, otherReply, noAnswer) {
  const t = report.total;
  const line = (label, key, extra) => `<div class="ooo-row"><span>${esc(label)}</span> <b class="num">${reportCountLink(key, t[key])}</b>${extra || ''}</div>`;
  return `<div class="csat-split">
    <div>
      <h3>Bot CSAT</h3>
      ${line(METRICS.bot_csat_triggered.label, 'bot_csat_triggered')}
      ${line('CSAT Yes', 'bot_csat_yes')}
      ${line('CSAT No', 'bot_csat_no', ` <span class="muted">· CSAT No passed to human Count ${reportCountLink('bot_csat_no_to_human', t.bot_csat_no_to_human)}</span>`)}
      ${line('CSAT NA', 'bot_csat_na', ` <span class="muted">· no answer ${noAnswer} · other reply ${otherReply}</span>`)}
    </div>
    <div>
      <h3>Human connect CSAT</h3>
      ${line(METRICS.human_csat_triggered.label, 'human_csat_triggered')}
      ${line('CSAT Yes', 'human_csat_yes')}
      ${line('CSAT No', 'human_csat_no')}
      ${line('CSAT NA', 'human_csat_na')}
      <p class="muted small">${humanNotSentLine(t)}</p>
    </div>
  </div>`;
}

function renderOverviewBody() {
  const convs = state.convs.filter(inRange);
  const s = summarize(convs);
  const report = reportRows(convs, {});
  const prev = previousPeriodConvs();
  const prevReport = prev ? reportRows(prev, {}) : null;
  const q = botQuality(convs);
  const t = report.total;
  const pt = prevReport ? prevReport.total : null;
  // Headline bot CSAT: the question asked after "ok" / "thanks" only (the timer and End Chat
  // questions reach employers with no query or who are leaving); all triggers shown beside it.
  const ackPctOf = (r) => (r && (r.bot_csat_yes_ack + r.bot_csat_no_ack) >= THRESHOLDS.minCsatAnswers
    ? (100 * r.bot_csat_yes_ack) / (r.bot_csat_yes_ack + r.bot_csat_no_ack) : null);
  const ackTile = csatValueAndBase(t.bot_csat_yes_ack, t.bot_csat_no_ack, t.bot_csat_after_ack);
  const allAnswers = t.bot_csat_yes + t.bot_csat_no;
  const allPctText = allAnswers >= THRESHOLDS.minCsatAnswers
    ? `${Math.round((1000 * t.bot_csat_yes) / allAnswers) / 10}%` : `${t.bot_csat_yes} Yes · ${t.bot_csat_no} No`;
  const botTile = { value: ackTile.value, base: `${ackTile.base} · all triggers ${allPctText}` };
  const prevBotPct = ackPctOf(pt);
  const botPct = ackPctOf(t);
  const humanValue = `${t.human_csat_yes} Yes · ${t.human_csat_no} No`;
  const funnelMax = Math.max(t.handshake_needed_or_requested, t.handshake_requested, t.handshake_done, 1);
  const notDone = [
    { key: 'handshake_needed_ooo', label: METRICS.handshake_needed_ooo.label, chats: t.handshake_needed_ooo },
    ...HANDSHAKE_FAILED_REASONS.map(([reason, label]) => ({
      key: `handshake_failed_wh_${reason}`,
      label,
      chats: t[`handshake_failed_wh_${reason}`] || 0,
    })),
  ].filter((r) => r.chats);
  const stackTotal = notDone.reduce((n, r) => n + r.chats, 0) || 1;
  const otherReply = convs.filter((c) => c.engaged && c.botCsatState === 'other').length;
  const noAnswer = convs.filter((c) => c.engaged && c.botCsatState === 'no_answer').length;
  const tiles = [
    metricTile('typed_chats', t.typed_chats, `of ${t.total_chats} Total Chats`, countDelta(t.typed_chats, pt && pt.typed_chats), reportHref('total', 'typed_chats')),
    metricTile('handshake_done', t.handshake_done, `of ${t.typed_chats} Chats where employer responded`, countDelta(t.handshake_done, pt && pt.handshake_done), reportHref('total', 'handshake_done')),
    metricTile('handshake_failed_wh', t.handshake_failed_wh, `of ${t.handshake_needed_or_requested} needed or requested`, countDelta(t.handshake_failed_wh, pt && pt.handshake_failed_wh), reportHref('total', 'handshake_failed_wh')),
    metricTile('bot_csat_ack_yes_pct', botTile.value, botTile.base, pctDelta(botPct, prevBotPct), reportHref('total', 'bot_csat_after_ack')),
    metricTile('overviewAgentCsat', humanValue, `${t.human_csat_triggered} Human connect CSAT triggered`, countDelta(t.human_csat_yes, pt && pt.human_csat_yes), reportHref('total', 'human_csat_triggered')),
    metricTile('needsCheck', s.alerts, 'chats', countDelta(s.alerts, prev ? summarize(prev).alerts : null), '#/list?view=alerts'),
  ];
  const body = app.querySelector('#ov-body');
  body.innerHTML = `
    <div class="section tiles">
      ${tiles.join('')}
    </div>
    <div class="section card pad">
      <h2>Handshake funnel</h2>
      <div class="funnel">
        ${funnelBar(METRICS.handshake_needed_or_requested.label, t.handshake_needed_or_requested, funnelMax, reportHref('total', 'handshake_needed_or_requested'))}
        ${funnelBar(METRICS.handshake_requested.label, t.handshake_requested, funnelMax, reportHref('total', 'handshake_requested'))}
        ${funnelBar(METRICS.handshake_done.label, t.handshake_done, funnelMax, reportHref('total', 'handshake_done'))}
      </div>
      ${notDone.length ? `<h3 style="margin-top:14px">Not done</h3>
        <div class="stack">${notDone.map((r) => {
          const w = Math.max(2, (100 * r.chats) / stackTotal);
          const tone = r.key === 'handshake_needed_ooo' ? 'support_closed' : r.key.replace('handshake_failed_wh_', '');
          return `<a class="nh nh-${esc(tone)}" href="${esc(reportHref('total', r.key))}" title="${esc(r.label)}: ${r.chats}" style="width:${w}%">${r.chats}</a>`;
        }).join('')}</div>
        <div class="stack-legend">${notDone.map((r) => {
          const tone = r.key === 'handshake_needed_ooo' ? 'support_closed' : r.key.replace('handshake_failed_wh_', '');
          return `<a href="${esc(reportHref('total', r.key))}"><span class="swatch nh nh-${esc(tone)}"></span>${esc(r.label)} <span class="num">${r.chats}</span></a>`;
        }).join('')}</div>` : ''}
    </div>
    <div class="section card pad">
      <h2>CSAT</h2>
      ${csatPanel(report, otherReply, noAnswer)}
    </div>
    <div class="section">
      <div class="section-head"><h2>Bot quality</h2>
        <span class="muted small">Avg bot score ${s.avgBotScorePct === null ? '–' : `${Math.round(s.avgBotScorePct)}%`} · ${s.evaluated} evaluated chats</span>
      </div>
      <div class="card pad">
        <h3>By topic</h3>
        ${q.topics.length ? `<div class="table-wrap"><table class="list compact">
          <thead><tr><th>Topic</th><th class="num">Chats</th><th class="num">Avg bot score</th><th class="num">Handshake needed or requested %</th><th class="num">No. of Handshake done working hrs %</th><th class="num">Unresolved by bot %</th><th class="num">Bot CSAT Yes %</th><th>Most common failure</th></tr></thead>
          <tbody>${q.topics.map((r) => `<tr>
            <td>${esc(plainLabel(r.name, INTENT_LABEL))}</td>
            <td class="num">${r.chats}</td>
            <td class="num">${r.avgScore === null ? '–' : `${Math.round(r.avgScore)}%`}</td>
            <td class="num">${esc(fmtPct(r.neededPct))}</td>
            <td class="num">${esc(fmtPct(r.joinedPct))}</td>
            <td class="num">${esc(fmtPct(r.unresolvedPct))}</td>
            <td class="num">${r.botCsatYesPct === null ? `${r.botCsatYes} of ${(r.botCsatYes || 0) + (r.botCsatNo || 0)}` : esc(fmtPct(r.botCsatYesPct))}</td>
            <td>${r.topFailure ? esc(plainLabel(r.topFailure, FAILURE_TAG_LABEL)) : '–'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">No engaged chats in this range.</p>'}
      </div>
      <div class="card pad" style="margin-top:12px">
        <h3>Failure types</h3>
        ${q.tags.length ? `<div class="table-wrap"><table class="list compact">
          <thead><tr><th>Failure</th><th class="num">Chats</th><th class="num">Share of evaluated</th><th></th></tr></thead>
          <tbody>${q.tags.map((r) => `<tr>
            <td>${esc(plainLabel(r.name, FAILURE_TAG_LABEL))}</td>
            <td class="num">${r.count}</td>
            <td class="num">${esc(fmtPct(r.share))}</td>
            <td><a href="${listHref({ tag: r.name })}">Review →</a></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">No failure tags in this range.</p>'}
      </div>
      ${q.versions.length >= 2 ? `<div class="card pad" style="margin-top:12px">
        <h3>Prompt versions</h3>
        <div class="table-wrap"><table class="list compact">
          <thead><tr><th></th>${q.versions.map((v) => `<th>${esc(v.version)}</th>`).join('')}</tr></thead>
          <tbody>
            <tr><td>Chats</td>${q.versions.map((v) => `<td class="num">${v.chats}</td>`).join('')}</tr>
            <tr><td>Avg bot score</td>${q.versions.map((v) => `<td class="num">${v.avgScore === null ? '–' : `${Math.round(v.avgScore)}%`}</td>`).join('')}</tr>
            <tr><td>Handshake needed or requested %</td>${q.versions.map((v) => `<td class="num">${esc(fmtPct(v.neededPct))}</td>`).join('')}</tr>
            <tr><td>No. of Handshake done working hrs %</td>${q.versions.map((v) => `<td class="num">${esc(fmtPct(v.joinedPct))}</td>`).join('')}</tr>
            <tr><td>Unresolved by bot %</td>${q.versions.map((v) => `<td class="num">${esc(fmtPct(v.unresolvedPct))}</td>`).join('')}</tr>
            <tr><td>Bot CSAT Yes % (after ok / thanks)</td>${q.versions.map((v) => `<td class="num">${v.ackCsatYesPct === null ? `${v.ackCsatYes} of ${v.ackCsatAnswers}` : esc(fmtPct(v.ackCsatYesPct))}</td>`).join('')}</tr>
            <tr><td>Bot CSAT Yes %, all triggers</td>${q.versions.map((v) => `<td class="num">${v.botCsatYesPct === null ? `${v.botCsatYes} of ${v.botCsatAnswers}` : esc(fmtPct(v.botCsatYesPct))}</td>`).join('')}</tr>
            <tr><td>Top failures</td>${q.versions.map((v) => `<td class="small">${v.topFailures.length ? v.topFailures.map((t) => esc(plainLabel(t.name, FAILURE_TAG_LABEL))).join(', ') : '–'}</td>`).join('')}</tr>
          </tbody>
        </table></div>
      </div>` : ''}
    </div>
    <div class="section card pad">
      <h2>Handshake / Handshake needed Count OOO</h2>
      <div class="ooo-row">
        <a href="${esc(reportHref('total', 'handshake_needed_ooo'))}">${METRICS.handshake_needed_ooo.label} <b class="num">${t.handshake_needed_ooo}</b></a>
        <span>Out-of-hours message correct ${reportCountLink('ooo_message_correct', t.ooo_message_correct)} of ${reportCountLink('handshake_needed_ooo', t.handshake_needed_ooo)}${t.handshake_needed_ooo ? ` (${esc(fmtPct((100 * t.ooo_message_correct) / t.handshake_needed_ooo))})` : ''}</span>
        ${oooMessageChips(t)}
      </div>
    </div>
    <div class="section">
      <div class="section-head"><h2>Audit queues</h2></div>
      <div class="card"><div class="table-wrap"><table class="list compact queues-compact">
        <thead><tr><th>Queue</th><th class="num">Chats</th><th class="num">⚠</th><th></th></tr></thead>
        <tbody>${CATEGORIES.map((cat) => {
          const n = s.categoryCounts[cat.key];
          const alerts = s.categoryAlerts[cat.key];
          return `<tr>
            <td>${esc(cat.name)}${infoBtn(cat.rule, cat.name)}</td>
            <td class="num">${n}</td>
            <td class="num">${alerts ? `<span class="chip alert">${alerts}</span>` : '–'}</td>
            <td><a href="#/list?cat=${cat.key}">Review →</a></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div></div>
    </div>
    <div class="section card pad">
      <div class="section-head"><h2>Total Bot Resolved and No. of Handshake done working hrs per day</h2><span class="muted small">Hover a bar for the numbers</span></div>
      <div id="daily"></div>
    </div>
    ${loadedFilesHTML()}`;
  dailyChart(body.querySelector('#daily'), daily(convs));
  body.querySelectorAll('.tile-link .info, .queues-compact .info').forEach((b) => {
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
  });
}


function listParams() {
  const q = (location.hash || '').split('?')[1] || '';
  return new URLSearchParams(q);
}

function parseReportParam(params) {
  const raw = params.get('report') || '';
  const idx = raw.indexOf(':');
  if (idx <= 0) return null;
  const day = decodeURIComponent(raw.slice(0, idx));
  const key = decodeURIComponent(raw.slice(idx + 1));
  if (!day || !key || key === 'date' || !REPORT_CELL_LABELS[key]) return null;
  return { day, key };
}

function reportFilterOpts() {
  const f = state.filters;
  return { from: f.from || '', to: f.to || '', hideTests: !!f.hideTests };
}

function reportUniverse() {
  const f = state.filters;
  return state.convs.filter((c) => !f.evalVersion || c.promptVersion === f.evalVersion);
}

function currentReport() {
  const built = reportRows(reportUniverse(), reportFilterOpts());
  return built;
}

function reportHref(day, key) {
  return `#/list?report=${day}:${key}`;
}

function reportNumber(n, day, key) {
  const value = Number(n) || 0;
  if (!value) return '0';
  return `<a href="${esc(reportHref(day, key))}">${value}</a>`;
}

function reportMetricNumber(n, day, key) {
  const value = Number(n) || 0;
  return `<a href="${esc(reportHref(day, key))}">${value}</a>`;
}

function infoBtn(help, label) {
  if (!help) return '';
  return ` <button type="button" class="info" data-tip="${esc(help)}" aria-label="${esc(label)}">ⓘ</button>`;
}

function metricHelp(key) {
  return METRICS[key]?.help || '';
}

function reportKpi(label, key, value) {
  const n = Number(value) || 0;
  const num = n
    ? `<a class="value num" href="${esc(reportHref('total', key))}">${n}</a>`
    : '<div class="value num">0</div>';
  return `<div class="card tile">
    <div class="tile-head"><div class="label">${esc(label)}</div>${infoBtn(metricHelp(key), label)}</div>
    ${num}
  </div>`;
}

function reportTableHead() {
  const groups = REPORT_HEAD_GROUPS.map((g) => `<th colspan="${g.span}">${g.title ? esc(g.title) : ''}</th>`).join('');
  const cols = REPORT_COLUMNS.map((col) => {
    const help = col.key === 'date' ? metricHelp('date') : metricHelp(col.key);
    return `<th>${esc(col.label)}${infoBtn(help, col.label)}</th>`;
  }).join('');
  return `<thead><tr class="report-groups">${groups}</tr><tr>${cols}</tr></thead>`;
}

function reportTableRow(row, day) {
  const cells = REPORT_COLUMNS.map((col) => {
    if (col.key === 'date') {
      return `<td class="when">${day === 'total' ? 'Total' : esc(fmtDate(row.date))}</td>`;
    }
    return `<td class="num">${reportNumber(row[col.key], day, col.key)}</td>`;
  }).join('');
  return `<tr class="${day === 'total' ? 'report-total' : ''}">${cells}</tr>`;
}

function renderDashboard() {
  app.innerHTML = `
    <div class="section-head"><h2>Reports</h2><span class="muted small">Daily report for the selected dates. Every number opens those chats in Review.</span></div>
    <div id="dash-body"></div>`;
  renderDashboardBody();
}

function renderDashboardBody() {
  const convs = state.convs.filter(inRange);
  const d = dashboardKpis(convs);
  const report = currentReport();
  const body = app.querySelector('#dash-body');
  const colCount = d.days.length + 2;
  body.innerHTML = `
    <div class="section tiles report-kpis">
      ${reportKpi(METRICS.total_chats.label, 'total_chats', report.total.total_chats)}
      ${reportKpi(METRICS.typed_chats.label, 'typed_chats', report.total.typed_chats)}
      ${reportKpi(METRICS.ooo_chats.label, 'ooo_chats', report.total.ooo_chats)}
      ${reportKpi(METRICS.wh_chats.label, 'wh_chats', report.total.wh_chats)}
    </div>
    <div class="section card">
      <div class="pager" style="justify-content:space-between">
        <b>Daily report (IST)</b>
        <button class="btn" id="report-export">Download report (CSV)</button>
      </div>
      <div class="table-wrap"><table class="list compact report-daily">
        ${reportTableHead()}
        <tbody>
          ${report.days.map((row) => reportTableRow(row, row.date)).join('')}
          ${reportTableRow(report.total, 'total')}
        </tbody>
      </table></div>
      <p class="muted small report-note">Handshake / Handshake needed Count OOO chats had no human agent, so they are also counted in Total Bot Resolved. Chats where employer responded = Total Bot Resolved + No. of Handshake done working hrs.</p>
    </div>
    <div class="section card">
      <div class="pager" style="justify-content:space-between">
        <b>How chats ended (IST)</b>
      </div>
      <div class="table-wrap"><table class="list compact report-daily report-ended">
        ${endReasonTableHead()}
        <tbody>
          ${report.days.map((row) => endReasonTableRow(row, row.date)).join('')}
          ${endReasonTableRow(report.total, 'total')}
        </tbody>
      </table></div>
    </div>
    <details class="section card details-metrics">
      <summary>Detailed metrics</summary>
      <div class="pager" style="justify-content:space-between">
        <b>By day (IST)</b>
        <button class="btn" id="dash-export">Export CSV</button>
      </div>
      <div class="table-wrap"><table class="list compact reports">
        <thead><tr><th>Metric</th>${d.days.map((row) => `<th class="num">${esc(fmtDate(row.date))}</th>`).join('')}<th class="num">Total</th></tr></thead>
        <tbody>${DASHBOARD_GROUPS.map((g) => {
          const fields = g.keys.map((key) => DASHBOARD_FIELDS.find((f) => f.key === key)).filter(Boolean);
          return `<tr class="group-row"><td colspan="${colCount}"><b>${esc(g.title)}</b></td></tr>
            ${fields.map((f) => `<tr>
              <td>${esc(f.label)}${infoBtn(METRICS[f.key]?.help || f.help, f.label)}</td>
              ${d.days.map((row) => `<td class="num">${g.id === 'csat_followup' ? reportMetricNumber(row[f.key], row.date, f.key) : row[f.key]}</td>`).join('')}
              <td class="num"><b>${g.id === 'csat_followup' ? reportMetricNumber(d[f.key], 'total', f.key) : d[f.key]}</b></td>
            </tr>`).join('')}`;
        }).join('') || `<tr><td colspan="${colCount}" class="muted">No chats where the employer responded in this range.</td></tr>`}</tbody>
      </table></div>
      ${d.days.some((row) => row.date === String(RULES_LIVE_FROM.v124).slice(0, 10)) ? '<p class="muted small" style="padding:8px 12px 12px">Platform CSAT started with prompt v124 on 4 Dec at about 16:15 IST. CSAT counts for 4 Dec cover only the time after that.</p>' : ''}
    </details>`;
  body.querySelector('#report-export').addEventListener('click', () => exportReportCSV(report));
  body.querySelector('#dash-export').addEventListener('click', () => exportDashboardCSV(d));
}

function endReasonTableHead() {
  const date = `<th>Date${infoBtn(metricHelp('date'), 'Date')}</th>`;
  const cols = END_REASONS.map((reason) => `<th>${esc(reason.label)}${infoBtn(metricHelp(reason.count), reason.label)}</th>`).join('');
  return `<thead><tr>${date}${cols}</tr></thead>`;
}

function endReasonTableRow(row, day) {
  const when = day === 'total' ? 'Total' : fmtDate(row.date);
  const cells = END_REASONS.map((reason) => `<td class="num">${reportNumber(row[reason.count], day, reason.count)}</td>`).join('');
  return `<tr class="${day === 'total' ? 'report-total' : ''}"><td class="when">${esc(when)}</td>${cells}</tr>`;
}

function exportReportCSV(report) {
  const extra = END_REASONS.map((reason) => ({ key: reason.count, label: METRICS[reason.count].label }));
  const head = [...REPORT_COLUMNS.map((col) => col.label), ...extra.map((col) => col.label)];
  const line = (row, day) => [
    ...REPORT_COLUMNS.map((col) => (col.key === 'date' ? (day === 'total' ? 'Total' : fmtDate(row.date)) : row[col.key])),
    ...extra.map((col) => row[col.key]),
  ];
  const rows = [
    head,
    ...report.days.map((row) => line(row, row.date)),
    line(report.total, 'total'),
  ];
  const f = state.filters;
  const range = f.from || f.to ? `-${f.from || 'start'}-to-${f.to || 'now'}` : '';
  download(`apna-expert-report${range}-${istToday()}.csv`, csvText(rows));
}

function exportDashboardCSV(d) {
  const f = state.filters;
  const head = ['date_ist', ...DASHBOARD_FIELDS.map((field) => field.csv)];
  const rows = [
    ['total', ...DASHBOARD_FIELDS.map((field) => d[field.key])],
    ...d.days.map((row) => [row.date, ...DASHBOARD_FIELDS.map((field) => row[field.key])]),
  ];
  const range = f.from || f.to ? `-${f.from || 'start'}-to-${f.to || 'now'}` : '';
  download(`apna-expert-dashboard${range}-${istToday()}.csv`, toCSV([head, ...rows]));
}

function loadedFilesHTML() {
  if (!state.files.length) return '';
  return `<div class="section card">
      <div class="pager" style="justify-content:space-between"><b>Loaded files</b><span class="muted small">A chat in more than one file is kept once, in its most complete copy (an agent chat finished after an earlier export, for example).</span></div>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>File</th><th>Type</th><th class="num">Records</th><th class="num">New chats</th><th class="num">Updated chats</th><th>Dates (IST)</th></tr></thead>
        <tbody>${state.files.map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.kind)}</td><td class="num">${f.records}</td><td class="num">${f.added}</td><td class="num">${f.updated}</td><td class="when">${esc(f.from ? `${fmtDate(f.from)}${f.to !== f.from ? ` to ${fmtDate(f.to)}` : ''}` : '–')}</td></tr>`).join('')}</tbody>
      </table></div>
    </div>`;
}

function applyListParams(params) {
  const f = state.filters;
  const funnel = ['cat', 'handoffHappened', 'notHappened', 'oooHandling', 'handoffTopic', 'trigger', 'needed', 'requested', 'neededWhileClosed', 'outcome', 'botCsat', 'agentCsat', 'tag', 'yesRequest'].some((k) => params.has(k));
  if (params.has('view') && REVIEW_VIEWS.some((v) => v.id === params.get('view'))) {
    state.reviewView = params.get('view');
    saveView(state.reviewView);
  } else if (funnel) {
    state.reviewView = 'all';
  }
  if (params.has('cat')) {
    f.cat = params.get('cat');
    f.engagedOnly = true;
  }
  if (params.has('handoffHappened')) f.handoffHappened = params.get('handoffHappened');
  if (params.has('notHappened')) f.notHappened = params.get('notHappened');
  if (params.has('oooHandling')) f.oooHandling = params.get('oooHandling');
  if (params.has('handoffTopic')) f.handoffTopic = params.get('handoffTopic');
  if (params.has('trigger')) f.trigger = params.get('trigger');
  if (params.has('needed')) f.needed = params.get('needed');
  if (params.has('requested')) f.requested = params.get('requested');
  if (params.has('neededWhileClosed')) f.neededWhileClosed = params.get('neededWhileClosed');
  if (params.has('outcome')) f.outcome = params.get('outcome');
  if (params.has('endReason') && END_REASON_LABEL[params.get('endReason')]) f.endReason = params.get('endReason');
  if (params.has('handoffCat') && HANDOFF_CATEGORY_FILTERS.some((o) => o.value === params.get('handoffCat'))) f.handoffCat = params.get('handoffCat');
  if (['wh', 'nwh'].includes(params.get('chatType'))) f.chatType = params.get('chatType');
  if (params.has('botCsat')) f.botCsat = params.get('botCsat');
  if (params.has('agentCsat')) f.agentCsat = params.get('agentCsat');
  if (params.has('tag')) f.tag = params.get('tag');
  if (params.has('yesRequest')) f.yesRequest = params.get('yesRequest');
}

function dispositionFilterFields(f, prefix) {
  const id = (name) => `${prefix}-${name}`;
  return `
      <div class="field"><label for="${id('handoff-happened')}">Handoff happened</label>
        <select id="${id('handoff-happened')}">
          <option value="">Any</option>
          <option value="yes" ${f.handoffHappened === 'yes' ? 'selected' : ''}>Yes</option>
          <option value="no" ${f.handoffHappened === 'no' ? 'selected' : ''}>No</option>
          <option value="not_needed" ${f.handoffHappened === 'not_needed' ? 'selected' : ''}>Not needed</option>
        </select></div>
      <div class="field"><label for="${id('not-happened')}">Why it didn't happen</label>
        <select id="${id('not-happened')}">
          <option value="">Any</option>
          ${Object.entries(NOT_HAPPENED_LABEL).map(([k, v]) => `<option value="${k}" ${f.notHappened === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select></div>
      <div class="field"><label for="${id('ooo-handling')}">Out-of-hours handling</label>
        <select id="${id('ooo-handling')}">
          <option value="">Any</option>
          <option value="any_issue" ${f.oooHandling === 'any_issue' ? 'selected' : ''}>Any out-of-hours issue</option>
          ${Object.entries(OOO_HANDLING_LABEL).map(([k, v]) => `<option value="${k}" ${f.oooHandling === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select></div>
      <div class="field"><label for="${id('handoff-topic')}">Handoff topic</label>
        <select id="${id('handoff-topic')}">
          <option value="">Any</option>
          ${TOPIC_FILTER_LABELS.map((v) => `<option value="${esc(v)}" ${f.handoffTopic === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select></div>
      <div class="field"><label for="${id('trigger')}">Trigger</label>
        <select id="${id('trigger')}">
          <option value="">Any</option>
          ${Object.entries(TRIGGER_LABEL).map(([k, v]) => `<option value="${k}" ${f.trigger === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
        </select></div>`;
}

function filterChipItems() {
  const f = state.filters;
  const items = [];
  const add = (key, label) => items.push({ key, label });
  if (f.q.trim()) add('q', `Search: ${f.q.trim()}`);
  if (f.cat === 'any') add('cat', 'In any audit queue');
  else if (f.cat === 'alerts') add('cat', '⚠ Needs a check');
  else if (f.cat) add('cat', CATEGORIES.find((c) => c.key === f.cat)?.name || f.cat);
  if (f.handoffHappened === 'yes') add('handoffHappened', 'Handoff happened');
  else if (f.handoffHappened === 'no') add('handoffHappened', "Handoff didn't happen");
  else if (f.handoffHappened === 'not_needed') add('handoffHappened', 'Handoff not needed');
  if (f.notHappened) add('notHappened', NOT_HAPPENED_LABEL[f.notHappened] || f.notHappened);
  if (f.oooHandling === 'any_issue') add('oooHandling', 'Any out-of-hours issue');
  else if (f.oooHandling) add('oooHandling', OOO_HANDLING_LABEL[f.oooHandling] || f.oooHandling);
  if (f.handoffTopic) add('handoffTopic', `Topic: ${f.handoffTopic}`);
  if (f.trigger) add('trigger', TRIGGER_LABEL[f.trigger] || f.trigger);
  if (f.needed === 'yes') add('needed', 'Needed');
  if (f.requested === 'yes') add('requested', 'Handoff requested');
  if (f.neededWhileClosed === 'yes') add('neededWhileClosed', 'Needed while closed');
  if (f.outcome) add('outcome', f.outcome);
  if (f.endReason) add('endReason', `Ended by: ${END_REASON_LABEL[f.endReason] || f.endReason}`);
  if (f.chatType) add('chatType', `Chat type: ${f.chatType === 'wh' ? 'Working hours' : 'Non Working hours'}`);
  if (f.handoffCat) add('handoffCat', `Handoff: ${HANDOFF_CATEGORY_FILTERS.find((o) => o.value === f.handoffCat)?.label || f.handoffCat}`);
  if (f.botCsat) add('botCsat', `Bot CSAT: ${CSAT_FILTERS.find((o) => o.value === f.botCsat)?.label || f.botCsat}`);
  if (f.agentCsat) add('agentCsat', `Human connect CSAT: ${CSAT_FILTERS.find((o) => o.value === f.agentCsat)?.label || f.agentCsat}`);
  if (f.tag) add('tag', plainLabel(f.tag, FAILURE_TAG_LABEL));
  if (f.yesRequest === 'yes') add('yesRequest', 'Agent asked for a Yes');
  if (!f.engagedOnly) add('engagedOnly', 'Including chats with no employer response');
  return items;
}

function clearFilter(key) {
  const f = state.filters;
  if (key === 'q') f.q = '';
  else if (key === 'engagedOnly') f.engagedOnly = true;
  else if (key in f) f[key] = '';
  if (key === 'endReason') writeListParam('endReason', '');
  if (key === 'handoffCat') writeListParam('handoffCat', '');
  if (key === 'chatType') writeListParam('chatType', '');
}

function clearAllExtraFilters() {
  const f = state.filters;
  f.q = '';
  f.cat = '';
  f.handoff = '';
  f.handoffHappened = '';
  f.notHappened = '';
  f.oooHandling = '';
  f.handoffTopic = '';
  f.trigger = '';
  f.needed = '';
  f.requested = '';
  f.neededWhileClosed = '';
  f.outcome = '';
  f.endReason = '';
  f.handoffCat = '';
  f.chatType = '';
  f.botCsat = '';
  f.agentCsat = '';
  f.tag = '';
  f.yesRequest = '';
  f.engagedOnly = true;
  writeListParam('endReason', '');
  writeListParam('handoffCat', '');
  writeListParam('chatType', '');
}

function renderFilterChips() {
  const el = app.querySelector('#filter-chips');
  if (!el) return;
  const items = filterChipItems();
  el.innerHTML = items.length
    ? `${items.map((x) => `<span class="chip">${esc(x.label)} <button type="button" class="chip-x" data-clear="${esc(x.key)}" aria-label="Remove">×</button></span>`).join('')}
       <button type="button" class="btn small" id="clear-filters">Clear all</button>`
    : '';
  el.querySelectorAll('[data-clear]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    clearFilter(b.dataset.clear);
    state.page = 1;
    const q = app.querySelector('#f-q');
    if (q && b.dataset.clear === 'q') q.value = '';
    if (b.dataset.clear === 'endReason') {
      const ended = app.querySelector('#f-end-reason');
      if (ended) ended.value = '';
    }
    if (b.dataset.clear === 'handoffCat') {
      const sel = app.querySelector('#f-handoff-cat');
      if (sel) sel.value = '';
    }
    if (b.dataset.clear === 'chatType') {
      const sel = app.querySelector('#f-chat-type');
      if (sel) sel.value = '';
    }
    renderListBody();
    renderFilterChips();
  }));
  el.querySelector('#clear-filters')?.addEventListener('click', () => {
    clearAllExtraFilters();
    state.page = 1;
    const q = app.querySelector('#f-q');
    if (q) q.value = '';
    const cat = app.querySelector('#f-cat');
    if (cat) cat.value = '';
    renderList(new URLSearchParams());
  });
}

function writeListParam(key, value) {
  const params = listParams();
  if (value) params.set(key, value);
  else params.delete(key);
  const q = params.toString();
  history.replaceState(null, '', q ? `#/list?${q}` : '#/list');
}

function reportBanner(report, count) {
  const when = report.day === 'total' ? 'Total' : fmtDate(report.day);
  const label = REPORT_CELL_LABELS[report.key] || report.key;
  const chats = `${count} chat${count === 1 ? '' : 's'}`;
  return `<div class="report-banner">From Reports: ${esc(when)} · ${esc(label)} · ${chats} <a href="#/list" id="report-clear">× clear</a></div>`;
}

function renderList(params) {
  const report = parseReportParam(listParams());
  const reportKey = report ? `${report.day}:${report.key}` : '';
  if (reportKey !== state.reportKey) {
    state.page = 1;
    if (reportKey) state.listLayout = 'report';
  }
  state.reportKey = reportKey;
  applyListParams(params);
  const f = state.filters;
  const counts = viewCounts();
  const banner = report ? reportBanner(report, reportCellChats(reportUniverse(), reportFilterOpts(), report).length) : '';
  app.innerHTML = `
    <div class="section-head"><h2>Review</h2></div>
    <div class="views" id="layout-switch">
      <button type="button" class="view-tab ${state.listLayout === 'report' ? '' : 'on'}" data-layout="audit">Audit</button>
      <button type="button" class="view-tab ${state.listLayout === 'report' ? 'on' : ''}" data-layout="report">Report</button>
    </div>
    ${banner}
    <div class="views ${report ? 'hidden' : ''}" id="review-views">
      ${REVIEW_VIEWS.map((v) => `<button type="button" class="view-tab ${state.reviewView === v.id ? 'on' : ''}" data-view="${v.id}">${esc(v.label)} <span class="view-count">${counts[v.id]}</span></button>`).join('')}
    </div>
    <div class="card pad ${report ? 'hidden' : ''}" id="list-filters">
      <div class="filters">
        <div class="field grow"><label for="f-q">Search</label><input type="search" id="f-q" placeholder="Name, phone, user id, conversation id or any text" value="${esc(f.q)}"></div>
        <div class="field"><label for="f-handoff-cat">Handoff</label>
          <select id="f-handoff-cat">
            <option value="">Any</option>
            ${HANDOFF_CATEGORY_FILTERS.map((o) => `<option value="${esc(o.value)}" ${f.handoffCat === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
          </select></div>
        <div class="field"><label for="f-chat-type">Chat type</label>
          <select id="f-chat-type">
            <option value="">Any</option>
            <option value="wh" ${f.chatType === 'wh' ? 'selected' : ''}>Working hours</option>
            <option value="nwh" ${f.chatType === 'nwh' ? 'selected' : ''}>Non Working hours</option>
          </select></div>
        <div class="field"><label for="f-end-reason">Ended by</label>
          <select id="f-end-reason">
            <option value="">Any</option>
            ${END_REASONS.map((r) => `<option value="${esc(r.key)}" ${f.endReason === r.key ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
          </select></div>
      </div>
      <div id="filter-chips" class="filter-chips"></div>
      <details class="more-filters" id="more-filters" ${state.moreFiltersOpen ? 'open' : ''}>
        <summary>More filters</summary>
        <div class="filters" style="margin-top:10px">
          <div class="field"><label for="f-cat">Audit queue</label>
            <select id="f-cat">
              <option value="">All chats</option>
              <option value="any" ${f.cat === 'any' ? 'selected' : ''}>In any audit queue</option>
              <option value="alerts" ${f.cat === 'alerts' ? 'selected' : ''}>⚠ Needs a check (handoff, review, Sales lead or file)</option>
              ${CATEGORIES.map((c) => `<option value="${c.key}" ${f.cat === c.key ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select></div>
          ${dispositionFilterFields(f, 'f')}
          <div class="field"><label for="f-outcome">Outcome</label>
            <select id="f-outcome">
              <option value="">Any</option>
              ${OUTCOME_DISPLAY.map((v) => `<option value="${esc(v)}" ${f.outcome === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select></div>
          <div class="field"><label for="f-bot-csat">Bot CSAT</label>
            <select id="f-bot-csat">${csatFilterOptions(f.botCsat)}</select></div>
          <div class="field"><label for="f-agent-csat">Human connect CSAT</label>
            <select id="f-agent-csat">${csatFilterOptions(f.agentCsat)}</select></div>
          <div class="field"><label for="f-tag">Failure tag</label>
            <select id="f-tag">
              <option value="">Any</option>
              ${Object.entries(FAILURE_TAG_LABEL).map(([k, v]) => `<option value="${esc(k)}" ${f.tag === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
            </select></div>
          <label class="check"><input type="checkbox" id="f-engaged" ${f.engagedOnly ? 'checked' : ''}> Only chats where the employer responded</label>
        </div>
      </details>
    </div>
    <div id="cat-note"></div>
    <div class="section card" id="list-body"></div>`;
  app.querySelectorAll('#layout-switch [data-layout]').forEach((b) => b.addEventListener('click', () => {
    state.listLayout = b.dataset.layout === 'report' ? 'report' : 'audit';
    state.page = 1;
    renderList(listParams());
  }));
  app.querySelector('#report-clear')?.addEventListener('click', () => { state.listLayout = 'audit'; });
  const root = app.querySelector('#list-filters');
  app.querySelectorAll('#review-views [data-view]').forEach((b) => b.addEventListener('click', () => {
    state.reviewView = b.dataset.view;
    saveView(state.reviewView);
    state.page = 1;
    renderList(new URLSearchParams());
  }));
  root.querySelector('#f-q').addEventListener('input', (e) => { f.q = e.target.value; state.page = 1; renderListBody(); renderFilterChips(); });
  root.querySelector('#more-filters').addEventListener('toggle', (e) => { state.moreFiltersOpen = e.target.open; });
  const bindSel = (id, key) => {
    const el = root.querySelector(id);
    if (!el) return;
    el.addEventListener('change', (e) => {
      const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      f[key] = value;
      state.page = 1;
      if (key === 'cat') history.replaceState(null, '', f.cat ? `#/list?cat=${f.cat}` : '#/list');
      if (key === 'endReason') writeListParam('endReason', value);
      if (key === 'handoffCat') writeListParam('handoffCat', value);
      if (key === 'chatType') writeListParam('chatType', value);
      renderListBody();
      renderFilterChips();
    });
  };
  bindSel('#f-cat', 'cat');
  bindSel('#f-handoff-happened', 'handoffHappened');
  bindSel('#f-not-happened', 'notHappened');
  bindSel('#f-ooo-handling', 'oooHandling');
  bindSel('#f-handoff-topic', 'handoffTopic');
  bindSel('#f-trigger', 'trigger');
  bindSel('#f-outcome', 'outcome');
  bindSel('#f-end-reason', 'endReason');
  bindSel('#f-handoff-cat', 'handoffCat');
  bindSel('#f-chat-type', 'chatType');
  bindSel('#f-bot-csat', 'botCsat');
  bindSel('#f-agent-csat', 'agentCsat');
  bindSel('#f-tag', 'tag');
  bindSel('#f-engaged', 'engagedOnly');
  renderFilterChips();
  renderListBody();
}

function csatFilterOptions(selected) {
  const current = selected === 'none' ? 'not_asked' : selected === 'not_in_export' ? 'no_answer' : selected;
  return `<option value="">Any</option>${CSAT_FILTERS.map((opt) => `<option value="${opt.value}" ${current === opt.value ? 'selected' : ''}>${esc(opt.label)}</option>`).join('')}`;
}

function csatTypedNote(state, source, text) {
  if (!text || !(source === 'typed' || state === 'other')) return '';
  const shown = String(text).replace(/\s+/g, ' ').trim();
  const clipped = shown.length > 80 ? `${shown.slice(0, 79)}…` : shown;
  return `<br><span class="muted small">"${esc(clipped)}"</span>`;
}

function botCsatNotes(c) {
  const bits = [];
  if (c.botCsatTrigger === 'after_ack') bits.push('after ok');
  else if (c.botCsatTrigger === 'timer') bits.push('timer');
  if (c.botCsatAskedBy === 'bot') bits.push('asked by the bot');
  if (c.botCsatAfterClosed) bits.push('after support was closed');
  return bits.length ? ` <span class="muted small">(${esc(bits.join(', '))})</span>` : '';
}

// Same value as the Reports download's handoff column. Edge cases show their type underneath.
function handoffChip(c) {
  const cat = handoffCategory(c);
  if (cat.key === 'agent_joined') return '<span class="chip good">Agent joined</span>';
  if (cat.key === 'needed_ooo') return '<span class="chip warn">Handshake needed - OOO</span>';
  if (cat.key === 'edge') {
    const alert = cat.edge === 'handshake' && (cat.reason === 'needed_not_requested' || cat.reason === 'said_connecting_only');
    const sub = cat.edge === 'handshake'
      ? `Handshake failure: ${NOT_HAPPENED_CHIP[cat.reason] || NOT_HAPPENED_LABEL[cat.reason] || cat.reason}`
      : cat.detail;
    return `<span class="chip ${cat.edge === 'unresolved' ? 'warn' : 'alert'}" title="${esc(cat.label)}">${alert ? '⚠ ' : ''}Edge case</span><div class="muted small handoff-sub" title="${esc(cat.label)}">${esc(sub)}</div>`;
  }
  return '<span class="chip">BOT resolved</span>';
}

function csatListChip(stateVal, source, typedText, tip) {
  const title = (text) => (text ? ` title="${esc(text)}"` : '');
  if (stateVal === 'yes' || stateVal === 'no') {
    return `<span class="chip ${stateVal === 'yes' ? 'good' : 'alert'}"${title(tip)}>${esc(csatDisplay(stateVal, source))}</span>`;
  }
  if (stateVal === 'no_answer') return `<span class="chip"${title(tip)}>No answer</span>`;
  if (stateVal === 'other') {
    const shown = String(typedText || '').replace(/\s+/g, ' ').trim();
    const fallback = shown ? `Asked, employer asked something else: ${shown}` : 'Asked, employer asked something else';
    return `<span class="chip"${title(tip || fallback)}>Other reply</span>`;
  }
  return `<span class="chip"${title(tip)}>—</span>`;
}

function verdictChip(label, value, cls = '') {
  return `<span class="chip ${cls}">${esc(label)}: ${esc(value)}</span>`;
}

function verdictBar(c) {
  const d = c.disposition || {};
  const cat = handoffCategory(c);
  const handoff = cat.label;
  const handoffCls = cat.key === 'agent_joined' ? 'good'
    : cat.key === 'needed_ooo' || cat.edge === 'unresolved' ? 'warn'
      : cat.key === 'edge' ? 'alert' : '';
  const hasAgent = (c.agentSessions || []).length > 0 || c.handoff;
  const agent = hasAgent ? csatDisplay(c.agentCsatState, c.agentCsatSource) : 'No agent chat';
  const ooo = d.oooHandling
    ? verdictChip('Out of hours', OOO_HANDLING_LABEL[d.oooHandling] || d.oooHandling, d.oooHandling !== 'correct' ? 'warn' : '')
    : '';
  return `${verdictChip('Outcome', outcomeLabel(c))}
      ${verdictChip('Handoff', handoff, handoffCls)}${infoBtn(HANDOFF_CATEGORY_HELP, 'Handoff')}
      ${verdictChip('Bot CSAT', csatDisplay(c.botCsatState, c.botCsatSource), c.botCsat === 'yes' ? 'good' : c.botCsat === 'no' ? 'alert' : '')}
      ${verdictChip('Human connect CSAT', agent, c.agentCsat === 'yes' ? 'good' : c.agentCsat === 'no' ? 'alert' : '')}
      ${ooo}
      ${queueChips(c)}`;
}

function reviewPill(review) {
  if (!review || !review.result) return '<span class="chip">Not reviewed</span>';
  const cls = { pass: 'good', minor: 'warn', major: 'alert', critical: 'alert' }[review.result] || '';
  return `<span class="chip ${cls}">${esc(REVIEW_RESULTS[review.result] || review.result)}</span>`;
}

function queueChips(c, { max = 0 } = {}) {
  const cats = c.categories || [];
  const shown = max > 0 ? cats.slice(0, max) : cats;
  const extra = cats.length - shown.length;
  const chips = shown.map((k) => {
    const alert = c.audit[k]?.alert;
    return `<span class="chip ${alert ? 'alert' : ''}" title="${esc(alert || CATEGORIES.find((x) => x.key === k)?.name || k)}">${alert ? '⚠ ' : ''}${esc(SHORT[k])}</span>`;
  });
  if (extra > 0) {
    const rest = cats.slice(max).map((k) => CATEGORIES.find((x) => x.key === k)?.name || k).join(', ');
    chips.push(`<span class="chip" title="${esc(rest)}">+${extra}</span>`);
  }
  return chips.length ? `<div class="chips">${chips.join('')}</div>` : '';
}

function csatResponseChip(response, tip) {
  if (!response || response === '—') return '<span class="muted">—</span>';
  const cls = response === 'Yes' ? 'good' : response === 'No' ? 'alert' : '';
  const title = tip ? ` title="${esc(tip)}"` : '';
  return `<span class="chip ${cls}"${title}>${esc(response)}</span>`;
}

function typedCsatTip(c, which) {
  if (which === 'bot' && c.botCsatAskedBy === 'bot') return botCsatReviewTip(c);
  if (which === 'bot' && c.botCsatSource === 'typed' && c.botCsatTypedText) return String(c.botCsatTypedText);
  if (which === 'human' && c.agentCsatSource === 'typed' && c.agentCsatTypedText) return String(c.agentCsatTypedText);
  return '';
}

function reportHandoffChip(label) {
  let cls = '';
  if (label === 'Agent joined' || label === 'BOT resolved') cls = 'good';
  else if (String(label).startsWith('Handshake needed')) cls = 'warn';
  else if (String(label).startsWith('Edge case')) cls = 'alert';
  return `<span class="chip ${cls}">${esc(label)}</span>`;
}

function transcriptPreview(text) {
  const first = String(text || '').split('\n').map((line) => line.trim()).find(Boolean) || '—';
  return first.length > 90 ? `${first.slice(0, 89)}…` : first;
}

function chatLengthLabel(c) {
  if (c.durationSeconds === null || c.durationSeconds === undefined || c.durationSeconds === '') return '—';
  const shown = fmtDuration(c.durationSeconds);
  return shown === '–' ? '—' : shown;
}

function renderReportListBody(rows) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const slice = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  const body = app.querySelector('#list-body');
  body.innerHTML = `
    <div class="pager" style="justify-content:space-between">
      <span class="muted">${rows.length} chat${rows.length === 1 ? '' : 's'}</span>
      <div class="row-actions" style="margin-top:0">
        <button class="btn" id="export-report-rows" ${rows.length ? '' : 'disabled'}>Export these rows (CSV)</button>
      </div>
    </div>
    <div class="table-wrap compact-wrap"><table class="list compact report-review">
      <thead><tr>${REPORT_DRILL_HEADERS.map((h) => (
        h === 'Chat end reason'
          ? `<th class="end-reason">${esc(h)}${infoBtn(END_REASON_COLUMN_HELP, h)}</th>`
          : h === 'employer_messages'
            ? `<th>${esc(h)}${infoBtn(EMPLOYER_MESSAGES_HELP, h)}</th>`
            : h === 'bot_replies'
              ? `<th>${esc(h)}${infoBtn(BOT_REPLIES_HELP, h)}</th>`
              : h === 'agent_messages'
                ? `<th>${esc(h)}${infoBtn(AGENT_MESSAGES_HELP, h)}</th>`
                : h === 'handoff'
                  ? `<th>${esc(h)}${infoBtn(HANDOFF_CATEGORY_HELP, h)}</th>`
                  : h === 'Chat type'
                    ? `<th>${esc(h)}${infoBtn(CHAT_TYPE_HELP, h)}</th>`
                    : `<th>${esc(h)}</th>`
      )).join('')}</tr></thead>
      <tbody>${slice.map((c) => {
        const row = reportDrillRow(c);
        return `<tr>
          <td><a href="#/c/${encodeURIComponent(c.id)}" data-open>${esc(row.conversation_id)}</a></td>
          <td class="when-one num">${esc(row.date_ist)}</td>
          <td class="num">${esc(row.time_ist)}</td>
          <td class="num">${esc(row.conversation_seconds)}</td>
          <td class="employer">
            <span class="employer-name">${esc(row.employer_name)}</span>
            <div class="hover-card">
              <div><b>${esc(row.employer_name)}</b></div>
              <div>${esc(row.employer_number)}</div>
              <div>${esc(row.company_name)}</div>
              <div class="muted small">Apna employer ${esc(row.apna_employer_id)}</div>
              ${c.employerId ? `<div class="muted small">Employer id ${esc(c.employerId)}</div>` : ''}
            </div>
          </td>
          <td>${esc(row.employer_number)}</td>
          <td>${esc(row.apna_employer_id)}</td>
          <td>${esc(row.company_name)}</td>
          <td>${esc(row.entry_page)}</td>
          <td class="num">${esc(row.employer_messages)}</td>
          <td class="num">${esc(row.bot_replies)}</td>
          <td class="num">${esc(row.agent_messages)}</td>
          <td class="handoff-cell">${reportHandoffChip(row.handoff)}</td>
          <td class="report-transcript">
            <span class="report-transcript-preview">${esc(transcriptPreview(row.transcript))}</span>
            <button type="button" class="btn small" data-show-transcript>Show</button>
            <div class="report-transcript-full hidden">${esc(row.transcript)}</div>
          </td>
          <td>${esc(row.chat_type)}</td>
          <td>${esc(row.bot_csat_sent)}</td>
          <td>${csatResponseChip(row.bot_csat_response, typedCsatTip(c, 'bot'))}</td>
          <td>${esc(row.human_csat_triggered)}</td>
          <td>${csatResponseChip(row.human_csat_response, typedCsatTip(c, 'human'))}</td>
          <td>${esc(row.human_csat_not_sent_reason)}</td>
          <td class="end-reason">${esc(row.end_reason)}</td>
        </tr>`;
      }).join('') || `<tr><td colspan="${REPORT_DRILL_HEADERS.length}" class="muted" style="padding:24px">No chats in this report cell.</td></tr>`}</tbody>
    </table></div>
    ${pages > 1 ? `<div class="pager"><button class="btn" id="prev" ${state.page === 1 ? 'disabled' : ''}>Previous</button><span class="muted">Page ${state.page} of ${pages}</span><button class="btn" id="next" ${state.page === pages ? 'disabled' : ''}>Next</button></div>` : ''}`;
  body.querySelectorAll('[data-show-transcript]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const full = btn.parentElement.querySelector('.report-transcript-full');
    const hidden = full.classList.toggle('hidden');
    btn.textContent = hidden ? 'Show' : 'Hide';
  }));
  body.querySelectorAll('[data-open]').forEach((a) => a.addEventListener('click', () => {
    state.detailBack = { href: location.hash || '#/list', label: 'Back to Review' };
  }));
  body.querySelector('#export-report-rows')?.addEventListener('click', () => exportReportRows(rows));
  body.querySelector('#prev')?.addEventListener('click', () => { state.page--; renderListBody(); window.scrollTo(0, 0); });
  body.querySelector('#next')?.addEventListener('click', () => { state.page++; renderListBody(); window.scrollTo(0, 0); });
  renderViewCounts();
}

function exportReportRows(rows) {
  const table = [
    REPORT_DRILL_HEADERS,
    ...rows.map((c) => {
      const row = reportDrillRow(c);
      return REPORT_DRILL_KEYS.map((key) => row[key]);
    }),
  ];
  download(`apna-expert-report-rows-${istToday()}.csv`, csvText(table));
}

function renderListBody() {
  const rows = listRows();
  if (parseReportParam(listParams())) {
    const note = app.querySelector('#cat-note');
    if (note) note.innerHTML = '';
  }
  if (state.listLayout === 'report') {
    renderReportListBody(rows);
    return;
  }
  const f = state.filters;
  const cat = CATEGORIES.find((c) => c.key === f.cat);
  const note = app.querySelector('#cat-note');
  if (note && !parseReportParam(listParams())) {
    note.innerHTML = cat
      ? `<div class="section card pad"><b>${esc(cat.name)}</b><div class="muted small">Rule: ${esc(cat.rule)}</div><div class="muted small">What to check: ${esc(cat.objective)}</div></div>`
      : '';
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const slice = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  const body = app.querySelector('#list-body');
  const escalationExport = f.cat === 'support_escalation';
  body.innerHTML = `
    <div class="pager" style="justify-content:space-between">
      <span class="muted">${rows.length} chats</span>
      <div class="row-actions" style="margin-top:0">
        ${escalationExport
          ? `<button class="btn" id="export-esc" ${rows.length ? '' : 'disabled'}>Download escalations CSV</button>`
          : `<button class="btn primary" id="export-audit" ${rows.length ? '' : 'disabled'}>Export for audit</button>
             <button class="btn" id="export-full" ${rows.length ? '' : 'disabled'}>Full data export</button>
             <button class="btn" id="download-transcripts" ${rows.length ? '' : 'disabled'}>Download transcripts (.txt)</button>`}
      </div>
    </div>
    <div class="table-wrap compact-wrap"><table class="list compact review-list">
      <colgroup>
        <col class="col-when"><col class="col-employer"><col class="col-first"><col class="col-emsg"><col class="col-bmsg"><col class="col-amsg"><col class="col-topic">
        <col class="col-handoff"><col class="col-botcsat"><col class="col-agentcsat"><col class="col-outcome">
        <col class="col-queues"><col class="col-review">
      </colgroup>
      <thead><tr><th>When${infoBtn(CHAT_TYPE_HELP, 'Chat type')}</th><th>Employer</th><th>First message</th><th class="msgcol">Employer<br>msgs${infoBtn(EMPLOYER_MESSAGES_HELP, 'Employer messages')}</th><th class="msgcol">Bot<br>msgs${infoBtn(BOT_REPLIES_HELP, 'Bot messages')}</th><th class="msgcol">Agent<br>msgs${infoBtn(AGENT_MESSAGES_HELP, 'Agent messages')}</th><th>Topic</th><th>Handoff${infoBtn(HANDOFF_CATEGORY_HELP, 'Handoff')}</th><th>Bot CSAT</th><th>Human connect CSAT</th><th>Outcome</th><th>Queues</th><th>Review</th></tr></thead>
      <tbody>${slice.map((c) => {
        const first = c.messages.find((m) => m.speaker === 'User');
        const firstText = first ? String(first.text || '').replace(/\s+/g, ' ').trim() : '';
        const review = getReview(c.id);
        const score = c.botScorePct === null ? '' : `<span class="score-mute">${Math.round(c.botScorePct)}%</span>`;
        return `<tr class="row" data-id="${esc(c.id)}">
          <td class="when-one num">${esc(fmtDate(c.dateIST))} · ${esc(c.timeIST)}<div class="muted small chat-type">${esc(chatType(c))}</div></td>
          <td class="employer">
            <span class="employer-name">${esc(c.userName || '–')}</span>
            <span class="employer-phone muted small">${esc(c.phoneNumber || '')}</span>
            <div class="hover-card">
              <div><b>${esc(c.userName || '–')}</b></div>
              <div>${esc(c.phoneNumber || '–')}</div>
              ${c.companyName ? `<div>${esc(c.companyName)}</div>` : ''}
              <div class="muted small">Apna employer ${esc(c.apnaEmployerId || '–')}</div>
              <div class="muted small">Conversation ${esc(c.id)}</div>
            </div>
          </td>
          <td class="first-msg" title="${esc(firstText || '(no message)')}">${esc(firstText || '(no message)')}</td>
          <td class="msgs num">${esc(c.userMessages ?? 0)}</td>
          <td class="msgs num">${esc(c.botReplies ?? 0)}</td>
          <td class="msgs num">${esc(c.agentMessages ?? 0)}</td>
          <td>${esc(plainLabel(c.primaryIntent, INTENT_LABEL))}</td>
          <td>${handoffChip(c)}</td>
          <td>${csatListChip(c.botCsatState, c.botCsatSource, c.botCsatTypedText, c.botCsatAskedBy === 'bot' ? botCsatReviewTip(c) : '')}</td>
          <td>${csatListChip(c.agentCsatState, c.agentCsatSource, c.agentCsatTypedText)}</td>
          <td>${esc(outcomeLabel(c))}${score}</td>
          <td>${queueChips(c, { max: 2 })}</td>
          <td>${reviewPill(review)}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="13" class="muted" style="padding:24px">No chats match these filters.</td></tr>'}</tbody>
    </table></div>
    ${pages > 1 ? `<div class="pager"><button class="btn" id="prev" ${state.page === 1 ? 'disabled' : ''}>Previous</button><span class="muted">Page ${state.page} of ${pages}</span><button class="btn" id="next" ${state.page === pages ? 'disabled' : ''}>Next</button></div>` : ''}`;
  body.querySelectorAll('tr.row').forEach((tr) => tr.addEventListener('click', () => {
    state.detailBack = { href: location.hash || '#/list', label: 'Back to Review' };
    location.hash = `#/c/${encodeURIComponent(tr.dataset.id)}`;
  }));
  body.querySelector('#export-esc')?.addEventListener('click', () => exportEscalations(rows));
  body.querySelector('#export-audit')?.addEventListener('click', () => exportFiltered(rows, 'audit'));
  body.querySelector('#export-full')?.addEventListener('click', () => exportFiltered(rows, 'full'));
  body.querySelector('#download-transcripts')?.addEventListener('click', () => downloadTranscripts(rows));
  body.querySelector('#prev')?.addEventListener('click', () => { state.page--; renderListBody(); window.scrollTo(0, 0); });
  body.querySelector('#next')?.addEventListener('click', () => { state.page++; renderListBody(); window.scrollTo(0, 0); });
  renderViewCounts();
}

function fmtMessageTimestamp(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const ist = new Date(date.getTime() + 5.5 * 3600000).toISOString();
  return `${ist.slice(0, 10)} ${ist.slice(11, 19)} IST`;
}

function handoffCallText(c, call) {
  const parts = ['Handoff requested'];
  const req = (c.handoffRequests || []).find((r) => r.messageIndex === call.messageIndex);
  if (req && req.happened) parts.push('Agent joined');
  else if (req && req.notHappenedReason) parts.push(NOT_HAPPENED_LABEL[req.notHappenedReason] || req.notHappenedReason);
  else parts.push('No result recorded');
  if (call.output) parts.push(`"${String(call.output).replace(/\s+/g, ' ').trim()}"`);
  if (Number.isFinite(Number(call.latencyMs))) parts.push(`waited ${Math.round(Number(call.latencyMs) / 1000)} s`);
  return parts.join(' · ');
}

function spokenTranscriptLines(c, renderMessage, renderCall) {
  const lines = [];
  c.messages.forEach((m, i) => {
    lines.push(renderMessage(m));
    if (m.speaker !== 'User') return;
    (c.toolCalls || [])
      .filter((call) => call.tool === 'agent_handoff' && call.messageIndex === i)
      .forEach((call) => lines.push(renderCall(call)));
  });
  return lines;
}

function transcriptText(c) {
  const speaker = { Bot: 'Apna Expert', User: 'Employer', Agent: 'Support agent', Platform: 'Platform' };
  const header = [
    'APNA EXPERT TRANSCRIPT',
    `Conversation ID: ${c.id || '–'}`,
    `Name: ${c.userName || '–'}`,
    `User ID: ${transcriptUserId(c) || '–'}`,
    `Employer number: ${c.phoneNumber || '–'}`,
    `Time (IST): ${c.dateIST || '–'} ${c.timeIST || ''}`.trim(),
    `Chat type: ${chatType(c)}`,
    `Conversation time: ${fmtDuration(c.durationSeconds)}`,
    `Employer messages: ${c.userMessages ?? 0}`,
    `Bot messages: ${c.botReplies ?? 0}`,
    `Agent messages: ${c.agentMessages ?? 0}`,
    `Bot score: ${c.botScorePct === null ? '–' : `${Math.round(c.botScorePct)}%`}`,
    `Bot CSAT: ${csatDisplay(c.botCsatState, c.botCsatSource)}${c.botCsatAfterClosed ? ' (after support was closed)' : ''}`,
    `Human connect CSAT: ${csatDisplay(c.agentCsatState, c.agentCsatSource)}`,
    `Handoff: ${handoffCategory(c).label}`,
  ];
  const messages = spokenTranscriptLines(
    c,
    (m) => `${speaker[m.speaker] || m.speaker}: ${m.text}`,
    (call) => `System: ${handoffCallText(c, call)}`,
  );
  const humanMessages = (c.humanMessages || []).map((m) => {
    const timestamp = fmtMessageTimestamp(m.at);
    return `${timestamp ? `[${timestamp}] ` : ''}${m.name || speaker[m.speaker] || m.speaker}: ${m.text}`;
  });
  if (humanMessages.length) messages.push('', '--- HUMAN SUPPORT CONVERSATION ---', ...humanMessages);
  if (!messages.length) messages.push('(No spoken transcript available.)');
  return [...header, '', ...messages].join('\n');
}

function transcriptFilename(c) {
  const id = String(c.id || 'conversation').replace(/[^a-z0-9._-]+/gi, '-');
  return `apna-expert-transcript-${id}.txt`;
}

function downloadTranscripts(rows) {
  const separator = `\n\n${'='.repeat(80)}\n\n`;
  download(`apna-expert-transcripts-${istToday()}.txt`, rows.map(transcriptText).join(separator), 'text/plain');
}

const truncate = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function exportEscalations(conversations = null) {
  const entries = conversations
    ? conversations.map((c) => [c.id, state.escalations[c.id], c]).filter(([, e]) => e)
    : Object.entries(state.escalations).map(([id, e]) => [id, e, state.convs.find((c) => c.id === id)]);
  const rows = entries.map(([id, e, c]) => [
    id, c ? transcriptUserId(c) : '', c?.phoneNumber || '', e.note, e.by, e.at, e.source,
    c ? cleanTranscript(c) : '',
  ]);
  download(`apna-expert-escalations-${istToday()}.csv`, toCSV([
    ['conversation_id', 'user_id', 'employer_number', 'note', 'by', 'marked_at', 'source', 'transcript'],
    ...rows,
  ]));
}

function exportFiltered(rows, kind) {
  const table = kind === 'audit'
    ? auditRows(rows, { escalations: state.escalations, reviews: allReviews() })
    : fullRows(rows, { escalations: state.escalations });
  const cat = state.filters.cat ? `${state.filters.cat}-` : '';
  download(`apna-expert-audit-${cat}${istToday()}-${kind}.csv`, csvText(table));
}

function chatNav(id) {
  const back = (state.detailBack && state.detailBack.href) || '';
  const report = parseReportParam(new URLSearchParams(back.split('?')[1] || ''));
  const rows = report ? reportCellChats(reportUniverse(), reportFilterOpts(), report) : listFiltered();
  const i = rows.findIndex((x) => x.id === id);
  return {
    rows,
    i,
    prev: i > 0 ? rows[i - 1] : null,
    next: i >= 0 && i < rows.length - 1 ? rows[i + 1] : null,
  };
}

function saveChatReview(c, result) {
  const nameEl = app.querySelector('#reviewer-name');
  if (nameEl && nameEl.value.trim()) setReviewerName(nameEl.value.trim());
  const by = getReviewerName();
  const owner = app.querySelector('#review-owner')?.value || '';
  const note = app.querySelector('#review-note')?.value.trim() || '';
  const chosen = result || app.querySelector('.result-btns .on')?.dataset.result || getReview(c.id)?.result || '';
  if (!chosen) {
    toast('Pick Pass, Minor, Major or Critical');
    return false;
  }
  setReview(c.id, { result: chosen, owner, note, by, at: new Date().toISOString() });
  return true;
}

function whyFlaggedHTML(c) {
  const items = (c.categories || []).map((k) => ({
    k,
    cat: CATEGORIES.find((x) => x.key === k),
    r: c.audit[k] || { reasons: [], alert: '' },
  })).sort((a, b) => (b.r.alert ? 1 : 0) - (a.r.alert ? 1 : 0));
  if (!items.length) return '<div class="card pad why muted">This chat was not flagged.</div>';
  return `<div class="card why">
    <div class="pad" style="padding-bottom:8px"><h2>Why this chat was flagged</h2></div>
    ${items.map(({ cat, r }) => `<div class="cat"><b>${esc(cat?.name || '')}</b> ${r.alert ? `<span class="chip alert">⚠ ${esc(r.alert)}</span>` : ''}
      <ul>${(r.reasons || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}
  </div>`;
}

function reviewPanelHTML(c) {
  const review = getReview(c.id);
  const by = getReviewerName();
  const atLabel = review?.at ? String(review.at).replace('T', ' ').slice(0, 16) : '';
  return `<div class="card pad review-panel esc-form">
    <h3>Review</h3>
    ${by
      ? `<p class="muted small">Reviewing as ${esc(by)}</p>`
      : `<input id="reviewer-name" placeholder="Your name (asked once, saved here)" value="">`}
    <div class="result-btns">
      ${REVIEW_RESULT_KEYS.map((k) => `<button type="button" class="btn result-btn ${review?.result === k ? 'on' : ''}" data-result="${k}">${esc(REVIEW_RESULTS[k])}</button>`).join('')}
    </div>
    <div class="field" style="margin-top:8px"><label for="review-owner">Issue owner</label>
      <select id="review-owner">
        <option value="">Not set</option>
        ${Object.entries(REVIEW_OWNERS).map(([k, v]) => `<option value="${k}" ${review?.owner === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select></div>
    <textarea id="review-note" placeholder="Notes for this chat">${esc(review?.note || '')}</textarea>
    <div class="row-actions">
      <button class="btn primary" id="review-save">Save</button>
    </div>
    ${review ? `<p class="muted small">${esc(REVIEW_RESULTS[review.result] || review.result)}${review.by ? ` · ${esc(review.by)}` : ''}${atLabel ? ` · ${esc(atLabel)}` : ''}</p>` : ''}
  </div>`;
}

function renderDetail(id, { keepScroll } = {}) {
  const c = state.convs.find((x) => x.id === id);
  if (!c) {
    app.innerHTML = `<div class="card pad">This chat is not in the loaded data. <a href="#/list">Back to Review</a></div>`;
    return;
  }
  const back = state.detailBack || { href: '#/list', label: 'Back to Review' };
  const nav = chatNav(c.id);
  const esc0 = state.escalations[c.id];
  const year = c.dateIST ? c.dateIST.slice(0, 4) : '';
  const title = `Chat on ${fmtDate(c.dateIST)}${year ? ` ${year}` : ''}, ${c.timeIST || ''} IST`.replace(/ ,/, ',');
  app.innerHTML = `
    <div class="chat-nav">
      <a href="${esc(back.href)}">← ${esc(back.label)}</a>
      <span class="muted small">${nav.i >= 0 ? `${nav.i + 1} of ${nav.rows.length}` : ''}</span>
      <button class="btn small" id="chat-prev" ${nav.prev ? '' : 'disabled'}>‹ Previous</button>
      <button class="btn small" id="chat-next" ${nav.next ? '' : 'disabled'}>Next ›</button>
    </div>
    <div class="section-head">
      <h1>${esc(title)}</h1>
      <button class="btn small" id="copy-id">Copy conversation id</button>
    </div>
    <div class="verdict">
      ${verdictBar(c)}
    </div>
    <div class="detail-grid">
      <div class="chat-main">
        <div class="card pad facts">
          <div class="two-col">
            <div>
              <h3>Employer</h3>
              <div class="meta">
                <span>Name <b>${esc(c.userName || '–')}</b></span>
                <span>Number <b class="num">${esc(c.phoneNumber || '–')}</b></span>
                <span>Apna employer <b>${esc(c.apnaEmployerId || '–')}</b></span>
                <span>Company <b>${esc(c.companyName || '–')}</b></span>
              </div>
            </div>
            <div>
              <h3>Chat</h3>
              <div class="meta">
                ${c.entryPage ? `<span>Opened from <b>${esc(plainLabel(c.entryPage))}</b></span>` : ''}
                <span>Chat type: <b>${esc(chatType(c))}</b>${infoBtn(CHAT_TYPE_HELP, 'Chat type')}</span>
                <span>Ended: <b>${esc(END_REASON_LABEL[c.endReason] || '–')}</b>${infoBtn(END_REASON_HELP[c.endReason] || END_REASON_COLUMN_HELP, 'Chat end reason')}</span>
                <span>Employer messages <b class="num">${esc(c.userMessages ?? 0)}</b>${infoBtn(EMPLOYER_MESSAGES_HELP, 'Employer messages')}</span>
                <span>Bot messages <b class="num">${esc(c.botReplies ?? 0)}</b>${infoBtn(BOT_REPLIES_HELP, 'Bot messages')}</span>
                <span>Agent messages <b class="num">${esc(c.agentMessages ?? 0)}</b>${infoBtn(AGENT_MESSAGES_HELP, 'Agent messages')}</span>
                <span>Topic <b>${esc(plainLabel(c.primaryIntent, INTENT_LABEL))}</b></span>
                ${c.languages.length ? `<span>Language <b>${esc(c.languages.map((l) => plainLabel(l, LANGUAGE_LABEL)).join(', '))}</b></span>` : ''}
                <span>Chat length <b>${esc(fmtDuration(c.durationSeconds))}</b></span>
                <span>Bot score <b>${c.botScorePct === null ? '–' : Math.round(c.botScorePct) + '%'}</b></span>
                <span>Helpfulness <b>${c.helpfulness10 === null ? '–' : c.helpfulness10 + '/10'}</b></span>
                <span class="muted">${c.hasEval ? `Prompt ${esc(c.promptVersion || c.evalVersion || '')}` : 'Not evaluated'}</span>
              </div>
            </div>
          </div>
          <details class="details-disc"><summary class="muted">Details</summary>
            <div class="meta">
              <span>Conversation <b class="num">${esc(c.id)}</b></span>
              ${c.sessionId ? `<span>Session <b class="num">${esc(c.sessionId)}</b></span>` : ''}
              ${c.handoffPhase ? `<span>Support status <b>${esc(plainLabel(c.handoffPhase, HANDOFF_PHASE_LABEL))}</b></span>` : ''}
            </div>
          </details>
        </div>
        ${whyFlaggedHTML(c)}
        ${handoffRequestsHTML(c)}
        <div class="card">
          <div class="pad transcript-head">
            <h2>Transcript</h2>
            <label class="check"><input type="checkbox" id="hide-eval-notes" ${state.hideEvalNotes ? 'checked' : ''}> Hide evaluator notes</label>
            <button class="btn small" id="download-transcript">Download transcript (.txt)</button>
          </div>
          <div class="transcript">${transcriptHTML(c, { hideNotes: state.hideEvalNotes })}</div>
        </div>
      </div>
      <div class="side">
        ${reviewPanelHTML(c)}
        ${c.summary || c.whatWentWrong || c.fixSuggestion ? `<div class="card pad">
          ${c.summary ? `<h3>Summary</h3><p>${esc(c.summary)}</p>` : ''}
          ${c.whatWentWrong ? `<h3 style="margin-top:10px">What went wrong</h3><p>${esc(c.whatWentWrong)}</p>` : ''}
          ${c.fixSuggestion ? `<h3 style="margin-top:10px">Fix suggestion</h3><p>${esc(c.fixSuggestion)}</p>` : ''}
          ${c.failureTags.length ? `<div class="chips" style="margin-top:8px">${c.failureTags.map((t) => `<span class="chip">${esc(plainLabel(t, FAILURE_TAG_LABEL))}</span>`).join('')}</div>` : ''}
        </div>` : ''}
        ${checksHTML(c)}
        ${agentSessionsHTML(c)}
        ${c.systemIssues.length ? `<div class="card pad"><h3>System issues</h3><ul style="margin:4px 0;padding-left:18px;color:var(--ink-2)">${c.systemIssues.map((s) => {
          const line = s.text || [s.lookup ? lookupLabel(s.lookup) : '', s.error, s.times ? `×${s.times}` : ''].filter(Boolean).join(' · ');
          return `<li>${esc(line)}</li>`;
        }).join('')}</ul></div>` : ''}
        <div class="card pad esc-form">
          <h3>Support escalation</h3>
          <p class="muted small">Mark this chat for the Support Team Escalations queue. Saved in this browser; it goes into CSV exports.</p>
          <textarea id="esc-note" placeholder="What went wrong for the employer or the agent?">${esc(esc0?.note || '')}</textarea>
          <input id="esc-by" placeholder="Your name" value="${esc(esc0?.by || '')}">
          <div class="row-actions">
            <button class="btn primary" id="esc-save">${esc0 ? 'Update escalation' : 'Mark as escalated'}</button>
            ${esc0 ? '<button class="btn danger" id="esc-remove">Remove</button>' : ''}
          </div>
        </div>
        <details class="card pad"><summary class="muted">Raw record</summary><pre style="white-space:pre-wrap;font-size:11px;max-height:400px;overflow:auto">${esc(JSON.stringify(c.raw, null, 2))}</pre></details>
      </div>
    </div>`;
  app.querySelector('#copy-id').addEventListener('click', () => {
    navigator.clipboard?.writeText(c.id).then(() => toast('Conversation id copied'), () => toast(c.id));
  });
  app.querySelector('#chat-prev')?.addEventListener('click', () => {
    if (nav.prev) location.hash = `#/c/${encodeURIComponent(nav.prev.id)}`;
  });
  app.querySelector('#chat-next')?.addEventListener('click', () => {
    if (nav.next) location.hash = `#/c/${encodeURIComponent(nav.next.id)}`;
  });
  app.querySelector('#hide-eval-notes')?.addEventListener('change', (e) => {
    state.hideEvalNotes = e.target.checked;
    renderDetail(id, { keepScroll: true });
  });
  app.querySelector('#download-transcript')?.addEventListener('click', () => {
    download(transcriptFilename(c), transcriptText(c), 'text/plain');
  });
  app.querySelectorAll('.result-btn').forEach((b) => b.addEventListener('click', () => {
    app.querySelectorAll('.result-btn').forEach((x) => x.classList.toggle('on', x === b));
  }));
  app.querySelector('#review-save')?.addEventListener('click', () => {
    if (!saveChatReview(c)) return;
    toast('Review saved');
    renderDetail(id, { keepScroll: true });
  });
  app.querySelector('#esc-save').addEventListener('click', () => {
    state.escalations[c.id] = {
      source: 'app',
      note: app.querySelector('#esc-note').value.trim(),
      by: app.querySelector('#esc-by').value.trim(),
      at: new Date().toISOString(),
    };
    saveEscalations();
    runAudit(state.convs, state.escalations);
    toast('Saved as a support escalation');
    renderDetail(id, { keepScroll: true });
  });
  app.querySelector('#esc-remove')?.addEventListener('click', () => {
    delete state.escalations[c.id];
    saveEscalations();
    runAudit(state.convs, state.escalations);
    toast('Escalation removed');
    renderDetail(id, { keepScroll: true });
  });
  if (!keepScroll) window.scrollTo(0, 0);
}

function evaluatorToolLine(x) {
  const result = x.result ? plainLabel(x.result, TOOL_RESULT_LABEL) : '';
  if (x.tool === 'agent_handoff' || /handoff/i.test(String(x.tool || ''))) {
    return result ? `Handoff requested (evaluator saw: ${result})` : 'Handoff requested';
  }
  if (x.intent || /query|lookup/i.test(String(x.tool || ''))) {
    const name = lookupLabel(x.intent || x.tool);
    return result ? `${name} (${result})` : name;
  }
  const bits = [plainLabel(x.tool, TOOL_NAME_LABEL)];
  if (result) bits.push(result);
  return bits.join(' · ');
}

function turnWarn(t, c, userIndex) {
  if (!t) return '';
  const evalSuccess = (t.tools || []).some((x) => (x.tool === 'agent_handoff' || /handoff/i.test(String(x.tool || '')))
    && String(x.result || '').toLowerCase() === 'success');
  const req = c && (c.handoffRequests || []).find((r) => r.messageIndex === userIndex);
  if (!(evalSuccess && req && !req.happened)) return '';
  return `<div class="turn-warn">Evaluator thought the handoff worked; platform: ${esc(NOT_HAPPENED_LABEL[req.notHappenedReason] || req.notHappenedReason || 'No result recorded')}</div>`;
}

function turnNote(t, c, userIndex) {
  if (!t) return '';
  const tools = (t.tools || []).filter((x) => x.tool).map(evaluatorToolLine);
  const cls = t.score === null ? '' : t.score <= THRESHOLDS.lowScore ? 'bad' : t.score >= 4 ? 'ok' : '';
  return `<div class="turn-note ${cls}"><b>Turn ${esc(t.no)}${t.score !== null ? ` · ${t.score}/5` : ''}</b>${t.replyType ? ` · ${esc(plainLabel(t.replyType, REPLY_TYPE_LABEL))}` : ''}${tools.length ? ` · ${esc(tools.join(', '))}` : ''}${t.tags.length ? ` · ${esc(t.tags.map((tag) => plainLabel(tag, FAILURE_TAG_LABEL)).join(', '))}` : ''}${t.whatWentWrong ? `<br>${esc(t.whatWentWrong)}` : ''}${turnWarn(t, c, userIndex)}</div>`;
}

function transcriptHTML(c, { hideNotes } = {}) {
  if (!c.messages.length && !c.humanMessages?.length) return '<p class="muted">No transcript.</p>';
  let html = '';
  let pending = null;
  const used = new Set();
  const flush = () => {
    if (!pending) return;
    if (!hideNotes) html += turnNote(pending.turn, c, pending.userIndex);
    else html += turnWarn(pending.turn, c, pending.userIndex);
    pending = null;
  };
  c.messages.forEach((m, i) => {
    if (m.speaker === 'User') {
      flush();
      const t = turnForUserMessage(c, i);
      pending = t && !used.has(t) ? { turn: t, userIndex: i } : null;
      if (pending) used.add(t);
    }
    const plat = displayPlatformLine(m, c);
    if (plat === '') return;
    const who = plat != null ? 'Platform'
      : m.speaker === 'Bot' ? 'Apna Expert' : m.speaker === 'User' ? 'Employer' : m.speaker === 'Platform' ? 'Platform' : 'Support agent';
    html += `<div class="msg ${esc(plat != null ? 'Platform' : m.speaker)}"><div class="who">${who}</div>${esc(plat != null ? plat : m.text)}</div>`;
    if (m.speaker === 'User') {
      (c.toolCalls || [])
        .filter((call) => call.tool === 'agent_handoff' && call.messageIndex === i)
        .forEach((call) => { html += `<div class="turn-note muted">${esc(handoffCallText(c, call))}</div>`; });
    }
  });
  flush();
  if (c.humanMessages?.length) {
    html += `<div class="transcript-divider"><b>Human support conversation</b>${c.handoffAgentName ? ` · ${esc(c.handoffAgentName)}` : ''}${c.handoffPhase ? ` · ${esc(plainLabel(c.handoffPhase, HANDOFF_PHASE_LABEL))}` : ''}</div>`;
    c.humanMessages.forEach((m) => {
      const who = m.speaker === 'Agent' ? (m.name || 'Support agent') : 'Employer';
      const timestamp = fmtMessageTimestamp(m.at);
      html += `<div class="msg ${esc(m.speaker)}"><div class="who">${esc(who)}${timestamp ? ` · ${esc(timestamp)}` : ''}</div>${esc(m.text)}</div>`;
    });
  }
  html += `<div class="transcript-divider"><b>Chat ended: ${esc(chatEndedPhrase(c))}</b></div>`;
  return html;
}

function checksHTML(c) {
  const entries = Object.entries(c.checks || {});
  if (!entries.length) return '';
  const chip = (r) => r === 'pass' ? '<span class="chip good">✓ pass</span>' : r === 'fail' ? '<span class="chip alert">✗ fail</span>' : '<span class="chip">n/a</span>';
  return `<div class="card pad"><h3>Evaluator checks</h3><table class="checks">${entries.map(([k, v]) => `
    <tr><td>${chip(v && v.result)}</td><td>${esc(plainLabel(k, EVALUATOR_CHECK_LABEL))}${v && v.evidence ? `<br><span class="muted small">${esc(v.evidence)}</span>` : ''}</td></tr>`).join('')}</table></div>`;
}

function helpSections() {
  const groups = [
    ['Volume', (m) => m.section === 'Volume'],
    ['Bot Resolved', (m) => m.section === 'Bot Resolved'],
    ['Handshake', (m) => m.section === 'Handshake' || m.section === 'Handshake failed working hrs Count'],
    ['Bot CSAT', (m) => m.section === 'Bot CSAT' || m.section === 'Bot CSAT after inactivity' || m.section === 'Bot CSAT after acknowledgement' || m.section === 'Asked by the bot' || m.section === 'Bot CSAT after another trigger'],
    ['Human connect CSAT', (m) => m.section === 'Human connect CSAT' || m.section === 'Human CSAT not sent'],
    ['Chat end reason', (m) => m.section === 'Chat end reason'],
    ['Overview', (m) => m.section === 'Overview'],
    ['Agents', (m) => m.section === 'Agents'],
    ['Audit', (m) => m.section === 'Audit'],
  ];
  const used = new Set();
  return groups.map(([title, pred]) => {
    const rows = Object.values(METRICS).filter((m) => pred(m) && !used.has(m.key));
    rows.forEach((m) => used.add(m.key));
    return { title, rows };
  }).filter((g) => g.rows.length);
}

function renderRules() {
  app.innerHTML = `
    <div class="card pad rules">
      <h2>Daily audit routine</h2>
      <ol class="routine">
        <li>Open <b>Review</b> → <b>⚠ Needs a check</b>.</li>
        <li>Open the first chat.</li>
        <li>J / K to move, 1–4 to grade (Pass / Minor / Major / Critical). Add an issue owner and note.</li>
        <li><b>Export for audit</b> for the auditor sheet, or <b>Export reviews</b> (⋯ menu) to share work by file.</li>
      </ol>
      <h2 style="margin-top:24px">Glossary</h2>
      <p class="muted">Sheet names. Each entry is the name, what it counts, the unit, where it appears, and the identity it has to satisfy.</p>
      ${helpSections().map(({ title, rows }) => `<h3>${esc(title)}</h3><dl>${rows.map((m) => `<dt>${esc(m.group && m.group !== m.label ? `${m.group} · ${m.label}` : m.label)}</dt><dd>${esc(m.help)}${m.unit ? ` Unit: ${esc(m.unit)}.` : ''}${m.where ? ` Shown on ${esc(m.where)}.` : ''}${m.identity ? ` ${esc(m.identity)}` : ''}</dd>`).join('')}</dl>${title === 'Chat end reason' ? `<p>${esc(END_REASON_NOTE)}</p>` : ''}`).join('')}
      <p>These identities hold for each day and for Total, and Total is the sum of the days. A cell's count is the number of chats that open from it. Total Chats = Chats where employer responded + Opened, no response. Chats where employer responded = Total Bot Resolved + No. of Handshake done working hrs = OOO chat count + Working hours chat count. Total Bot Resolved = Total Bot Resolved OOO + Total Bot Resolved Working hrs. Total Handshake / Handshake needed Count = Handshake / Handshake needed Count OOO + No. of Handshake done working hrs. Handshake needed or requested = Handshake / Handshake needed Count OOO + Handshake failed working hrs Count + No. of Handshake done working hrs. Total CSAT triggered for bot conversation = CSAT Yes + CSAT No + CSAT NA. Total CSAT triggered = after inactivity + after acknowledgement + asked by the bot + after another trigger. CSAT No passed to human Count is part of CSAT No. Human connect CSAT triggered = CSAT Yes + CSAT No + CSAT NA. On chats where an agent joined, Human connect CSAT triggered + the not-sent reasons = No. of Handshake done working hrs. Employer closed (with agent) + Agent resolved + Agent never closed + Idle timeout + No end signal = Chats where employer responded.</p>
      <p class="muted">OOO is the clock, 9:00–19:00 IST, by chat start. Handshake / Handshake needed Count OOO means the platform said support was closed. Total Bot Resolved means no human agent joined. Bot CSAT counts either question: the platform's "Was your query resolved?" or the bot's "Did this resolve your query?". A platform button wins over a typed reply. It counts every chat where a question was asked, not only Total Bot Resolved. CSAT Yes includes a platform button, a typed yes, and a typed affirmation. CSAT NA is no answer or another reply. Human connect CSAT is dated by the chat date. Opened, no response is inside Total Chats and in no other count.</p>
      <p>Human connect CSAT is sent only when the agent resolves the chat. When it was not sent, the reason is one of: Customer ended (the employer closed the last joined session), Agent didn't resolve (the chat was completed with no resolve, close, timeout, failure, or return to the bot), No agent, Still open, or Timed out. The cell is — when the question was sent.</p>
      <h3>Report drill-down</h3>
      <p class="muted">Review → Report, and the rows behind a report number. Export these rows uses these headers, with the full transcript: ${REPORT_DRILL_HEADERS.map(esc).join(', ')}.</p>
      <dl>
        <dt>Chat type</dt><dd>${esc(CHAT_TYPE_HELP)} The same value is shown in the Review list (under the time, with a Chat type filter), on the chat page, in Export for audit and Full data export (chat_type) and in the transcript download.</dd>
        <dt>employer_messages</dt><dd>${esc(EMPLOYER_MESSAGES_HELP)} Shown as "Employer msgs" in the Review list and on the chat page.</dd>
        <dt>bot_replies</dt><dd>${esc(BOT_REPLIES_HELP)} Shown as "Bot msgs" in the Review list and on the chat page.</dd>
        <dt>agent_messages</dt><dd>${esc(AGENT_MESSAGES_HELP)} Shown as "Agent msgs" in the Review list and on the chat page.</dd>
        <dt>handoff</dt><dd>Agent joined; Handshake needed - OOO; Edge case (Handshake failure: the reason); Edge case (API failure) when a lookup failed (a system issue other than the handoff itself, or an evaluator lookup or session error — an AI model fallback alone is not a failure); Edge case (Unresolved by bot); otherwise BOT resolved. The same value is used in the Review list (Handoff column and filter), on the chat page, in Export for audit (handoff column) and in the transcript download (Handoff line).</dd>
        <dt>BOT CSAT Sent / Human CSAT Triggered</dt><dd>Sent or Not Sent.</dd>
        <dt>BOT CSAT response / Human CSAT Response</dt><dd>Yes, No, or NA when sent; — when not sent. A typed answer shows the typed text on hover.</dd>
        <dt>Human CSAT not sent reason</dt><dd>Customer ended, Agent didn't resolve, No agent, Still open, or Timed out; — when the question was sent.</dd>
        <dt>Chat end reason</dt><dd>${END_REASONS.map((r) => `<b>${esc(r.label)}.</b> ${esc(r.help)}`).join(' ')} ${esc(END_REASON_NOTE)}</dd>
        <dt>Transcript</dt><dd>The first line, then Show for the full readable transcript. The CSV has the full transcript.</dd>
      </dl>
      <h2 style="margin-top:24px">Labels</h2>
      <dl>
        <dt>Needed</dt><dd>${Object.values(DISPOSITION_NEEDED).map(esc).join('; ')}.</dd>
        <dt>Requested</dt><dd>${Object.values(DISPOSITION_REQUESTED).map(esc).join('; ')}.</dd>
        <dt>Why it didn't happen</dt><dd>${Object.values(NOT_HAPPENED_LABEL).map(esc).join('; ')}.</dd>
        <dt>Out-of-hours handling</dt><dd>${Object.values(OOO_HANDLING_LABEL).map(esc).join('; ')}.</dd>
        <dt>CSAT</dt><dd>${CSAT_FILTERS.map((o) => esc(o.label)).join(' · ')}.</dd>
        <dt>Review result</dt><dd>${Object.values(REVIEW_RESULTS).map(esc).join(' · ')}.</dd>
        <dt>Issue owner</dt><dd>${Object.values(REVIEW_OWNERS).map(esc).join(' · ')}.</dd>
      </dl>
      <h2 style="margin-top:24px">Audit queues</h2>
      <p class="muted">A chat can sit in more than one queue. Thresholds and keyword lists live in <code>js/config.js</code>.</p>
      <dl>${CATEGORIES.map((c) => `<dt>${esc(c.name)}</dt><dd><b>Rule:</b> ${esc(c.rule)}<br><b>What to check:</b> ${esc(c.objective)}</dd>`).join('')}</dl>
      <h2 style="margin-top:24px">Human connect CSAT</h2>
      <dl>
        <dt>Agent session</dt><dd>One per handoff request in the BlueMachines human-support transcript. A chat with two requests has two agent sessions.</dd>
        <dt>Credited agent</dt><dd>The agent holding the chat at the end (BlueMachines handoffAgentName for the last request, otherwise the last agent who wrote). CSAT, outcome and timings count for this agent. Involved counts every agent who wrote at least once; Passed on counts chats an agent wrote in and someone else ended.</dd>
        <dt>Human connect CSAT triggered</dt><dd>BlueMachines sent the feedback question, which happens when the agent resolves the chat.</dd>
        <dt>CSAT answer</dt><dd>The first employer line after the feedback question that is exactly "Yes" or "No" (the button click), before the next agent join. If there is no button, a typed reply is classified: yes (including "ok", "okay", "thanks", "done", "solved", "ho gaya"), no (including "not done", "still not", "nahi hua"), or asked something else. A button always wins over a typed reply for the same question. Shown as Yes, Yes (typed), No, No (typed), Asked, no answer, Asked, employer asked something else, or Not asked. Later Yes/No clicks are ignored. A Yes share needs at least 20 answers in the current view.</dd>
        <dt>Asked for a Yes</dt><dd>An agent message asking the employer to click Yes in the feedback question. Yes share and counts are split by this.</dd>
        <dt>Quiet before the question</dt><dd>Median time from the employer's last message in that agent chat to the feedback question, shown for answered and unanswered questions.</dd>
        <dt>Not resolved after handback</dt><dd>The employer's first message to the bot after the agent handed the chat back was a plain no or "not resolved".</dd>
        <dt>Came back</dt><dd>After the agent chat the employer asked for support again in the same chat or wrote to the bot.</dd>
        <dt>Timings</dt><dd>First reply: handoff request to the agent's first message. Handle time: agent joined to resolved (resolved chats). Active time: the agent's first to last message. Longest wait: the longest gap between an employer message and the next agent message, including a wait still open when the chat ended.</dd>
      </dl>
      <h2 style="margin-top:24px">Export columns</h2>
      <p class="muted">Audit export: ${AUDIT_HEADERS.map(esc).join(', ')}.</p>
      <p class="muted">Full data export: ${FULL_HEADERS.map(esc).join(', ')}.</p>
      <p class="muted">The five auditor columns come from saved reviews, or stay empty when the chat has not been reviewed. Reports → Download report (CSV) is the daily report table (sheet names, Total last). Detailed metrics → Export CSV uses the same names as that section.</p>
      <h2 style="margin-top:24px">Data notes</h2>
      <ul>
        <li>Support hours vary — "support closed" comes from the platform reply, never the clock.</li>
        <li>Chat length is BlueMachines duration and includes waiting for an agent and idle time.</li>
        <li>Platform CSAT exists from prompt v124, 4 Dec 2026 (about 16:15 IST).</li>
        <li>Reviews are stored in this browser unless you export them.</li>
      </ul>
      <h2 style="margin-top:24px">Your escalations</h2>
      <p class="muted">${Object.keys(state.escalations).length} chats marked or imported in this browser.</p>
      <div class="row-actions">
        <button class="btn" id="esc-export" ${Object.keys(state.escalations).length ? '' : 'disabled'}>Download escalations CSV</button>
        <button class="btn" id="esc-import">Import escalations CSV</button>
        <button class="btn danger" id="esc-clear" ${Object.keys(state.escalations).length ? '' : 'disabled'}>Clear saved escalations</button>
      </div>
    </div>`;
  app.querySelector('#esc-export').addEventListener('click', () => {
    exportEscalations();
  });
  app.querySelector('#esc-import').addEventListener('click', () => document.getElementById('esc-input').click());
  app.querySelector('#esc-clear').addEventListener('click', () => {
    if (!confirm('Remove all saved and imported escalations from this browser?')) return;
    state.escalations = {};
    localStorage.removeItem(ESC_KEY);
    localStorage.removeItem(LEGACY_ESC_KEY);
    runAudit(state.convs, state.escalations);
    toast('All saved escalations cleared');
    renderRules();
  });
}

// ---------- agent CSAT ----------

function istClock(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? new Date(t + 5.5 * 3600 * 1000).toISOString().slice(11, 16) : '';
}

// "2026-11-03T08:59:19.331Z" -> "2026-11-03 14:29:19" (IST), for CSV exports
function istStamp(iso) {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? new Date(t + 5.5 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') : '';
}

function sessionsInRange() {
  const f = state.filters;
  return state.convs
    .filter((c) => !(f.hideTests && c.isTest))
    .filter((c) => !f.evalVersion || c.promptVersion === f.evalVersion)
    .flatMap((c) => c.agentSessions || [])
    .filter((s) => (!f.from || s.dateIST >= f.from) && (!f.to || s.dateIST <= f.to));
}

// Answer, outcome and text filters shared by the Human connect CSAT page and each agent's page
function filterSessions(list, f) {
  const q = (f.q || '').trim().toLowerCase();
  return list.filter((s) => {
    if (f.answer && !matchesCsatFilter(s.csatAnswer, s.csatAnswerSource, f.answer)) return false;
    if (f.outcome && s.outcome !== f.outcome) return false;
    if (q && ![s.conversationId, s.employerName, s.employerId, s.phoneNumber, s.creditedAgent, ...s.agents, s.csatAnswerText]
      .filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => `${b.dateIST} ${b.timeIST}`.localeCompare(`${a.dateIST} ${a.timeIST}`));
}

const agentHref = (name) => `#/agents/a/${encodeURIComponent(name)}`;

const answerChip = (s) => {
  const cls = { yes: 'good', no: 'alert', other: 'warn' }[s.csatAnswer] || '';
  return `<span class="chip ${cls}">${esc(csatDisplay(s.csatAnswer, s.csatAnswerSource))}</span>`;
};

const answerOptions = (f) => `<div class="field"><label for="ag-answer">CSAT answer</label>
  <select id="ag-answer">${csatFilterOptions(f.answer)}</select></div>
  <div class="field"><label for="ag-outcome">Outcome</label>
  <select id="ag-outcome"><option value="">Any</option>${Object.entries(OUTCOME_LABEL).map(([k, v]) => `<option value="${k}" ${f.outcome === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
  <div class="field"><label for="ag-q">Search</label><input type="search" id="ag-q" placeholder="Employer, number, conversation id or agent" value="${esc(f.q)}"></div>`;

function agentTilesHTML(t) {
  const prev = previousPeriodSessions();
  const pt = prev ? csatCounts(prev) : null;
  const csat = csatValueAndBase(t.yes, t.no, t.csatAskedSessions);
  return `<div class="section tiles">
      ${metricTile('agentChats', t.sessions, `handoff requests in ${t.chats} chats`, countDelta(t.sessions, pt && pt.sessions))}
      ${metricTile('agentUnresolved', t.agentUnresolved || 0, `${fmtPct(t.agentJoined ? (100 * (t.agentUnresolved || 0)) / t.agentJoined : null)} of sessions where an agent joined`, countDelta(t.agentUnresolved || 0, pt && pt.agentUnresolved))}
      ${metricTile('agentCsatAsked', t.csatAskedSessions, `of ${t.sessions} agent sessions`, countDelta(t.csatAskedSessions, pt && pt.csatAskedSessions))}
      ${metricTile('overviewAgentCsat', t.answered ? csat.value : '–', t.answered ? csat.base : 'none in this range', pctDelta(t.yesPctOfAnswers, pt && pt.yesPctOfAnswers))}
      ${metricTile('quietBeforeQuestion', fmtDuration(t.medianQuietAnsweredSeconds), 'answered questions', null)}
      ${metricTile('medianFirstReply', fmtDuration(t.medianFirstReplySeconds), 'from the handoff request', null)}
      ${metricTile('medianHandleTime', fmtDuration(t.medianHandleSeconds), 'agent joined to resolved', null)}
      ${metricTile('askedForAYes', t.yesRequestSessions, `${fmtPct(t.sessions ? (100 * t.yesRequestSessions) / t.sessions : null)} of agent sessions`, countDelta(t.yesRequestSessions, pt && pt.yesRequestSessions))}
      ${metricTile('cameBack', t.cameBack, 'after the handback', countDelta(t.cameBack, pt && pt.cameBack))}
    </div>`;
}

const pctCell = (v) => `<td class="num">${esc(fmtPct(v))}</td>`;

function daysTableHTML(days, title) {
  return `<div class="section card">
      <div class="pager" style="justify-content:space-between"><b>${esc(title)}</b><span class="muted small">Day of the handoff request (IST)</span></div>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Date</th><th class="num">Agent sessions</th><th class="num">Resolved</th><th class="num">Human connect CSAT triggered</th><th class="num">Answered</th><th class="num">Yes</th><th class="num">No</th><th class="num">Answer rate</th><th>CSAT yes</th><th>Asked for a Yes</th><th>Did not ask</th><th class="num">Quiet (answered)</th><th class="num">Median first reply</th></tr></thead>
        <tbody>${days.map((d) => `<tr><td class="when">${esc(fmtDate(d.date))}</td><td class="num">${d.sessions}</td><td class="num">${d.resolved}</td><td class="num">${d.csatAskedSessions}</td><td class="num">${d.answered}</td><td class="num">${d.yes}</td><td class="num">${d.no}</td>${pctCell(d.responseRatePct)}${csatShareCell(d.yes, d.no)}${csatShareCell(d.yesAsk, d.noAsk)}${csatShareCell(d.yesNoAsk, d.noNoAsk)}<td class="num">${esc(fmtDuration(d.medianQuietAnsweredSeconds))}</td><td class="num">${esc(fmtDuration(d.medianFirstReplySeconds))}</td></tr>`).join('') || '<tr><td colspan="13" class="muted">No agent sessions.</td></tr>'}</tbody>
      </table></div>
    </div>`;
}

// The agent part of one chat, with times (IST), for the expandable row
function agentLogHTML(s) {
  if (!s.log || !s.log.length) return '<p class="muted">No messages in this agent session.</p>';
  return `<div class="agent-log">${s.log.map((e) => `<div class="log-${e.kind}"><span class="muted num">${esc(istClock(e.at))}</span> ${e.kind === 'event'
    ? `<span class="muted">${esc(e.text)}</span>`
    : `<b>${esc(e.who)}</b>: ${esc(e.text)}`}</div>`).join('')}</div>`;
}

// One table of agent chats; pageKey is the state field holding its page number
function sessionListHTML(rows, pageKey, heading, linkAgents) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  state[pageKey] = Math.min(Math.max(1, state[pageKey]), pages);
  const slice = rows.slice((state[pageKey] - 1) * PAGE_SIZE, state[pageKey] * PAGE_SIZE);
  const agentName = (n) => (linkAgents && n !== NO_AGENT ? `<a href="${agentHref(n)}" data-stop>${esc(n)}</a>` : esc(n));
  return `<div class="section card">
      <div class="pager" style="justify-content:space-between">
        <span class="muted">${heading}</span>
        <button class="btn" id="sl-export" ${rows.length ? '' : 'disabled'}>Export these chats to CSV</button>
      </div>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Requested (IST)</th><th>Employer</th><th>Agent</th><th>Outcome</th><th>Times (IST)</th><th class="num">First reply</th><th class="num">Handle time</th><th class="num">Longest wait</th><th>CSAT</th><th>Asked for a Yes</th><th>After the agent session</th><th>Review</th></tr></thead>
        <tbody>${slice.map((s, i) => `<tr class="row" data-id="${esc(s.conversationId)}">
          <td class="when num">${esc(fmtDate(s.dateIST))}<br><span class="muted">${esc(s.timeIST)}${s.inSupportHours ? '' : ' · outside hours'}</span><br><span class="muted small">${esc(s.conversationId)}${s.sessionsInChat > 1 ? ` · request ${s.no} of ${s.sessionsInChat}` : ''}</span><br><button class="btn small" data-msgs="${i}" style="margin-top:6px">Show messages</button></td>
          <td>${esc(s.employerName || '–')}<br><span class="muted small">${esc(s.employerId || '')}</span><br><span class="muted small num">${esc(s.phoneNumber || '')}</span></td>
          <td><b>${agentName(s.creditedAgent)}</b>${s.agents.filter((a) => a !== s.creditedAgent).length ? `<br><span class="muted small">also ${s.agents.filter((a) => a !== s.creditedAgent).map(agentName).join(', ')}</span>` : ''}${s.reassignments ? `<br><span class="muted small">${s.reassignments} reassignment${s.reassignments > 1 ? 's' : ''}</span>` : ''}</td>
          <td>${esc(OUTCOME_LABEL[s.outcome])}<br><span class="muted small">${s.agentMessages} agent · ${s.customerMessages} employer msgs</span></td>
          <td class="small num nowrap">Requested ${esc(istClock(s.requestedAt) || '–')}<br>Assigned ${esc(istClock(s.assignedAt) || '–')}<br>First reply ${esc(istClock(s.firstAgentReplyAt) || '–')}<br>Ended ${esc(istClock(s.endAt) || '–')}</td>
          <td class="num">${esc(fmtDuration(s.firstReplySeconds))}</td>
          <td class="num">${esc(fmtDuration(s.handleSeconds))}</td>
          <td class="num">${esc(fmtDuration(s.longestWaitSeconds))}${s.lastEmployerMessageUnanswered ? '<br><span class="chip warn">last message unanswered</span>' : ''}</td>
          <td>${answerChip(s)}${s.csatAsked ? `<br><span class="muted small">asked ${esc(istClock(s.feedbackAt[0]))}${s.csatAsked > 1 ? ` (${s.csatAsked} times)` : ''}</span>` : ''}${s.csatAnswerText !== null ? `<br><span class="muted small">"${esc(truncate(s.csatAnswerText, 40))}" at ${esc(istClock(s.csatAnswerAt))}</span>` : ''}${s.csatTypedText ? `<br><span class="muted small">typed "${esc(truncate(s.csatTypedText, 40))}"</span>` : ''}</td>
          <td>${s.yesRequests ? `<span class="chip warn" title="${esc(s.yesRequestText || '')}">Asked ×${s.yesRequests}</span>` : '<span class="muted">–</span>'}</td>
          <td class="small">${s.askedForSupportAgain ? 'Asked for support again<br>' : ''}${s.wroteToBotAfter ? `Wrote to the bot: "${esc(truncate(s.wroteToBotAfter, 50))}"` : ''}${s.frustration.length ? `<br><span class="chip alert">${esc(s.frustration.join(', '))}</span>` : ''}${!s.askedForSupportAgain && !s.wroteToBotAfter && !s.frustration.length ? '<span class="muted">–</span>' : ''}</td>
          <td>${reviewPill(getReview(s.conversationId))}</td>
        </tr>`).join('') || '<tr><td colspan="12" class="muted" style="padding:24px">No agent sessions match these filters.</td></tr>'}</tbody>
      </table></div>
      ${pages > 1 ? `<div class="pager"><button class="btn" id="sl-prev" ${state[pageKey] === 1 ? 'disabled' : ''}>Previous</button><span class="muted">Page ${state[pageKey]} of ${pages}</span><button class="btn" id="sl-next" ${state[pageKey] === pages ? 'disabled' : ''}>Next</button></div>` : ''}
    </div>`;
}

function bindSessionList(root, rows, pageKey, rerender, back, fileTag) {
  const slice = rows.slice((state[pageKey] - 1) * PAGE_SIZE, state[pageKey] * PAGE_SIZE);
  root.querySelectorAll('[data-stop]').forEach((a) => a.addEventListener('click', (e) => e.stopPropagation()));
  root.querySelectorAll('tr.row[data-id]').forEach((tr) => tr.addEventListener('click', () => {
    state.detailBack = back;
    location.hash = `#/c/${encodeURIComponent(tr.dataset.id)}`;
  }));
  root.querySelectorAll('[data-msgs]').forEach((btn) => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const tr = btn.closest('tr');
    const next = tr.nextElementSibling;
    if (next && next.classList.contains('msgs-row')) {
      next.remove();
      btn.textContent = 'Show messages';
      return;
    }
    const row = document.createElement('tr');
    row.className = 'msgs-row';
    row.innerHTML = `<td colspan="12">${agentLogHTML(slice[Number(btn.dataset.msgs)])}</td>`;
    tr.after(row);
    btn.textContent = 'Hide messages';
  }));
  root.querySelector('#sl-export')?.addEventListener('click', () => exportAgentChatsCSV(rows, fileTag));
  root.querySelector('#sl-prev')?.addEventListener('click', () => { state[pageKey]--; rerender(); window.scrollTo(0, 0); });
  root.querySelector('#sl-next')?.addEventListener('click', () => { state[pageKey]++; rerender(); window.scrollTo(0, 0); });
}

function renderAgents(params) {
  if (params.has('agent')) state.agentFilters.agent = params.get('agent');
  const f = state.agentFilters;
  const names = [...new Set(sessionsInRange().flatMap((s) => [s.creditedAgent, ...s.agents]))].sort();
  app.innerHTML = `
    <div class="section-head"><h2>Agents</h2><span class="muted small">Agent sessions (one per handoff request) from the BlueMachines human-support transcript. Click an agent to see their sessions.</span></div>
    <div class="filters card pad" id="ag-filters">
      <div class="field"><label for="ag-agent">Agent</label>
        <select id="ag-agent"><option value="">All agents</option>${names.map((n) => `<option ${f.agent === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      ${answerOptions(f)}
    </div>
    <div id="ag-body"></div>`;
  const root = app.querySelector('#ag-filters');
  const set = (key, value) => {
    f[key] = value;
    state.agentPage = 1;
    if (key === 'agent') history.replaceState(null, '', value ? `#/agents?agent=${encodeURIComponent(value)}` : '#/agents');
    renderAgentsBody();
  };
  root.querySelector('#ag-agent').addEventListener('change', (e) => set('agent', e.target.value));
  root.querySelector('#ag-answer').addEventListener('change', (e) => set('answer', e.target.value));
  root.querySelector('#ag-outcome').addEventListener('change', (e) => set('outcome', e.target.value));
  root.querySelector('#ag-q').addEventListener('input', (e) => set('q', e.target.value));
  renderAgentsBody();
}

function renderAgentsBody() {
  const body = app.querySelector('#ag-body');
  const all = sessionsInRange();
  if (!all.length) {
    body.innerHTML = '<div class="section card pad muted">No agent sessions in this range. This page reads the humanTranscript column of the BlueMachines transcripts CSV.</div>';
    return;
  }
  const f = state.agentFilters;
  const scope = f.agent ? all.filter((s) => s.creditedAgent === f.agent) : all;
  const t = csatCounts(scope);
  const agents = agentSummary(all);
  const sortKey = { chats: (r) => -r.sessions, yes: (r) => (r.yesPctOfAnswers ?? 101), answer: (r) => (r.responseRatePct ?? 101), reply: (r) => -(r.medianFirstReplySeconds ?? -1), back: (r) => -r.cameBack }[f.sort] || ((r) => -r.sessions);
  agents.sort((a, b) => (a.agent === NO_AGENT) - (b.agent === NO_AGENT) || sortKey(a) - sortKey(b) || a.agent.localeCompare(b.agent));
  const pool = (key, worse) => {
    const list = agents.filter((a) => a.agent !== NO_AGENT && a.sessions >= 5 && a[key] != null);
    if (!list.length) return new Set();
    const sorted = [...list].sort((a, b) => (worse ? b[key] - a[key] : a[key] - b[key]));
    return new Set(sorted.slice(0, Math.max(1, Math.ceil(list.length * 0.2))).map((a) => a.agent));
  };
  const slowAgents = pool('medianFirstReplySeconds', true);
  const slowHandleAgents = pool('medianHandleSeconds', true);
  const backAgents = pool('cameBack', true);
  const rows = filterSessions(f.agent ? all.filter((s) => s.creditedAgent === f.agent || s.agents.includes(f.agent)) : all, f);
  body.innerHTML = `
    ${agentTilesHTML(t)}
    <div class="section card">
      <div class="pager" style="justify-content:space-between">
        <b>Agents</b>
        <span style="display:flex;gap:8px;align-items:center">
          <label class="muted small" for="ag-sort">Sort</label>
          <select id="ag-sort">
            <option value="chats" ${f.sort === 'chats' ? 'selected' : ''}>Most agent sessions</option>
            <option value="yes" ${f.sort === 'yes' ? 'selected' : ''}>Lowest CSAT yes</option>
            <option value="answer" ${f.sort === 'answer' ? 'selected' : ''}>Lowest answer rate</option>
            <option value="reply" ${f.sort === 'reply' ? 'selected' : ''}>Slowest first reply</option>
            <option value="back" ${f.sort === 'back' ? 'selected' : ''}>Most came back</option>
          </select>
          <label class="check"><input type="checkbox" id="ag-more" ${state.agentMoreCols ? 'checked' : ''}> More columns</label>
          <button class="btn" id="ag-export-agents">Export agents CSV</button>
        </span>
      </div>
      <div class="table-wrap"><table class="list compact more-cols ${state.agentMoreCols ? 'show-extra' : ''}">
        <thead><tr>
          <th>Agent</th><th class="num">Agent sessions</th><th class="num">Resolved %</th>
          <th class="num">Median first reply</th><th class="num">Median handle time</th>
          <th class="num">Human connect CSAT triggered %</th><th class="num">Answered %</th><th>Human connect CSAT</th>
          <th class="num">Asked for a Yes %</th><th class="num">Came back</th><th class="num">Longest wait</th>
          <th class="num extra">Involved</th><th class="num extra">Passed on</th>
          <th class="num extra">Closed by employer</th><th class="num extra">Timed out</th><th class="num extra">Open</th>
          <th class="num extra">Human connect CSAT triggered</th><th class="num extra">Answered</th><th class="num extra">Yes</th><th class="num extra">No</th>
          <th class="extra">Asked for a Yes</th><th class="extra">Did not ask</th>
          <th class="num extra">Quiet (answered)</th><th class="num extra">Not resolved after handback</th>
          <th class="extra">Dates (IST)</th>
        </tr></thead>
        <tbody>${agents.map((r) => {
          const slowReply = slowAgents.has(r.agent);
          const slowHandle = slowHandleAgents.has(r.agent);
          const highBack = backAgents.has(r.agent);
          const mark = (on, text) => (on ? `<span class="hl">${text}<span class="mark">▲</span></span>` : text);
          const resolvedPct = r.sessions ? fmtPct((100 * r.resolved) / r.sessions) : '–';
          const askedPct = r.sessions ? fmtPct((100 * r.csatAskedSessions) / r.sessions) : '–';
          const answeredPct = fmtPct(r.responseRatePct);
          const yesAskPct = r.sessions ? fmtPct((100 * r.yesRequestSessions) / r.sessions) : '–';
          return `<tr class="row" data-agent="${esc(r.agent)}">
          <td class="nowrap"><a href="${agentHref(r.agent)}"><b>${esc(r.agent)}</b></a></td>
          <td class="num">${r.sessions}</td>
          <td class="num">${esc(resolvedPct)}</td>
          <td class="num">${mark(slowReply, esc(fmtDuration(r.medianFirstReplySeconds)))}</td>
          <td class="num">${mark(slowHandle, esc(fmtDuration(r.medianHandleSeconds)))}</td>
          <td class="num">${esc(askedPct)}</td>
          <td class="num">${esc(answeredPct)}</td>
          <td class="nowrap">${r.yes} Yes · ${r.no} No</td>
          <td class="num">${esc(yesAskPct)}</td>
          <td class="num">${mark(highBack, String(r.cameBack))}</td>
          <td class="num">${esc(fmtDuration(r.maxLongestWaitSeconds))}</td>
          <td class="num extra">${r.involved}</td><td class="num extra">${r.passedOn}</td>
          <td class="num extra">${r.closedByEmployer}</td><td class="num extra">${r.timedOut}</td><td class="num extra">${r.open}</td>
          <td class="num extra">${r.csatAskedSessions}</td><td class="num extra">${r.answered}</td><td class="num extra">${r.yes}</td><td class="num extra">${r.no}</td>
          <td class="extra">${r.yesAsk + r.noAsk < THRESHOLDS.minCsatAnswers ? '—' : `${Math.round((1000 * r.yesAsk) / (r.yesAsk + r.noAsk)) / 10}%`}</td>
          <td class="extra">${r.yesNoAsk + r.noNoAsk < THRESHOLDS.minCsatAnswers ? '—' : `${Math.round((1000 * r.yesNoAsk) / (r.yesNoAsk + r.noNoAsk)) / 10}%`}</td>
          <td class="num extra">${esc(fmtDuration(r.medianQuietAnsweredSeconds))}</td>
          <td class="num extra">${r.notResolvedAfterHandback}</td>
          <td class="when extra">${esc(r.firstDate ? `${fmtDate(r.firstDate)} to ${fmtDate(r.lastDate)}` : '–')}</td>
        </tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>
    ${daysTableHTML(csatDaily(scope), f.agent ? `By day · ${f.agent}` : 'By day')}
    ${sessionListHTML(rows, 'agentPage', `${rows.length} agent sessions${f.agent ? ` with ${esc(f.agent)} (credited or involved)` : ''}`, true)}`;
  body.querySelector('#ag-sort').addEventListener('change', (e) => { f.sort = e.target.value; renderAgentsBody(); });
  body.querySelector('#ag-more')?.addEventListener('change', (e) => {
    state.agentMoreCols = e.target.checked;
    renderAgentsBody();
  });
  body.querySelectorAll('tr.row[data-agent]').forEach((tr) => tr.addEventListener('click', () => { location.hash = agentHref(tr.dataset.agent); }));
  body.querySelector('#ag-export-agents').addEventListener('click', () => exportAgentsCSV(agents));
  bindSessionList(body, rows, 'agentPage', renderAgentsBody, { href: location.hash || '#/agents', label: 'Back to Agents' }, f.agent);
}

// One agent: their numbers (chats credited to them) and every chat they were part of
function renderAgentPage(name) {
  const f = state.agentPageFilters;
  if (f.name !== name) {
    Object.assign(f, { name, role: 'all', answer: '', outcome: '', q: '' });
    state.agentChatPage = 1;
  }
  app.innerHTML = `
    <p><a href="#/agents">← All agents</a></p>
    <div class="card pad"><h1>${esc(name)}</h1><div class="meta" id="ap-meta"></div></div>
    <div class="section filters card pad" id="ap-filters">
      <div class="field"><label for="ap-role">Chats</label>
        <select id="ap-role">
          <option value="all" ${f.role === 'all' ? 'selected' : ''}>All chats with this agent</option>
          <option value="credited" ${f.role === 'credited' ? 'selected' : ''}>Credited to this agent</option>
          <option value="passed" ${f.role === 'passed' ? 'selected' : ''}>Passed on to another agent</option>
        </select></div>
      ${answerOptions(f)}
    </div>
    <div id="ap-body"></div>`;
  const root = app.querySelector('#ap-filters');
  const set = (key, value) => { f[key] = value; state.agentChatPage = 1; renderAgentPageBody(name); };
  root.querySelector('#ap-role').addEventListener('change', (e) => set('role', e.target.value));
  root.querySelector('#ag-answer').addEventListener('change', (e) => set('answer', e.target.value));
  root.querySelector('#ag-outcome').addEventListener('change', (e) => set('outcome', e.target.value));
  root.querySelector('#ag-q').addEventListener('input', (e) => set('q', e.target.value));
  renderAgentPageBody(name);
  window.scrollTo(0, 0);
}

function renderAgentPageBody(name) {
  const f = state.agentPageFilters;
  const body = app.querySelector('#ap-body');
  const mine = sessionsInRange().filter((s) => s.creditedAgent === name || s.agents.includes(name));
  const credited = mine.filter((s) => s.creditedAgent === name);
  const r = agentSummary(mine).find((x) => x.agent === name);
  app.querySelector('#ap-meta').innerHTML = r ? `
    <span>Agent sessions <b>${r.sessions}</b></span>
    <span>Involved in <b>${r.involved}</b></span>
    <span>Passed on <b>${r.passedOn}</b></span>
    <span>Messages sent <b>${r.messages}</b></span>
    ${r.firstDate ? `<span>Dates <b>${esc(fmtDate(r.firstDate))} to ${esc(fmtDate(r.lastDate))}</b></span>` : ''}` : '<span class="muted">No chats in this range</span>';
  if (!mine.length) {
    body.innerHTML = '<div class="section card pad muted">No chats for this agent in this range.</div>';
    return;
  }
  const byRole = { all: mine, credited, passed: mine.filter((s) => s.creditedAgent !== name) }[f.role] || mine;
  const rows = filterSessions(byRole, f);
  body.innerHTML = `
    ${agentTilesHTML(csatCounts(credited))}
    ${daysTableHTML(csatDaily(credited), 'By day')}
    ${sessionListHTML(rows, 'agentChatPage', `${rows.length} chats`, true)}`;
  bindSessionList(body, rows, 'agentChatPage', () => renderAgentPageBody(name), { href: agentHref(name), label: `Back to ${name}` }, name);
}

const round1 = (v) => (v === null || v === undefined ? '' : Math.round(v * 10) / 10);

function exportAgentsCSV(agents) {
  const f = state.filters;
  const head = ['agent', 'agent_chats', 'chats', 'involved', 'passed_on', 'agent_messages', 'resolved', 'closed_by_employer', 'timed_out', 'open',
    'csat_asked_chats', 'csat_asked_times', 'resolved_not_asked', 'answered', 'yes', 'no', 'typed_something_else', 'typed_answers', 'asked_no_answer', 'answer_rate_pct', 'csat_yes', 'csat_yes_asked_for_yes', 'csat_yes_did_not_ask',
    'asked_for_yes_chats', 'quiet_answered_seconds', 'quiet_unanswered_seconds', 'not_resolved_after_handback', 'came_back', 'with_frustration_words', 'reassigned_chats', 'last_message_unanswered',
    'median_first_reply_seconds', 'avg_first_reply_seconds', 'median_handle_seconds', 'avg_handle_seconds', 'median_active_seconds', 'longest_wait_seconds', 'first_date_ist', 'last_date_ist'];
  const data = agents.map((r) => [r.agent, r.sessions, r.chats, r.involved, r.passedOn, r.messages, r.resolved, r.closedByEmployer, r.timedOut, r.open,
    r.csatAskedSessions, r.csatAskedTimes, r.resolvedNotAsked, r.answered, r.yes, r.no, r.typed, r.typedAnswers, r.noAnswer, round1(r.responseRatePct), r.yesShareLabel, r.yesShareAskedForYes, r.yesShareDidNotAsk,
    r.yesRequestSessions, r.medianQuietAnsweredSeconds, r.medianQuietUnansweredSeconds, r.notResolvedAfterHandback, r.cameBack, r.frustratedSessions, r.reassigned, r.unansweredAtEnd,
    r.medianFirstReplySeconds, r.avgFirstReplySeconds, r.medianHandleSeconds, r.avgHandleSeconds, r.medianActiveSeconds, r.maxLongestWaitSeconds, r.firstDate, r.lastDate]);
  const range = f.from || f.to ? `-${f.from || 'start'}-to-${f.to || 'now'}` : '';
  download(`apna-expert-agent-csat${range}-${istToday()}.csv`, toCSV([head, ...data]));
}

function exportAgentChatsCSV(rows, tag) {
  const head = ['conversation_id', 'request_no', 'requests_in_chat', 'date_ist', 'time_ist', 'in_support_hours', 'employer_name', 'apna_employer_id', 'employer_number',
    'credited_agent', 'agents_involved', 'messages_per_agent', 'reassignments', 'outcome', 'requested_at_ist', 'assigned_at_ist', 'agent_joined_at_ist', 'first_agent_reply_at_ist', 'last_agent_reply_at_ist', 'ended_at_ist',
    'first_reply_seconds', 'assign_seconds', 'handle_seconds', 'active_seconds', 'total_seconds', 'longest_wait_seconds', 'last_employer_message_unanswered', 'agent_messages', 'employer_messages',
    'csat_asked_times', 'csat_asked_at_ist', 'csat_answer', 'csat_answer_text', 'csat_answered_at_ist', 'csat_answer_seconds', 'csat_typed_text', 'quiet_before_question_seconds',
    'asked_for_yes', 'asked_for_yes_text', 'asked_for_support_again', 'wrote_to_bot_after', 'reply_to_handback', 'frustration_words', 'agent_transcript'];
  const data = rows.map((s) => [s.conversationId, s.no, s.sessionsInChat, s.dateIST, s.timeIST, s.inSupportHours ? 'yes' : 'no', s.employerName, s.employerId, s.phoneNumber,
    s.creditedAgent, s.agents.join('; '), Object.entries(s.agentMessageCounts).map(([n, k]) => `${n}: ${k}`).join('; '), s.reassignments, OUTCOME_LABEL[s.outcome],
    ...[s.requestedAt, s.assignedAt, s.humanActiveAt, s.firstAgentReplyAt, s.lastAgentReplyAt, s.endAt].map(istStamp),
    s.firstReplySeconds, s.assignSeconds, s.handleSeconds, s.activeSeconds, s.totalSeconds, s.longestWaitSeconds, s.lastEmployerMessageUnanswered ? 'yes' : 'no', s.agentMessages, s.customerMessages,
    s.csatAsked, s.feedbackAt.map(istStamp).join('; '), csatDisplay(s.csatAnswer, s.csatAnswerSource), s.csatAnswerText, istStamp(s.csatAnswerAt), s.csatAnswerSeconds, s.csatTypedText, s.quietBeforeQuestionSeconds,
    s.yesRequests, s.yesRequestText, s.askedForSupportAgain ? 'yes' : 'no', s.wroteToBotAfter, s.handbackReply ? ANSWER_LABEL[s.handbackReply] : '', s.frustration.join('; '), s.transcript]);
  const agent = tag ? `-${tag.replace(/[^a-z0-9]+/gi, '-')}` : '';
  download(`apna-expert-agent-chats${agent}-${istToday()}.csv`, toCSV([head, ...data]));
}

function dispositionSummaryHTML(c) {
  const d = c.disposition || {};
  const bits = [
    `Needed: ${DISPOSITION_NEEDED[d.needed] || d.needed || '–'}`,
    DISPOSITION_REQUESTED[d.requested] || d.requested || '–',
    d.happened ? 'Happened: Agent joined' : `Didn't happen: ${NOT_HAPPENED_LABEL[d.notHappenedReason] || d.notHappenedReason || '–'}`,
  ];
  if (d.oooHandling) bits.push(`Out-of-hours: ${OOO_HANDLING_LABEL[d.oooHandling] || d.oooHandling}`);
  const missed = (d.missedTurns || []).map((t) => {
    const turn = (c.turns || []).find((x) => Number(x.no) === Number(t.turn));
    const msg = truncate(turn && turn.userInput, 60);
    if (t.turn == null) return msg ? `"${msg}"` : 'a turn';
    return msg ? `turn ${t.turn} ("${msg}")` : `turn ${t.turn}`;
  });
  if (d.missedCount > 0) bits.push(`Missed handoffs: ${missed.join(', ') || d.missedCount}`);
  return bits.join(' · ');
}

function handoffRequestsHTML(c) {
  const list = c.handoffRequests || [];
  const d = c.disposition || {};
  const show = list.length || d.needed !== 'not_needed' || d.requested !== 'not_needed' || d.happened || d.oooHandling || d.missedCount;
  if (!show) return '';
  return `<div class="card pad"><h3>Handoff</h3>
    <p class="muted small">${esc(dispositionSummaryHTML(c))}</p>
    ${list.length ? `<div class="table-wrap"><table class="list">
      <thead><tr><th class="num">#</th><th>Requested by</th><th>Employer message</th><th>Topic</th><th>Trigger</th><th>Happened</th><th>Why not</th><th>Out-of-hours handling</th><th>Wait</th><th>Agents</th></tr></thead>
      <tbody>${list.map((r) => `<tr>
        <td class="num">${r.no}</td>
        <td>${esc(HANDOFF_SOURCE_LABEL[r.source] || r.source)}</td>
        <td>${esc(truncate(r.employerText, 80) || '–')}</td>
        <td title="${esc(r.topicSource || 'none')}">${esc(r.topic || 'Other')}</td>
        <td>${esc(TRIGGER_LABEL[r.trigger] || r.trigger || '–')}${r.anger ? ' <span class="chip alert">anger</span>' : ''}</td>
        <td>${r.happened ? 'Yes' : 'No'}</td>
        <td>${r.happened ? '–' : esc(NOT_HAPPENED_LABEL[r.notHappenedReason] || r.notHappenedReason || '–')}</td>
        <td>${r.oooHandling ? esc(OOO_HANDLING_LABEL[r.oooHandling] || r.oooHandling) : '–'}</td>
        <td class="num">${esc(fmtDuration(r.waitSeconds))}</td>
        <td>${esc((r.agents || []).join(', ') || '–')}</td>
      </tr>`).join('')}</tbody>
    </table></div>` : ''}
  </div>`;
}

function agentSessionsHTML(c) {
  const list = c.agentSessions || [];
  if (!list.length) return '';
  return `<div class="card pad"><h3>Human connect CSAT</h3>${list.map((s) => `
    <div style="padding:6px 0;border-top:1px solid var(--border)">
      <div><b>${esc(s.creditedAgent)}</b> · ${esc(OUTCOME_LABEL[s.outcome])}${list.length > 1 ? ` · request ${s.no} of ${list.length}` : ''}</div>
      ${s.agents.length > 1 ? `<div class="muted small">Agents: ${esc(s.agents.join(' → '))} (${s.reassignments} reassignment${s.reassignments === 1 ? '' : 's'})</div>` : ''}
      <div class="muted small">Requested ${esc(istClock(s.requestedAt) || '–')} · first reply ${esc(istClock(s.firstAgentReplyAt) || '–')} (${esc(fmtDuration(s.firstReplySeconds))}) · ended ${esc(istClock(s.endAt) || '–')}${s.handleSeconds !== null ? ` · handle ${esc(fmtDuration(s.handleSeconds))}` : ''}</div>
      <div style="margin-top:4px">CSAT ${answerChip(s)}${s.csatAsked ? ` <span class="muted small">asked ${esc(istClock(s.feedbackAt[0]))}${s.csatAnswerText !== null ? `, answered "${esc(truncate(s.csatAnswerText, 40))}" at ${esc(istClock(s.csatAnswerAt))}` : ''}${s.csatTypedText ? `, typed "${esc(truncate(s.csatTypedText, 40))}"` : ''}</span>` : ''}${s.yesRequests ? ` <span class="chip warn" title="${esc(s.yesRequestText || '')}">Agent asked for a Yes ×${s.yesRequests}</span>` : ''}</div>
      <div class="muted small">${esc(agentCsatReason({ agentSessions: [s] }))}</div>
      ${s.wroteToBotAfter ? `<div class="muted small">After the handback the employer wrote: "${esc(truncate(s.wroteToBotAfter, 80))}"</div>` : ''}
    </div>`).join('')}
    <p class="small" style="margin-top:6px"><a href="${agentHref(list[list.length - 1].creditedAgent)}">All chats of ${esc(list[list.length - 1].creditedAgent)}</a></p></div>`;
}

// ---------- info tooltips ----------

let tipAnchor = null;
let tipPinned = false;
let tipFocusAt = 0;

function infoTip() {
  let el = document.getElementById('tip');
  if (!el) {
    el = document.createElement('div');
    el.id = 'tip';
    el.setAttribute('role', 'tooltip');
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function tipButtonFrom(target) {
  if (!target || !target.closest) return null;
  const btn = target.closest('button.info');
  return btn && btn.hasAttribute('data-tip') ? btn : null;
}

function placeInfoTip(anchor) {
  const tip = infoTip();
  const rect = anchor.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  tip.style.left = '0px';
  tip.style.top = '0px';
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  let left = rect.left + rect.width / 2 - width / 2;
  const maxLeft = window.innerWidth - width - margin;
  left = Math.max(margin, Math.min(left, Math.max(margin, maxLeft)));
  let top = rect.bottom + gap;
  if (top + height > window.innerHeight - margin) top = rect.top - gap - height;
  if (top < margin) top = Math.max(margin, window.innerHeight - height - margin);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function showInfoTip(anchor, pin) {
  const text = anchor.getAttribute('data-tip') || '';
  if (!text) return;
  const tip = infoTip();
  const same = tipAnchor === anchor && !tip.hidden;
  if (tipAnchor && tipAnchor !== anchor) tipAnchor.removeAttribute('aria-describedby');
  tipAnchor = anchor;
  tipPinned = pin ? true : (same ? tipPinned : false);
  tip.textContent = text;
  anchor.setAttribute('aria-describedby', 'tip');
  tip.hidden = false;
  placeInfoTip(anchor);
}

function hideInfoTip() {
  const tip = document.getElementById('tip');
  if (tipAnchor) tipAnchor.removeAttribute('aria-describedby');
  tipAnchor = null;
  tipPinned = false;
  if (tip) tip.hidden = true;
}

function onInfoTip(e) {
  const btn = tipButtonFrom(e.target);
  if (e.type === 'mouseover') {
    if (btn) showInfoTip(btn, false);
    return;
  }
  if (e.type === 'mouseout') {
    if (tipPinned || !btn || btn !== tipAnchor) return;
    const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('button.info[data-tip]');
    if (next || (e.relatedTarget && btn.contains(e.relatedTarget))) return;
    hideInfoTip();
    return;
  }
  if (e.type === 'focusin') {
    if (!btn) return;
    tipFocusAt = performance.now();
    showInfoTip(btn, false);
    return;
  }
  if (e.type === 'focusout') {
    if (tipPinned || !btn || btn !== tipAnchor) return;
    if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
    hideInfoTip();
    return;
  }
  if (e.type === 'click') {
    if (!btn) {
      if (tipAnchor) hideInfoTip();
      return;
    }
    e.preventDefault();
    const tip = infoTip();
    if (tipAnchor === btn && tipPinned && !tip.hidden) hideInfoTip();
    else showInfoTip(btn, true);
  }
}

// ---------- routing ----------

function route() {
  hideInfoTip();
  const hash = location.hash || '#/';
  const [path, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query || '');
  document.querySelectorAll('.nav a').forEach((a) => {
    const target = a.getAttribute('href').slice(1);
    const onReview = path.startsWith('/list') || path.startsWith('/c/') || path.startsWith('/transcripts');
    a.classList.toggle('active', target === '/' ? path === '/' || path === '' : target === '/list' ? onReview : path.startsWith(target));
  });
  syncSharedFilters(path);
  if (path.startsWith('/rules')) return renderRules();
  if (!state.convs.length) return renderUpload();
  if (path.startsWith('/transcripts/c/')) {
    location.replace(`#/c/${path.slice('/transcripts/c/'.length)}`);
    return;
  }
  if (path.startsWith('/transcripts')) {
    location.replace('#/list');
    return;
  }
  if (path.startsWith('/c/')) return renderDetail(decodeURIComponent(path.slice(3)));
  if (path.startsWith('/list')) return renderList(params);
  if (path.startsWith('/dashboard')) return renderDashboard();
  if (path.startsWith('/agents/a/')) return renderAgentPage(decodeURIComponent(path.slice('/agents/a/'.length)));
  if (path.startsWith('/agents')) return renderAgents(params);
  return renderOverview();
}

// ---------- wiring ----------

document.getElementById('file-input').addEventListener('change', (e) => { loadFiles(e.target.files); e.target.value = ''; });
document.getElementById('esc-input').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const n = importEscalations(await f.text(), f.name);
    runAudit(state.convs, state.escalations);
    toast(`${n} escalations imported`);
  } catch (error) {
    toast(`Could not import ${f.name}: ${error.message}`);
  }
  e.target.value = '';
  route();
});
document.getElementById('btn-upload').addEventListener('click', () => document.getElementById('file-input').click());
const moreBtn = document.getElementById('btn-more');
const moreMenu = document.getElementById('more-menu');
moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  moreMenu.classList.toggle('hidden');
  moreBtn.setAttribute('aria-expanded', String(!moreMenu.classList.contains('hidden')));
});
document.addEventListener('click', () => {
  moreMenu.classList.add('hidden');
  moreBtn.setAttribute('aria-expanded', 'false');
});
moreMenu.addEventListener('click', (e) => e.stopPropagation());
document.getElementById('btn-clear').addEventListener('click', () => {
  moreMenu.classList.add('hidden');
  if (!confirm('Remove all loaded chats from this browser tab?')) return;
  state.convs = [];
  state.files = [];
  updateStatus();
  location.hash = '#/';
  route();
});
document.getElementById('btn-import-reviews').addEventListener('click', () => {
  moreMenu.classList.add('hidden');
  document.getElementById('review-input').click();
});
document.getElementById('btn-export-reviews').addEventListener('click', () => {
  moreMenu.classList.add('hidden');
  download(`apna-expert-reviews-${istToday()}.csv`, csvText(exportReviewRows()));
});
document.getElementById('review-input').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const n = importReviews(parseCSV(await f.text()));
    toast(`${n} reviews imported`);
  } catch (error) {
    toast(`Could not import ${f.name}: ${error.message}`);
  }
  e.target.value = '';
  route();
});

function isTypingTarget(el) {
  const tag = String(el && el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || !!(el && el.isContentEditable);
}

infoTip();
document.addEventListener('mouseover', onInfoTip);
document.addEventListener('mouseout', onInfoTip);
document.addEventListener('focusin', onInfoTip);
document.addEventListener('focusout', onInfoTip);
document.addEventListener('click', onInfoTip, true);
document.addEventListener('scroll', () => {
  if (tipAnchor && performance.now() - tipFocusAt < 200) {
    placeInfoTip(tipAnchor);
    return;
  }
  hideInfoTip();
}, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideInfoTip();
});

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
  const hash = location.hash || '';
  const [path] = hash.slice(1).split('?');
  if (!path.startsWith('/c/')) return;
  const id = decodeURIComponent(path.slice(3));
  const c = state.convs.find((x) => x.id === id);
  if (!c) return;
  const key = e.key.toLowerCase();
  if (key === 'j' || key === 'k') {
    const nav = chatNav(c.id);
    const go = key === 'j' ? nav.next : nav.prev;
    if (go) location.hash = `#/c/${encodeURIComponent(go.id)}`;
    e.preventDefault();
    return;
  }
  const map = { 1: 'pass', 2: 'minor', 3: 'major', 4: 'critical' };
  if (map[e.key]) {
    saveChatReview(c, map[e.key]);
    toast(REVIEW_RESULTS[map[e.key]]);
    renderDetail(id, { keepScroll: true });
    e.preventDefault();
  }
});

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  if (e.dataTransfer?.files?.length) loadFiles(e.dataTransfer.files);
});
window.addEventListener('hashchange', route);
let resizeTimer;
window.addEventListener('resize', () => {
  hideInfoTip();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (document.getElementById('daily')) renderOverviewBody(); }, 200);
});

const stamp = document.getElementById('build-stamp');
if (stamp) stamp.textContent = `${BUILD.label} · ${BUILD.date}`;
updateStatus();
route();

// Local testing only: http://localhost:8000/?file=sample.json loads that file on start
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  const f = new URLSearchParams(location.search).get('file');
  if (f) fetch(f).then((r) => r.text()).then((t) => loadText(t, f)).catch((e) => toast(`Could not load ${f}: ${e.message}`));
}
