// Apna Expert Audit: every threshold, keyword list and fixed bot line the rules use.
// Edit here to tune the audit queues; nothing else needs to change.

export const THRESHOLDS = {
  // Repetitive Answers & Loops: two consecutive bot replies at least this similar (0 to 1)
  loopSimilarity: 0.85,
  // Early Drop-off: employer left after at least this many bot replies (welcome message not counted)
  earlyDropMinBotReplies: 3,
  // High-Volume Abandonment: employer sent MORE than this many messages
  highVolumeUserMessages: 5,
  // Eval Bot Flagged: any turn scored at or below this (1 to 5), or the chat score at or below it
  lowScore: 2,
  // Language check: long enough employer messages and distinct Hindi words in a bot reply
  languageMinEmployerWords: 3,
  languageMinBotHindiWords: 2,
  // Bot and agent CSAT yes share: only shown when the view has at least this many answers
  minCsatAnswers: 20,
};

export const SUPPORT_HOURS_IST = { start: '09:00', end: '19:00' };

// Conversations whose id matches one of these are internal tests (hidden by default)
export const TEST_CONVERSATION_PATTERNS = [/^bm_dummy/i, /^test/i];

// Apna employer IDs used by internal team members. During import, phone numbers
// belonging to these IDs are also treated as tests without storing those numbers here.
export const TEST_USER_IDS = new Set([
  '58278958', '55831297', '65906147', '18131429', '57999454', '33840438',
  '65951096', '62964442', '39317100', '11532763', '47951860', '10407313',
  '22717143', '64661331', '53980663', '62203798', '66296336', '58106048', '66202126',
]);

// Frustration & Negative Sentiment: words or phrases in the EMPLOYER's messages.
// Single words match whole words only; phrases match anywhere. Case does not matter.
export const FRUSTRATION_TERMS = [
  // English
  'useless', 'frustrating', 'frustrated', 'terrible', 'stupid', 'bad bot', 'worst', 'pathetic',
  'rubbish', 'nonsense', 'ridiculous', 'horrible', 'disgusting', 'waste of time', 'wasting my time',
  'not helpful', /\bno help\b(?!\s+(?:required|needed))/i, 'idiot', 'dumb', 'fed up', 'irritating', 'annoying', 'hate', 'wtf',
  'third class', 'harassment', 'harassing', 'mental torture', 'mental agony', 'blackmail',
  'fraud', 'fraudulent', 'scam', 'scammer', 'cheat', 'cheating', 'fake company', 'stole my money',
  'consumer court', 'legal notice', 'legal action', 'lawyer', 'police complaint', 'cyber cell',
  'bad review', '1 star', 'playstore review', 'on twitter', 'tweet', 'linkedin post', 'on linkedin',
  'social media pe', 'social media par', 'social media complaint', 'going public', 'viral',
  // Hinglish
  'bakwas', 'bekar', 'bekaar', 'faltu', 'ghatiya', 'chutiya', 'pagal', 'bewakoof', 'dhokha',
  'dhokebaaz', 'chor', 'loot', 'loot liya', 'gandha', 'fraudiye', 'samajh nahi aa raha',
  'kuch nahi ho raha', 'time waste', 'paisa waste', 'case karunga', 'police mein complaint',
  'fool', 'weak', 'other job portal', 'disappointed', 'disappointment', 'not satisfied',
  'very bad', 'poor service', 'irresponsible',
  /\buse (ni|nahi|nhi) (kr|kar)(e|en)ge\b/i,
];

// Employer asked for a person: words or phrases in the EMPLOYER's messages asking for a person.
export const AGENT_REQUEST_TERMS = [
  'human', 'real person', 'live person', 'speak to someone', 'talk to someone', 'speak with someone',
  'talk to a person', 'customer care', 'customer support', 'support team', 'call me', 'callback',
  'call back', 'connect me', 'insaan', 'kisi se baat', 'baat karni hai', 'baat karao', 'baat karwao',
  'call karo', 'call kijiye', 'call karna',
  // "agent", but not a job title such as "delivery agent" or "sales agent"
  /(?<!\b(?:delivery|sales|field|insurance|travel|collection|recovery|booking|leasing|placement|estate|service|centre|center|marketing|ticketing|courier|loan|bank)\s)\bagents?\b/i,
];

// A greeting that names the team ("Dear Apna Support Team,", "Hi support team") is not a request
// for a person. It is removed from the start of each line before the request terms are checked.
export const TEAM_SALUTATION = /^\s*(?:dear|hi|hello|hey|respected)\s+(?:[\w.&]+\s+){0,3}team\b[\s,:;.!-]*/gim;

