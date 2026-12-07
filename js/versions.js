// Prompt / evaluator version helpers. RULES_LIVE_FROM dates are IST.
// A TODO value means that prompt is not live yet.

import { RULES_LIVE_FROM } from './config.js';

export function versionNumber(version) {
  const m = String(version || '').match(/v(\d+)/i);
  return m ? Number(m[1]) : null;
}

// True when this chat ran on `version` or later. Prefer the evaluator's eval_version
// (published with the prompt). If it is missing, compare the chat's IST date and time
// with RULES_LIVE_FROM. A TODO go-live date never matches.
export function onOrAfter(c, version) {
  const have = versionNumber(c && c.evalVersion);
  const need = versionNumber(version);
  if (have !== null && need !== null) return have >= need;
  const liveFrom = RULES_LIVE_FROM[version];
  if (!liveFrom || /^TODO$/i.test(String(liveFrom))) return false;
  const when = `${c.dateIST || ''}T${c.timeIST || '00:00'}`;
  return when >= liveFrom;
}
