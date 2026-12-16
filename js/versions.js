// Prompt / evaluator version helpers. RULES_LIVE_FROM dates are IST.
// A TODO value means that prompt is not live yet.

import { RULES_LIVE_FROM, BOT_PROMPT_SYNCED } from './config.js';

export function versionNumber(version) {
  const m = String(version || '').match(/v(\d+)/i);
  return m ? Number(m[1]) : null;
}

// True when this chat ran on `version` or later. Prefer the evaluator's eval_version
// (published with the prompt). If it is missing, compare the chat's IST date and time
// with RULES_LIVE_FROM. A TODO go-live date never matches.
export function onOrAfter(c, version) {
  // An old-Text-prompt chat is judged by its date, not by the newer evaluator that scored it
  const have = promptVersionOf(c) === OLD_TEXT_PROMPT ? null : versionNumber(c && c.evalVersion);
  const need = versionNumber(version);
  if (have !== null && need !== null) return have >= need;
  const liveFrom = RULES_LIVE_FROM[version];
  if (!liveFrom || /^TODO$/i.test(String(liveFrom))) return false;
  const when = `${c.dateIST || ''}T${c.timeIST || '00:00'}`;
  return when >= liveFrom;
}

export const OLD_TEXT_PROMPT = 'Old Text prompt';

// The prompt the bot actually ran on, for filters and the prompt-version table. Usually the
// evaluator's version; before BOT_PROMPT_SYNCED an evaluator of v126 or later ran beside the
// older Text-tab prompt, so those chats are grouped as OLD_TEXT_PROMPT.
export function promptVersionOf(c) {
  const ev = c && c.evalVersion;
  if (!ev) return '';
  const when = `${c.dateIST || ''}T${c.timeIST || '00:00'}`;
  if (c.dateIST && when < BOT_PROMPT_SYNCED && (versionNumber(ev) ?? 0) >= 126) return OLD_TEXT_PROMPT;
  return ev;
}
