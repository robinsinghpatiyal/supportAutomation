// Shared CSAT helpers. Do not import agents/data/main (cycles). Keyword lists for
// typed answers live here; config.js CSAT_YES / CSAT_NO stay for handback.

export const CSAT_FILTERS = [
  { value: 'yes', label: 'Yes' },
  { value: 'yes_typed', label: 'Yes (typed)' },
  { value: 'no', label: 'No' },
  { value: 'no_typed', label: 'No (typed)' },
  { value: 'no_answer', label: 'Asked, no answer' },
  { value: 'other', label: 'Asked, employer asked something else' },
  { value: 'not_asked', label: 'Not asked' },
];

const NOT_AN_ANSWER = [
  'no thank you', 'no thankyou', 'no thanks', 'no more questions', 'no more question',
  'no help needed', 'no help required', 'no need', 'nothing else',
];

const NO_PHRASES = [
  'not resolved', 'not solved', 'not done', 'not helpful', 'not useful', 'not satisfied',
  'still not', 'not happening', 'not working', 'no help', 'koi help nahi',
  'nahi hua', 'nhi hua', 'still under review', 'still pending',
];

const NO_WORDS = new Set(['no', 'n', 'nope', 'nahi', 'nahin', 'nhi', 'na', 'nai']);

const YES_WORDS = new Set([
  'yes', 'yess', 'yesss', 'y', 'ya', 'yeah', 'yep', 'haan', 'han', 'ha', 'haa', 'ji',
  'ok', 'okay', 'okk', 'k', 'sure', 'thanks', 'thank', 'thankyou', 'thnks', 'thanx',
  'resolved', 'solved', 'done', 'ho', 'gaya', 'hogaya', '👍',
  'helpful', 'great', 'nice', 'perfect', 'good', 'understood', 'noted', 'got',
  'sahi', 'badhiya', 'accha', 'acha', 'achha', 'theek', 'thik',
  'shukriya', 'dhanyavad', 'dhanyawad',
]);

const FILLER_WORDS = new Set([
  'sir', 'mam', 'maam', 'madam', 'ji', 'please', 'plz', 'pls', 'you', 'so', 'much',
  'very', 'now', 'it', 'is', 'its', 'ho', 'gaya', 'hai', 'hua', 'live', 'working',
  'good', 'great', 'fine', 'for', 'your', 'the', 'all', 'a', 'lot',
]);

const THANKS_PHRASES = [
  'for your help', 'for the help', 'for your support', 'for the support', 'for helping',
];

const QUESTION_STARTERS = new Set([
  'why', 'what', 'how', 'when', 'where', 'which', 'kab', 'kyu', 'kyun', 'kyon', 'kya',
  'can', 'could', 'is', 'are', 'do', 'does', 'will',
]);

function normalizeCsat(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} 👍]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function startsWithPhrase(s, phrase) {
  return s === phrase || s.startsWith(`${phrase} `);
}

function everyWordAllowed(words, content) {
  return words.length > 0
    && words.some((w) => content.has(w))
    && words.every((w) => content.has(w) || FILLER_WORDS.has(w));
}

function stripThanksPhrases(s) {
  let out = s;
  for (const phrase of THANKS_PHRASES) out = out.split(phrase).join(' ');
  return out.replace(/\s+/g, ' ').trim();
}

// A "but" that brings in some other topic ("thanks but job still not live") is not a No.
// "ok but not resolved" stays No: every other word is the phrase or a yes/no/filler word.
function noPhraseApplies(s, words) {
  const hit = NO_PHRASES.find((p) => s.includes(p));
  if (!hit) return false;
  if (!words.includes('but')) return true;
  const inPhrase = new Set(hit.split(' '));
  return words.every((w) => w === 'but' || inPhrase.has(w) || YES_WORDS.has(w) || NO_WORDS.has(w) || FILLER_WORDS.has(w));
}

export function classifyTypedCsat(text) {
  const original = String(text ?? '');
  const s = normalizeCsat(original);
  if (!s) return null;
  if (NOT_AN_ANSWER.some((p) => startsWithPhrase(s, p))) return null;
  const words = s.split(' ').filter(Boolean);
  const first = words[0] || '';
  if (!original.includes('?') && !QUESTION_STARTERS.has(first) && words.length <= 6
    && noPhraseApplies(s, words)) return 'no';
  const checkWords = stripThanksPhrases(s).split(' ').filter(Boolean);
  if (everyWordAllowed(checkWords, NO_WORDS)) return 'no';
  if (everyWordAllowed(checkWords, YES_WORDS)) return 'yes';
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
  if (key === 'asked') return !!(state && state !== 'not_asked');
  if (key === 'answered') return state === 'yes' || state === 'no';
  if (key === 'typed') return source === 'typed' && (state === 'yes' || state === 'no');
  return true;
}