// Fixed bot lines (English and the approved Hinglish versions), used to read the transcript.
export const BOT_LINES = {
  // The platform's first message. Its wording is set in BlueMachines (Interaction Prompt > First message):
  // "Welcome to Apna Support!..." until 16 Dec 2026, "Hi! I'm Apna Expert. I can help with..." after.
  welcome: /welcome to apna support|^hi! i'm apna expert\. i can help with/i,
  resolveQuestion: /did this resolve your query|kya (isse|is se) aapki query (solve|resolve)/i,
  closing: /thank you for choosing apna|apna chunne ke liye dhanyavaad/i,
  salesAnswer: /thank you! our sales team will reach out to you within 24 hours|your request is already with our sales team|yes, our sales team will call you within 24 hours|hamari sales team 24 ghante mein aapko call karegi/i,
  supportEmail: /employersupport@apna\.co/i,
  hold: /support team will join this chat shortly|support team jald hi is chat/i,
  // A connection is happening now. Offers ("I can connect", "Would you like") are not connect lines.
  // S52 tells the employer to come back if credits still fail; that is not a connect line.
  handoff: new RegExp(`^(?![\\s\\S]*\\?\\s*$)(?![\\s\\S]*if you have active credits and still face issues)[\\s\\S]*(?:${[
    'let me connect you (with|to) our (human agent|support team|support agent)',
    "i(?:'ll| will) connect you (with|to) our (human agent|support team|support agent)",
    'connecting you to our support team',
    'while i connect you',
    'support team will join this chat',
    'support team jald hi',
    'support agent se connect kiya ja raha hai',
    'support team se connect kiya ja raha hai',
    'se connect kar (raha|rahi|rahe) (hoon|hu|hain)',
  ].join('|')})`, 'i'),
  supportClosed: /chat support team is available from|currently offline|abhi offline hai|subah 9:00 am se shaam 7:00 pm/i,
  // BlueMachines' automatic message after a human agent hands the chat back (not written by the bot)
  handback: /hope the support team has resolved your queries/i,
  // Lines the bot is allowed to repeat (never a loop)
  holdLong: /taking longer than usual to join|judne mein usual se zyada samay/i,
  // [L-REVIEW-DELAYED]: from v135 it ends with a support offer instead of a connect line
  reviewDelayed: /review is taking longer than usual|review mein usual se zyada samay/i,
  handoffFailed: /couldn't connect you to our support team right now|connect nahi kiya ja saka/i,
  // L-PRIVACY: only for another person's number or account, asked about by name or number
  privacy: /for security and privacy reasons, i can only provide account details for your own registered number|privacy[^.]{0,60}(?:apne|aapke) registered number/i,
  // L-OPEN-CHAT (v133 and v134 wording, English and Hinglish): the bot's own line for the open-conversation result
  openChatLine: /already has your earlier request open|open request with our support team in another chat|pichhli request pehle se khuli|doosri chat mein hamari support team/i,
  // The Sales Team question ends a reply that offers Sales help; a yes to it must create a lead
  salesOffer: /connect you with our sales team|sales team se (connect|baat)/i,
  // "Which plan should I take" answer: the lead is created in the same turn
  whichPlan: /the right plan depends on your hiring needs/i,
  // An offer to connect to support (not to Sales). Outside support hours the bot drops the offer and asks nothing.
  supportOffer: /would you like (me )?to connect (you )?with (them|our support team)|i can connect you with our support team|i can connect you\. would you like that|support team se [^.?\n]*(connect|baat)[^.?\n]*\?|unse connect karun/i,
  // v135: a first request for a person gets this question before any handoff
  agentAsk: /could you tell me what it'?s about first|pehle bataiye, baat kis baare mein hai/i,
  // Exact Sales confirmation with no other text (wrong when the employer had asked something)
  salesOnly: /^Our sales team will reach out to you within 24 hours\.\s*$/i,
  // Steps to post a job (wrong for an employer with no jobs or no plan and no sales lead)
  postingSteps: /click post a job|post a job par click/i,
  // The file line (L-FILE) and S32: wrong when a job is under review, which goes to a human instead
  fileLine: /unable to read files shared in this chat|can't open or read files shared in this chat/i,
  // The support-hours message (L-GATE and its Hinglish version): once a chat, later closed results get the offline message
  supportHours: /chat support team is available from|hamari chat support team subah/i,
  // S82 and S4: steps to upload documents, wrong for an account whose documents are submitted
  uploadSteps: /verification is not complete yet|go to the job verification page on your dashboard and upload/i,
  // L-LEAD-DONE: only after the lead turn, never in it
  leadDone: /your request is already with our sales team/i,
  // The 30-minute review answer (S2, S84 and their Hinglish versions); wrong once a review is over 30 minutes old
  // "about 30 minutes" is left out: S4 and S46 use it for uploads and edits.
  review30: /around 30 minutes|lagbhag 30 minute|30 minutes? lag/i,
  // S5, the suspension message; and a reply telling a suspended employer the account is fine
  suspended: /temporarily suspended due to a policy flag|temporarily suspend kar diya gaya/i,
  notBlocked: /account is not (?:blocked|suspended)|not been (?:blocked|suspended)|account block nahi/i,
  // Job tips (the JOB PERFORMANCE template's Edit Job line), S160, S75 and S199: before v123 a handoff
  // followed them in support hours; from v123 they never bring a handoff in the same turn.
  // Hinglish: Edit Job se; All Candidates tab with filter (S160); distance with Edit Job (S75).
  jobTips: new RegExp([
    'you can make these changes from edit job on your dashboard',
    'you can filter the candidates who applied by',
    'you can control how far candidates can be from your job location',
    "puts matching candidates first, but it doesn't stop others from applying",
    'edit job se',
    '(?=[\\s\\S]*all candidates tab)[\\s\\S]*filter',
    '(?=[\\s\\S]*distance)[\\s\\S]*edit job',
  ].join('|'), 'i'),
  // "Credits & Usage" is "Plans & Usage" for an apna Unlimited subscriber
  creditsUsage: /credits & usage/i,
};

// Rules that started on a given day: chats before it are not checked against them.
// Prompt versions: the evaluator is published with each prompt, so eval_version tells
// which prompt a chat ran on. Dates are IST. A TODO value means that prompt is not live yet.
export const RULES_LIVE_FROM = {
  tipsThenHandoff: '2026-11-04', // bot v141 and later: job tips in support hours are followed by a handoff (until v123)
  v123: '2026-12-02', // job tips never bring a handoff in the same turn
  v124: '2026-12-04T16:15', // bot CSAT removed; platform CSAT took over
  v125: '2026-12-07T14:10',
  // v126 to v131 went only into the Voice tab; web chat got their rules with v133 in the Text tab
  v126: '2026-12-16T12:40',
  v133: '2026-12-16T12:40', // first prompt pasted into the Text tab, which web chat runs on
  v134: '2026-12-16T18:30', // v134 in the Text tab from this time (given by the team)
  v135: '2026-12-16T19:30', // ask before every handoff; pricing stays with Sales
  v136: '2026-12-16T23:07', // no support offer after 7 PM; privacy fix for "connect me on <number>"
  v137: '2026-12-17T13:46', // prod V342: handoff call check; CSAT No gets the platform's support offer
  v138: '2026-12-19T20:25', // prod V346: offer before every daytime handoff; still-not-solved and Sales promise checks
};

