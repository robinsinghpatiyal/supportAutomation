// Shared CSAT helpers. Import only from config.js so data/agents/main can all use this
// without import cycles.

import { CSAT_YES, CSAT_NO } from './config.js';

// Longer phrases first so "thank you" / "not resolved" win over a shorter prefix.
const YES_TERMS = [
  'yes it is', 'yes done', 'yes resolved', 'yes sir', 'yes mam',
  'thank you', 'ji haan', 'ho gaya',
  'thankyou', 'thanks', 'yess', 'yes', 'y',
  'resolved', 'solved', 'done',
  'okay', 'okk', 'ok', 'k',
  'hogaya', 'haan', 'han', 'haa', 'ha', 'ji',
  '👍',
];

const NO_TERMS = [
  'abhi bhi nahi', 'nahi hua hai', 'not resolved', 'not solved', 'not done', 'still not',
  'nahi hua', 'nhi hua', 'nahin', 'nahi', 'nope', 'nhi', 'no', 'n', 'na',
];

const NO_CONTAINS = ['not resolved', 'not done', 'still not', 'nahi hua', 'nhi hua'];

export const CSAT_FILTERS = [
  { value: 'yes', label: 'Yes' },
  { value: 'yes_typed', label: 'Yes (typed)' },
  { value: 'no', label: 'No' },
  { value: 'no_typed', label: 'No (typed)' },
  { value: 'no_answer', label: 'Asked, no answer' },
  { value: 'other', label: 'Asked, employer asked something else' },
  { value: 'not_asked', label: 'Not asked' },
];

function normalizeCsat(text) {
  let s = String(text ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  while (s.length) {
    const noPunct = s.replace(/[\s.!?,;:'"")\]]+$/u, '');
    if (noPunct !== s) { s = noPunct; continue; }
    if (s.endsWith('👍')) {
      const without = s.slice(0, -'👍'.length).trimEnd();
      if (!without) break;
      s = without;
      continue;
    }
    const noEmoji = s.replace(/\p{Extended_Pictographic}$/u, '').replace(/\uFE0F$/u, '');
    if (noEmoji === s) break;
    s = noEmoji.trimEnd();
  }
  return s;
}

function wordCount(s) {
  return s ? s.split(' ').filter(Boolean).length : 0;
}

function startsWithTerm(s, terms) {
  return terms.some((term) => s === term || s.startsWith(`${term} `));
}

export function classifyTypedCsat(text) {
  const s = normalizeCsat(text);
  if (!s) return null;
  const short = wordCount(s) <= 6;
  if (CSAT_NO.test(s) || (short && (startsWithTerm(s, NO_TERMS) || NO_CONTAINS.some((p) => s.includes(p))))) return 'no';
  if (CSAT_YES.test(s) || (short && startsWithTerm(s, YES_TERMS))) return 'yes';
  return null;
}

export function csatDisplay(state, source) {
  if (state === 'yes') return source === 'typed' ? 'Yes (typed)' : 'Yes';
  if (state === 'no') return source === 'typed' ? 'No (typed)' : 'No';
  if (state === 'other') return 'Asked, employer asked something else';
  if (state === 'no_answer') return 'Asked, no answer';
  return 'Not asked';
}

export function matchesCsatFilter(state, source, filter) {
  if (!filter) return true;
  const key = filter === 'none' ? 'not_asked' : filter === 'not_in_export' ? 'no_answer' : filter;
  if (key === 'yes') return state === 'yes';
  if (key === 'yes_typed') return state === 'yes' && source === 'typed';
  if (key === 'no') return state === 'no';
  if (key === 'no_typed') return state === 'no' && source === 'typed';
  if (key === 'no_answer') return state === 'no_answer';
  if (key === 'other') return state === 'other';
  if (key === 'not_asked') return !state || state === 'not_asked';
  return true;
}
