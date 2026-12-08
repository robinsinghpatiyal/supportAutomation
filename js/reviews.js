// Review status for each chat. Saved in this browser; in-memory if storage is blocked.

const STORE_KEY = 'apnaExpertAudit.reviews.v1';
const NAME_KEY = 'apnaExpertAudit.reviewerName.v1';
const VIEW_KEY = 'apnaExpertAudit.reviewView.v1';

export const REVIEW_RESULTS = {
  pass: 'Pass',
  minor: 'Minor issue',
  major: 'Major issue',
  critical: 'Critical',
};

export const REVIEW_OWNERS = {
  bot_prompt: 'Bot prompt',
  handoff_routing: 'Handoff & routing',
  agent: 'Agent',
  platform: 'Platform or system',
  policy: 'Policy or process',
};

export const REVIEW_RESULT_KEYS = ['pass', 'minor', 'major', 'critical'];

export const REVIEW_VIEWS = [
  { id: 'alerts', label: '⚠ Needs a check' },
  { id: 'unreviewed', label: 'Not reviewed' },
  { id: 'no_handoff', label: "Handoff didn't happen" },
  { id: 'csat_no', label: 'CSAT No' },
  { id: 'ooo', label: 'Out of hours' },
  { id: 'all', label: 'All' },
];

const store = readJson(STORE_KEY, {});

function readJson(key, fallback) {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* in-memory only */ }
}

function writeText(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch { /* in-memory only */ }
}

function persist() {
  writeJson(STORE_KEY, store);
}

export function getReview(id) {
  return store[id] || null;
}

export function allReviews() {
  return store;
}

export function setReview(id, rec) {
  if (!id) return null;
  store[id] = {
    result: rec.result || '',
    owner: rec.owner || '',
    note: rec.note || '',
    by: rec.by || '',
    at: rec.at || new Date().toISOString(),
  };
  persist();
  return store[id];
}

export function getReviewerName() {
  try {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function setReviewerName(name) {
  writeText(NAME_KEY, String(name || '').trim());
}

export function loadSavedView() {
  try {
    if (typeof localStorage === 'undefined') return 'alerts';
    const v = localStorage.getItem(VIEW_KEY);
    return REVIEW_VIEWS.some((x) => x.id === v) ? v : 'alerts';
  } catch {
    return 'alerts';
  }
}

export function saveView(id) {
  if (!REVIEW_VIEWS.some((x) => x.id === id)) return;
  writeText(VIEW_KEY, id);
}

export function resultKey(label) {
  const s = String(label || '').trim();
  if (!s) return '';
  if (REVIEW_RESULTS[s]) return s;
  const lower = s.toLowerCase();
  for (const [k, v] of Object.entries(REVIEW_RESULTS)) {
    if (v.toLowerCase() === lower) return k;
  }
  return '';
}

export function ownerKey(label) {
  const s = String(label || '').trim();
  if (!s) return '';
  if (REVIEW_OWNERS[s]) return s;
  const lower = s.toLowerCase();
  for (const [k, v] of Object.entries(REVIEW_OWNERS)) {
    if (v.toLowerCase() === lower) return k;
  }
  return '';
}

export function matchesView(c, view, review) {
  const d = c.disposition || {};
  if (view === 'all' || !view) return true;
  if (view === 'alerts') return (c.alerts || []).length > 0;
  if (view === 'unreviewed') return !review;
  if (view === 'no_handoff') {
    const neededOrReq = (d.needed && d.needed !== 'not_needed')
      || (d.requested && d.requested !== 'not_needed');
    return !!(neededOrReq && !d.happened);
  }
  if (view === 'csat_no') return c.botCsat === 'no' || c.agentCsat === 'no';
  if (view === 'ooo') return !!(d.oooHandling && d.oooHandling !== 'correct');
  return true;
}

export function auditorFields(review) {
  if (!review || !review.result) {
    return { audit_result: '', issue_owner: '', auditor_notes: '', audited_by: '', audit_date: '' };
  }
  return {
    audit_result: REVIEW_RESULTS[review.result] || review.result,
    issue_owner: REVIEW_OWNERS[review.owner] || review.owner || '',
    auditor_notes: review.note || '',
    audited_by: review.by || '',
    audit_date: review.at ? String(review.at).slice(0, 10) : '',
  };
}

export function importReviews(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return 0;
  const head = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const col = (name) => head.findIndex((h) => h === name);
  const idCol = col('conversation_id');
  if (idCol < 0) return 0;
  const resultCol = col('audit_result');
  const ownerCol = col('issue_owner');
  const noteCol = col('auditor_notes');
  const byCol = col('audited_by');
  const dateCol = col('audit_date');
  let n = 0;
  for (const row of rows.slice(1)) {
    const id = String(row[idCol] || '').trim();
    if (!id) continue;
    const result = resultKey(row[resultCol]);
    if (!result) continue;
    const incomingAt = String(row[dateCol] || '').trim();
    const existing = store[id];
    if (existing && existing.at && incomingAt && incomingAt.slice(0, 10) < String(existing.at).slice(0, 10)) continue;
    setReview(id, {
      result,
      owner: ownerKey(row[ownerCol]),
      note: String(row[noteCol] || '').trim(),
      by: String(row[byCol] || '').trim(),
      at: incomingAt || new Date().toISOString(),
    });
    n++;
  }
  return n;
}

export function exportReviewRows() {
  const head = ['conversation_id', 'audit_result', 'issue_owner', 'auditor_notes', 'audited_by', 'audit_date'];
  const rows = [head];
  for (const [id, rec] of Object.entries(store)) {
    const f = auditorFields(rec);
    rows.push([id, f.audit_result, f.issue_owner, f.auditor_notes, f.audited_by, f.audit_date]);
  }
  return rows;
}