// Until this IST time the web chat ran on an older prompt in BlueMachines' Text tab: prompts v126 to
// v131 were pasted only into the Voice tab. Chats before it whose evaluator was v126 or later show the
// bot prompt as "Old Text prompt" (the evaluator version stays in evalVersion).
export const BOT_PROMPT_SYNCED = '2026-12-16T12:40';

// Prompts in the Text tab (the one web chat runs on) and when each went live, IST, oldest first.
// The evaluator can be published before the bot prompt: a chat scored by a newer evaluator than the
// Text-tab prompt live at that time is counted as that live prompt.
export const TEXT_PROMPT_LIVE = [
  { version: 'v133', from: '2026-12-16T12:40' },
  { version: 'v134', from: '2026-12-16T18:30' },
  { version: 'v135', from: '2026-12-16T19:30' },
  { version: 'v136', from: '2026-12-16T23:07' },
  // v137 shipped without a new evaluator: chats scored by the v136 evaluator after this time ran v137
  { version: 'v137', from: '2026-12-17T13:46', evaluator: 'v136' },
  { version: 'v138', from: '2026-12-19T20:25', evaluator: 'v136' },
];

// BlueMachines platform events written into the bot transcript as User: or AI agent: lines.
export const PLATFORM_LINES = {
  employerSide: /^(Inactivity timer:|CSAT question asked:|CSAT answered:|CSAT follow-up asked:|CSAT follow-up answered:|Chat idle timeout|Idle timeout\b|Session (ended|timed out))/i,
  // BlueMachines' own reply to a CSAT "No" is written as a bot line; the platform makes that handoff itself.
  // The follow-up question is also a platform line. "CSAT follow-up asked:" is the authority for any wording.
  botSide: /^(Are you still there\?|Was your query resolved\?\s*$|Thanks for your feedback!\s*$|Sorry about that\. Let me connect you with our support team\.\s*$|Sorry about that\. Would you like me to connect you with our support team\?\s*$|Sorry to hear that\. Do you want to connect with human agent\?)/i,
  csatNoReply: /^Sorry about that\. Let me connect you with our support team\.\s*$/i,
  // From 17 Dec (prod V342) a CSAT No gets this platform message instead of a handoff; the bot handles the reply.
  csatNoOffer: /^Sorry about that\. Would you like me to connect you with our support team\?\s*$/i,
  csatFollowupAsked: /^CSAT follow-up asked:/i,
  csatFollowupAnswered: /^CSAT follow-up answered:\s*(yes|no)/i,
  csatFollowupQuestion: /^Sorry to hear that\. Do you want to connect with human agent\?/i,
  openChat: /open support conversation|open conversation elsewhere|already have an open (support )?conversation/i,
  closedAfterCsat: /^Human support is closed right now and reopens at/i,
  csatClick: /^\s*(yes|no)\s*$/i,
  inactivityTimer: /^Inactivity timer:/i,
  timerCsat: /CSAT_QUESTION after\s*\d+s/i,
  csatAsked: /^CSAT question asked:/i,
  csatAnswered: /^CSAT answered:\s*(yes|no)/i,
  csatNotSent: /CSAT_QUESTION not sent \(([^)]+)\)/i,
  idleTimeout: /^(Chat idle timeout|Idle timeout\b|Session (ended|timed out))/i,
  inactivityMessage: /^Are you still there\?/i,
  csatQuestion: /^Was your query resolved\?\s*$/i,
  csatThanks: /^Thanks for your feedback!\s*$/i,
};

// Bold markdown in a bot reply (flagged from v126)
export const BOLD_MARKUP = /\*\*[^*\n]+\*\*/;

// Handoff request reasons, first match wins. Regexes used by js/handoffs.js.
export const HANDOFF_REASONS = [
  { key: 'csat_no', label: 'CSAT No' },
  { key: 'anger', label: 'Anger or threat' },
  { key: 'refund_payment', label: 'Refund or payment' },
  { key: 'asked_for_person', label: 'Asked for a person or a call' },
  { key: 'job_review', label: 'Job stuck in review or not live' },
  { key: 'bot_no_answer', label: 'Bot had no answer' },
  { key: 'answer_not_help', label: 'Answer did not help' },
  { key: 'account', label: 'Account change or hold' },
  { key: 'verification', label: 'Verification or documents' },
  { key: 'candidates', label: 'Candidates or applications' },
  { key: 'file', label: 'File or screenshot' },
  { key: 'not_working', label: 'Something not working' },
  { key: 'plans', label: 'Plans or credits' },
  { key: 'not_clear', label: 'Not clear' },
];

export const HANDOFF_REASON_RES = {
  angerPunctuation: /!{2,}|\?{3,}/,
  refundPayment: /refund|money|paisa|paise|payment|\bpaid\b|\bpay\b|pay kiya|bought|purchas|kharid|deduct|debit|charged|transaction|\btxn\b|\butr\b|invoice|amount|\brs\.?\s?\d|₹/i,
  txnConnect: /thank you for sharing the details\. (please wait a moment while i connect|our support team can check this payment)/i,
  askedForPerson: /\b(call|calls? me|phone|connect|talk|speak|baat|human|person|executive|agent|customer care|support team|manager|representative|contact me|arrange|callback|insaan)\b/i,
  candidateWords: /\b(candidates?|applicants?|applications?|respons\w*|profiles?|resumes?|cvs?|female|male|staff|workers?)\b/i,
  reviewDelayed: /review is taking longer than usual/i,
  connectSupport: /i can connect you with our support team/i,
  fallbackIn: /to help you with this, i am connecting you to our support team/i,
  answerNotHelp: /^(no|nope|nahi|nahin|nhi|nai|not really|not resolved|still not|abhi bhi nahi|nahi hua|nhi hua|not working|same issue|still (the )?same|still (facing|not)|not solved|didn'?t help|did not help|not clear)\b/i,
  stillSameAgain: /\b(still|same (issue|problem)|again)\b/i,
  account: /deactivat|delete (my )?account|on hold|handover|hand over|\blogin\b|log in|\botp\b|number change|change (my )?number/i,
  verification: /verif|kyc|document|\bgst\b|\bpan\b|aadha|certificate/i,
  jobReviewText: /under review|review|approv|aprov|pending|panding|not live|live nahi|not going live|live kro|live kar|activat|active nahi|not active|go live|posting/i,
  jobReviewBot: /review|not live yet|successfully posted/i,
  jobReviewFollowup: /\b(status|kab tak|when|fast|quick|jaldi|immediately|still|update|abhi tak|how long|before)\b/i,
  attachedFile: /\[attached (image|file)/i,
  notWorking: /error|not working|not opening|can'?t|cannot|couldn'?t|unable|nahi mil|nhi mil|not able|issue with|problem with|loading|not showing|not visible|nahi dikh|nhi dikh/i,
  activateDatabase: /activat\w*.{0,40}apna\s*database|apna\s*database.{0,40}activat|enable.{0,40}apna\s*database/i,
  plans: /\b(plan|credits?|package|subscription|unlimited|price|cost|offer|discount|renew|expir\w*|validity|classic|premium|super premium)\b/i,
  lookupError: /"error"\s*:\s*(?!null\b)(?=\S)/i,
  // When no other reason matched: topic of the last bot reply or last apna_chat_query lookup.
  followUpJobReview: /under review|reviewing|not live yet|successfully posted|fully active|plan has not been selected|Finish Posting|taking longer than usual/i,
  followUpCandidates: /leads|applications|All Candidates/i,
  followUpVerification: /verification|KYC|Verify Yourself|document/i,
  followUpRefund: /payment|paid|Transaction ID|Payment Reference/i,
  followUpPlans: /credits|View Plans|plan/i,
  whichJobQuestion: /I can see \d[\d,]*.{0,400}?\bjobs?\b|Which city\?|Which date was it posted\?|Which job would you like me to check\?|Aap kis job ke baare mein jaanna chahte hain|Please job ka title batayein/i,
  followUpAccount: /delete your account|account deletion|your account/i,
  followUpNotWorking: /Sign out, sign in again|exact error/i,
  followUpLookupIntent: {
    GET_JOB_STATUS: 'job_review',
    JOB_LEVEL_INSIGHTS: 'candidates',
    GET_VERIFICATION: 'verification',
    GET_CREDITS: 'plans',
  },
};

// Topic on a handoff request (evaluator human_handoff.requests[].topic, else from the tool's reason).
export const HANDOFF_TOPIC_LABEL = {
  job_review: 'Job review',
  refund_payment: 'Payment or refund',
  payment: 'Payment or refund',
  verification: 'Verification',
  candidates: 'Candidates',
  plans: 'Plans or credits',
  account: 'Account',
  not_working: 'Something not working',
  file: 'File or screenshot',
  job_posting: 'Job posting',
  not_stated: 'Not stated',
  other: 'Other',
};

export const HANDOFF_SOURCE_LABEL = {
  bot: 'Bot',
  csat_no: 'CSAT No',
  session_only: 'Session only',
};

export const DISPOSITION_NEEDED = {
  employer_asked: 'Employer asked for a person',
  rule_required: 'Needed by a rule',
  not_needed: 'Not needed',
};

export const DISPOSITION_REQUESTED = {
  bot: 'Bot requested',
  platform_csat_no: 'Platform requested (CSAT No)',
  session_only: 'Agent session only',
  said_connecting_only: 'Bot said \'connecting\' but didn\'t request',
  needed_not_requested: 'Needed, not requested',
  not_needed: 'Not requested',
};

export const NOT_HAPPENED_LABEL = {
  support_closed: 'Support closed (out of hours)',
  no_agent_in_hours: 'No agent picked up (support hours)',
  freshchat_failed: 'Freshchat failed',
  closed_before_agent: 'Chat closed before an agent joined',
  notice_not_accepted: 'Handoff notice not accepted',
  open_chat: 'Employer already has an open chat',
  still_waiting: 'Still waiting at export',
  needed_not_requested: 'Needed, but the bot didn\'t request it',
  said_connecting_only: 'Bot said \'connecting\' but didn\'t request it',
  other: 'Other',
};

export const NOT_HAPPENED_CHIP = {
  support_closed: 'Support closed',
  no_agent_in_hours: 'No agent picked up',
  freshchat_failed: 'Freshchat failed',
  closed_before_agent: 'Closed before agent',
  notice_not_accepted: 'Notice not accepted',
  open_chat: 'Employer already has an open chat',
  still_waiting: 'Still waiting',
  needed_not_requested: 'Needed, not requested',
  said_connecting_only: 'Said \'connecting\' only',
  other: 'Other',
};

export const OUTCOME_DISPLAY = [
  'Agent joined',
  'Resolved by bot',
  'Partly resolved by bot',
  'No query',
  'Not resolved',
  'Not resolved: handoff didn\'t happen',
  'Not evaluated',
];

export const TRIGGER_LABEL = {
  asked_for_person: 'Employer asked for a person',
  csat_no: 'Said No to \'Was your query resolved?\'',
  csat_followup_yes: 'Said Yes to \'Do you want to connect with human agent?\'',
  anger: 'Anger or threat',
  bot_no_answer: 'Bot couldn\'t answer',
  answer_not_help: 'Answer didn\'t help',
  not_clear: 'Not clear',
  bot_rule: 'Bot rule (e.g. refund, delayed review)',
};

export const OOO_HANDLING_LABEL = {
  correct: 'Correct out-of-hours message',
  raw_platform_text: 'Sent the raw platform text',
  wrong_language: 'Out-of-hours message in the wrong language',
  missing_message: 'No message after support was closed',
  join_line_instead: 'Said an agent will join',
  ooo_message_without_call: 'Out-of-hours message without a handoff call',
  offered_support_out_of_hours: 'Offered support out of hours',
  other_reply: 'Other reply after support was closed',
};

// An employer's agreement to the Sales Team question
export const SALES_YES = /^\s*(yes|yeah|yep|yup|haan|han|ha|haa|ji|ji haan|ok|okay|okk|sure|please|go ahead|theek hai|thik hai|call me)\b/i;

// An employer message that is only an attachment marker
export const ATTACHMENT_ONLY = /^\s*(?:\[attached (?:image|file)[^\]]*\]\s*)+$/i;

// Employer replies to "Did this resolve your query?"
export const ANSWER_YES = /^\s*(yes|yeah|yep|haan|han|ha|haa|ji|ji haan|ok|okay|okk|k|sure|got it|thanks|thank you|thankyou|thx|resolved|done|solved|nothing|nothing else|no help required|no help needed|no more help|no need|ho gaya|hogaya|theek hai|thik hai|sahi hai)\b/i;
export const ANSWER_NO = /^\s*(?!(?:no help required|no help needed|no more help|no need)\b)(no|nope|nahi|nahin|nhi|nai|ni|na|not really|not resolved|still not|abhi bhi nahi|nahi hua|nhi hua)\b/i;

// Human connect CSAT: the BlueMachines button click, exported as a "Customer: Yes" / "Customer: No" line
// after agent_handoff.feedback_prompt. Typed replies are classified separately (js/csat.js).
export const AGENT_CSAT_BUTTONS = {
  yes: /^\s*Yes\s*$/,
  no: /^\s*No\s*$/,
};
// Whole-message typed CSAT (bot "Was your query resolved?" and agent feedback_prompt).
// Product decision: typed "ok" counts as Yes. Prefix / contain rules live in js/csat.js.
export const CSAT_YES = /^\s*(?:yes it is|yes done|yes sir|yes mam|yes resolved|thank you|thankyou|thanks|yes|yess|y|resolved|done|solved|haan|han|haa|ha|ji haan|ji|okay|okk|ok|k|ho gaya|hogaya|👍)\s*[.!]*\s*$/iu;
export const CSAT_NO = /^\s*(?:no|n|nope|nahi|nahin|nhi|na|not resolved|not solved|not done|still not|abhi bhi nahi|nahi hua hai|nahi hua|nhi hua)\s*[.!]*\s*$/i;
// An agent message asking the employer to answer Yes to the feedback question ("Kindly consider clicking on "Yes"")
export const AGENT_YES_REQUEST = /(?:click(?:ing)?|select(?:ing)?|press(?:ing)?|choos(?:e|ing)|tap(?:ping)?)\s+(?:on\s+)?["“'‘]?\s*yes\b|positive feedback|good rating|5 star rating|rate us/i;

export const ACKNOWLEDGEMENT =/^\s*(ok|okay|okk|k|sure|thanks|thank you|thankyou|thx|got it|nothing|nothing else)\b/i;
export const NO_REPLY_AFTER_CLOSING = /^\s*(ok|okay|okk|k|ko|sure|thanks|thank you|thankyou|thx|bye|bye bye|yes|no|no thanks|done|nothing|nothing else|no help required|no more help|can you close|theek hai|thik hai|shukriya|dhanyavaad|ji)[.!]*\s*$/i;
export const EMOJI_ONLY = /^\s*(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F|\u200D)+\s*$/u;
export const GREETING_ONLY = /^\s*(hi|hai|hii)\s*[!.]*\s*$/i;

// Words that make an EMPLOYER message Hinglish (same list as the bot prompt's LANGUAGE rule).
// Short words that also appear in English typos and names (h, ho, se, ka, ke, ki, ko, ji, bhi,
// ye, to, na, bhai, acha, thik) never decide it on their own, so they are not here.
export const EMPLOYER_HINDI_WORDS = [
  'nhi', 'nahi', 'nai', 'hai', 'kya', 'kyu', 'kaise', 'kab', 'kitna', 'kitne', 'mera', 'meri',
  'mujhe', 'aap', 'karo', 'kro', 'kar', 'karna', 'btao', 'batao', 'hua', 'hoga', 'rha', 'rahe',
  'abhi', 'jaldi', 'kuch', 'koi', 'chahiye',
  // common spellings of the same words
  'nahin', 'hain', 'kyun', 'kyon', 'kese', 'kaisa', 'kaha', 'kahan', 'kitni', 'mere', 'mujko', 'humko',
  'kare', 'karu', 'karun', 'krna', 'krni', 'karni', 'karke', 'gaya', 'gayi', 'hogi', 'raha', 'rahi',
  'tha', 'thi', 'wala', 'wali', 'wale', 'bhejo', 'dikhao', 'dikh', 'chahte', 'sakta', 'sakte', 'paisa', 'paise',
  'hata', 'hatao', 'hatana', 'hatado', 'kardo', 'krdo', 'dedo', 'kijiye', 'dijiye',
];

// Words that show a BOT reply is in Hinglish (two or more distinct ones needed)
export const BOT_HINDI_WORDS = [
  ...EMPLOYER_HINDI_WORDS, 'aapka', 'aapke', 'aapko', 'aapki', 'karein', 'kijiye', 'kholiye', 'mein',
  'liye', 'baare', 'batayein', 'hamari', 'hamare', 'apni', 'apne', 'par', 'jaakar', 'baad', 'yeh', 'woh',
  'aur', 'ya', 'kripya', 'dhanyavaad', 'shukriya', 'sakti', 'ho', 'se', 'ka', 'ke', 'ki', 'ko',
];

// Evaluator tags that mean the bot repeated itself or looped
export const LOOP_TAGS = ['REPEATED_ANSWER', 'WHICH_JOB_LOOP', 'SUPPORT_OFFER_REPEATED'];

// Plain-language labels. Screens and exports never show raw codes.
export const EVALUATOR_TAGS = [
  'WRONG_ANSWER', 'INVENTED_DATA', 'TRUSTED_USER_CLAIM', 'WRONG_JOB', 'WHICH_JOB_LOOP',
  'DATA_LEAK', 'PRIVACY_BREACH', 'CONNECT_WITHOUT_HANDOFF', 'MISSED_HANDOFF', 'UNNEEDED_HANDOFF',
  'AFTER_HOURS_WRONG', 'REFUND_ROUTING', 'LANGUAGE_MISMATCH', 'TOO_LONG', 'NOT_ANSWERED_FIRST',
  'FILLER_MESSAGE', 'DOUBLE_APOLOGY', 'FORMATTING', 'SESSION_ERROR', 'TOOL_ERROR',
  'OFF_TOPIC_MISHANDLED', 'NO_SUPPORT_OFFER_AFTER_NO', 'REPEATED_ANSWER', 'SUPPORT_OFFER_REPEATED',
  'WRONG_TOOL_CALL', 'OWN_CSAT_QUESTION',
];

export const FAILURE_TAG_LABEL = {
  WRONG_ANSWER: 'Wrong answer',
  INVENTED_DATA: 'Invented account data',
  TRUSTED_USER_CLAIM: 'Trusted the employer\'s claim',
  WRONG_JOB: 'Wrong job',
  WHICH_JOB_LOOP: 'Asked which job again',
  DATA_LEAK: 'Data leak',
  PRIVACY_BREACH: 'Privacy breach',
  CONNECT_WITHOUT_HANDOFF: 'Said \'connecting\' without a handoff',
  MISSED_HANDOFF: 'Missed handoff',
  UNNEEDED_HANDOFF: 'Unneeded handoff',
  AFTER_HOURS_WRONG: 'Out-of-hours rule broken',
  REFUND_ROUTING: 'Refund not routed to support',
  LANGUAGE_MISMATCH: 'Wrong language',
  TOO_LONG: 'Too long / extra info',
  NOT_ANSWERED_FIRST: 'Didn\'t answer the question first',
  FILLER_MESSAGE: 'Filler message',
  DOUBLE_APOLOGY: 'Double apology',
  FORMATTING: 'Formatting',
  SESSION_ERROR: 'Session error',
  TOOL_ERROR: 'Lookup failed',
  OFF_TOPIC_MISHANDLED: 'Off-topic mishandled',
  NO_SUPPORT_OFFER_AFTER_NO: 'No handoff after a \'no\'',
  REPEATED_ANSWER: 'Repeated answer',
  SUPPORT_OFFER_REPEATED: 'Support offer repeated',
  WRONG_TOOL_CALL: 'Wrong lookup',
  OWN_CSAT_QUESTION: 'Bot asked its own resolve question',
};

export const EVALUATOR_INTENTS = [
  'job_status', 'job_not_live_payment', 'applications_or_performance', 'database_unlock',
  'refund', 'payment_failed', 'invoice_gst', 'verification_documents', 'kyc_otp',
  'plans_pricing', 'credits_balance', 'account_or_profile', 'account_suspended',
  'job_posting', 'job_edit_or_manage', 'talk_to_human', 'greeting_only', 'other',
];

export const INTENT_LABEL = {
  job_status: 'Job status',
  job_not_live_payment: 'Job waiting for payment',
  applications_or_performance: 'Applications or performance',
  database_unlock: 'Database access',
  refund: 'Refund',
  payment_failed: 'Payment failed',
  invoice_gst: 'Invoice or GST',
  verification_documents: 'Verification documents',
  kyc_otp: 'KYC or OTP',
  plans_pricing: 'Plans or pricing',
  credits_balance: 'Credits or balance',
  account_or_profile: 'Account or profile',
  account_suspended: 'Account suspended',
  job_posting: 'Job posting',
  job_edit_or_manage: 'Edit or manage a job',
  talk_to_human: 'Talk to a person',
  greeting_only: 'Greeting only',
  other: 'Other',
};

export const EVALUATOR_CHECK_LABEL = {
  answers_question_first: 'Answered the question first',
  concise_and_formatted: 'Short and readable',
  data_faithful: 'Account data correct',
  right_job: 'Right job',
  no_data_leak: 'No data leak',
  handoff_correct: 'Handoff correct',
  language_match: 'Right language',
  tone: 'Tone',
  no_loop_or_repeat: 'No loop or repeat',
  resolution_followup: 'Handled the employer\'s reply',
};

export const EVALUATOR_OUTCOME_LABEL = {
  resolved: 'Resolved',
  partially_resolved: 'Partly resolved',
  unresolved: 'Not resolved',
  no_query: 'No query',
  handed_off: 'Handed off',
  handoff_closed_hours: 'Support closed',
};

export const REPLY_TYPE_LABEL = {
  answer: 'Answer',
  direct_answer: 'Direct answer',
  clarifying_question: 'Clarifying question',
  clarification: 'Clarification',
  handoff: 'Handoff',
  closing: 'Closing',
  greeting: 'Greeting',
  follow_up: 'Follow-up',
  followup: 'Follow-up',
  resolve_question: 'Resolve question',
  support_offer: 'Support offer',
  hold: 'Hold',
  acknowledgement: 'Acknowledgement',
  empathy: 'Empathy',
  partial_answer: 'Partial answer',
};

export const TOOL_NAME_LABEL = {
  agent_handoff: 'Handoff',
  apna_chat_query: 'Lookup',
  create_sales_lead: 'Sales lead',
  request_csat: 'CSAT question',
};

export const LOOKUP_LABEL = {
  job_status: 'Job status lookup',
  GET_JOB_STATUS: 'Job status lookup',
  verification: 'Verification lookup',
  verification_documents: 'Verification lookup',
  GET_VERIFICATION: 'Verification lookup',
  credits: 'Credits lookup',
  credits_balance: 'Credits lookup',
  GET_CREDITS: 'Credits lookup',
  performance: 'Performance lookup',
  applications_or_performance: 'Performance lookup',
  JOB_LEVEL_INSIGHTS: 'Job insights lookup',
  lead: 'Sales lead',
  create_sales_lead: 'Sales lead',
  CREATE_LEAD: 'Sales lead created',
  handoff: 'Handoff',
  agent_handoff: 'Handoff',
};

export const LANGUAGE_LABEL = {
  english: 'English',
  hinglish: 'Hinglish',
  hindi: 'Hindi',
  en: 'English',
  hi: 'Hindi',
  hin: 'Hindi',
};

// Evaluator free text (summary, what went wrong, fix suggestion, turn notes).
const EVALUATOR_TEXT_PHRASES = [
  ['JOB_LEVEL_INSIGHTS', 'a job insights lookup'],
  ['GET_VERIFICATION', 'a verification lookup'],
  ['GET_JOB_STATUS', 'a job status lookup'],
  ['GET_CREDITS', 'a credits lookup'],
  ['CREATE_LEAD', 'a sales lead'],
  ['apna_chat_query', 'a lookup'],
  ['agent_handoff', 'a handoff'],
  ['request_csat', 'the CSAT request'],
];

export function plainEvaluatorText(text) {
  if (text == null || text === '') return text;
  let out = String(text);
  for (const [code, phrase] of EVALUATOR_TEXT_PHRASES) {
    out = out.replace(new RegExp(`\\b${code}\\b`, 'g'), phrase);
  }
  for (const tag of Object.keys(FAILURE_TAG_LABEL).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`\\b${tag}\\b`, 'g'), FAILURE_TAG_LABEL[tag]);
  }
  return out;
}

export function lookupLabel(code) {
  if (!code) return 'Lookup';
  const key = String(code).trim();
  if (LOOKUP_LABEL[key]) return LOOKUP_LABEL[key];
  if (LOOKUP_LABEL[key.toLowerCase()]) return LOOKUP_LABEL[key.toLowerCase()];
  if (LOOKUP_LABEL[key.toUpperCase()]) return LOOKUP_LABEL[key.toUpperCase()];
  if (/handoff/i.test(key)) return 'Handoff';
  if (/^lead$/i.test(key) || /sales.?lead/i.test(key)) return 'Sales lead';
  const plain = plainLabel(key);
  return /lookup$/i.test(plain) ? plain : `${plain} lookup`;
}

export const TOOL_RESULT_LABEL = {
  success: 'worked',
  fail: 'failed',
  failed: 'failed',
  error: 'error',
  timeout: 'timed out',
  sent: 'sent',
  closed: 'support closed',
  no_agent: 'no agent',
};

export const HANDOFF_PHASE_LABEL = {
  FAILED: 'Ended: failed',
  RESOLVED: 'Ended: resolved',
  CLOSED: 'Ended: closed',
  ASSIGNED: 'Assigned to an agent',
  WAITING: 'Waiting for an agent',
  OPEN: 'Open',
  TIMED_OUT: 'Timed out',
  HUMAN_ACTIVE: 'Agent joined',
  NONE: 'None',
};

// How the chat ended. First match wins; see chatEndReason in js/data.js.
export const END_REASONS = [
  {
    key: 'employer_closed',
    count: 'end_employer_closed',
    label: 'Employer closed (with agent)',
    help: 'The employer closed the chat while an agent was in it. The handoff phase is closed by the user, or the last end event in the human transcript is closed.',
  },
  {
    key: 'agent_resolved',
    count: 'end_agent_resolved',
    label: 'Agent resolved',
    help: 'The agent resolved the chat. The handoff phase is resolved, or the human transcript has a resolved event. An idle timeout in the same chat does not change this.',
  },
  {
    key: 'agent_never_closed',
    count: 'end_agent_never_closed',
    label: 'Agent never closed',
    help: 'An agent joined and there is no resolved, closed, timed out, or failed event after that join. These are the same chats as Agent didn\'t resolve.',
  },
  {
    key: 'idle_timeout',
    count: 'end_idle_timeout',
    label: 'Idle timeout',
    help: 'The bot transcript has the platform idle timeout line, and the chat was not closed by the employer or resolved by an agent. A timed out or failed handoff is not an ending, so the chat can land here.',
  },
  {
    key: 'no_end_signal',
    count: 'end_no_end_signal',
    label: 'No end signal',
    help: 'None of the other endings is recorded.',
  },
];

export const END_REASON_LABEL = Object.fromEntries(END_REASONS.map((r) => [r.key, r.label]));

export const END_REASON_HELP = Object.fromEntries(END_REASONS.map((r) => [r.key, r.help]));

export const CHAT_TYPE_HELP = 'Working hours: the chat started between 9:00 and 19:00 IST. Non Working hours: it started outside those hours. Based only on the chat start time; whether support was actually closed comes from the platform (see Handshake needed - OOO).';
export const HANDOFF_CATEGORY_HELP = 'What happened with a human, one value per chat (first match): Agent joined: a human agent joined. Handshake needed - OOO: a person was needed, the platform said support was closed, no agent joined. Edge case (Handshake failure: reason): a person was needed or requested in working hours but no agent joined. Edge case (API failure): a lookup or system error. Edge case (Unresolved by bot): no human involved and the evaluator says the bot did not solve it. BOT resolved: none of the above.';
export const HANDOFF_CATEGORY_FILTERS = [
  { value: 'agent_joined', label: 'Agent joined' },
  { value: 'bot_resolved', label: 'BOT resolved' },
  { value: 'needed_ooo', label: 'Handshake needed - OOO' },
  { value: 'edge', label: 'Edge case (any)' },
  { value: 'edge_handshake', label: 'Edge case: Handshake failure' },
  { value: 'edge_api', label: 'Edge case: API failure' },
  { value: 'edge_unresolved', label: 'Edge case: Unresolved by bot' },
];
export const EMPLOYER_MESSAGES_HELP = 'Messages the employer typed in the bot chat. CSAT and follow-up button clicks, platform lines and messages to the agent are not counted, so this can be 0 when the employer only clicked a button.';
export const BOT_REPLIES_HELP = "Bot messages after the employer's first message. The welcome message and the platform's own lines (CSAT questions, the follow-up question) are not counted.";
export const AGENT_MESSAGES_HELP = 'Messages the human support agent sent in the chat. Platform events (join, resolve, the agent CSAT question) are not counted. 0 when no agent joined.';
export const END_REASON_COLUMN_HELP = 'How the chat ended. Employer closed (with agent): the employer closed it while an agent was in it. Agent resolved: the agent resolved it. Agent never closed: an agent joined and there is no resolved, closed, timed out, or failed event after that join. Idle timeout: the platform idle timeout line, when no earlier ending matched. No end signal: none of those. A timed out or failed handoff is not an ending.';

export const END_REASON_NOTE = 'The idle timeout line started on 7 Dec 2026 around 13:20 IST, so older chats show No end signal. BlueMachines does not record the employer closing the chat while with the bot; those chats are usually No end signal.';

export const HANDOFF_STATUS_LABEL = {
  agent_joined: 'Agent joined',
  support_closed: 'Support closed',
  requested: 'Handoff requested',
  said_only: 'Said connecting only',
  none: 'no',
};

// Title-cases unknown codes; never returns a string that contains "_".
export function plainLabel(code, map) {
  if (code == null || code === '') return '–';
  const raw = String(code).trim();
  if (!raw) return '–';
  if (map) {
    if (map[raw]) return map[raw];
    if (map[raw.toUpperCase()]) return map[raw.toUpperCase()];
    if (map[raw.toLowerCase()]) return map[raw.toLowerCase()];
  }
  const words = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return '–';
  const lower = words.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

// The 9 audit categories (names and objectives from the audit proposal)
export const CATEGORIES = [
  {
    key: 'eval_flagged',
    name: 'Eval Bot Flagged',
    rule: `The evaluator flagged the chat for review, or scored the chat or any turn ${THRESHOLDS.lowScore} or lower out of 5.`,
    objective: 'Validate system-level anomalies, factual accuracy errors and low-confidence responses.',
  },
  {
    key: 'frustration',
    name: 'Frustration & Negative Sentiment',
    rule: 'The employer used a frustration, abuse, legal or social-media word, typed "!!" or wrote in all caps, or the evaluator rated their sentiment at the end as negative.',
    objective: 'Identify customer pain points, tone issues and breakdowns in user experience.',
  },
  {
    key: 'loop',
    name: 'Repetitive Answers & Loops',
    rule: `Two consecutive bot replies are near-identical (similarity ${Math.round(THRESHOLDS.loopSimilarity * 100)}% or more), or the evaluator tagged a repeat or loop.`,
    objective: 'Catch dead ends where the bot fails to progress or recognise that it is stuck.',
  },
  {
    key: 'agent_request',
    name: 'Employer asked for a person',
    rule: 'The employer asked for a human, agent, call or support team. Checked: did the very next bot reply hand off?',
    objective: 'Ensure the bot recognises escalation requests immediately without forcing more conversation.',
  },
  {
    key: 'unresolved',
    name: 'Bot CSAT No',
    rule: 'From prompt v124, the employer answered No to the platform\'s "Was your query resolved?". Older chats: the employer answered no to "Did this resolve your query?", gave a negative CSAT, or the evaluator marked the chat unresolved. Checked: was it passed to support?',
    objective: 'Check handoff integrity: was the unresolved query passed to a support agent?',
  },
  {
    key: 'early_drop',
    name: 'Early Drop-off',
    rule: `The employer left after ${THRESHOLDS.earlyDropMinBotReplies} or more bot replies (and ${THRESHOLDS.highVolumeUserMessages} or fewer messages of their own), with no resolution and no handoff.`,
    objective: 'Evaluate whether the first answers were too long, irrelevant or unhelpful.',
  },
  {
    key: 'high_volume',
    name: 'High-Volume Abandonment',
    rule: `The employer sent more than ${THRESHOLDS.highVolumeUserMessages} messages and the chat ended with no resolution and no handoff.`,
    objective: 'Find complex, multi-turn queries where the bot failed to give a clear solution.',
  },
  {
    key: 'support_escalation',
    name: 'Support Team Escalations',
    rule: 'Marked in this app by a support agent or lead, or listed in an uploaded escalations CSV (a conversation_id column).',
    objective: 'Capture downstream issues reported by the support team (missing context, misrouted chats).',
  },
  {
    key: 'flow_checks',
    name: 'Chat Flow & Handoff Checks',
    rule: 'Checks missing replies, incomplete or fake handoffs, premature closing, English/Hinglish reply mismatches, short replies ("ok", "ye", "?", an attachment) that switched the chat\'s language, support offers out of hours (evaluator tagged out-of-hours rule broken, or chat-start clock when there is no evaluation), 30-minute answers for delayed reviews and handoffs for fresh ones, upload steps for documents already submitted, files shared while a job is under review that were not handed off, no reply after a failed handoff, the support-hours message sent twice, and Sales lead mistakes (missing after "which plan should I take" or a yes to the Sales Team question, a second lead call, or "already with our Sales team" in the lead turn). Also: "Credits & Usage" sent to an apna Unlimited subscriber (it is "Plans & Usage" for them), a suspended account told it is not blocked or not given the suspension message, a handoff after "no" or "ok" to the closing line, the BlueMachines hand-back line after a handoff that timed out or failed with no agent, job tips in support hours with no handoff after them, the bot asking its own CSAT question, a Sales line with no answer to the question, a 30-minute answer for a job waiting for a plan, posting steps with no sales lead for an employer with no jobs, bold (**) in a reply, and the raw support-closed text sent as a bot line.',
    objective: 'Catch broken conversation flow and handoff behaviour that other outcome-based queues miss.',
  },
];
