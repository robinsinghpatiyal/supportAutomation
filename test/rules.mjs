import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const syntax = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'syntax.mjs')], { stdio: 'inherit' });
if (syntax.status !== 0) process.exit(syntax.status ?? 1);

const { default: assert } = await import('node:assert/strict');
const { parseBlueMachinesExport, mergeConversations, normalize, chatEndedPhrase } = await import('../js/data.js');
const { runAudit, employerIsHinglish } = await import('../js/audit.js');
const {
  ANSWER_NO, TEST_USER_IDS, BOT_LINES, EVALUATOR_TAGS, EVALUATOR_INTENTS,
  FAILURE_TAG_LABEL, INTENT_LABEL, EVALUATOR_CHECK_LABEL, CATEGORIES,
  lookupLabel, LANGUAGE_LABEL, plainLabel, plainEvaluatorText, ATTACHMENT_ONLY, END_REASON_LABEL,
  TRIGGER_LABEL, NOT_HAPPENED_LABEL,
} = await import('../js/config.js');
const { agentSummary, csatCounts, csatDaily, csatShareLabel } = await import('../js/agents.js');
const { classifyTypedCsat, csatDisplay, matchesCsatFilter } = await import('../js/csat.js');
const { summarize, METRICS, botQuality } = await import('../js/metrics.js');
const { dashboardKpis, DASHBOARD_FIELDS, DASHBOARD_GROUPS, reportRows, reportIdentityErrors, reportCategory } = await import('../js/report.js');
const { handoffRequests, outcomeLabel } = await import('../js/handoffs.js');
const { agentCsatReason, cleanTranscript, displayPlatformLine, auditRows, AUDIT_HEADERS, botCsatReason, botCsatReviewTip } = await import('../js/exports.js');
const {
  setReview, getReview, importReviews, auditorFields, matchesView, allReviews,
  REVIEW_RESULTS, REVIEW_OWNERS,
} = await import('../js/reviews.js');

const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
let sequence = 0;

function toolBlock(output, latencyMs = 100000) {
  const details = { 'Tool name': 'agent_handoff', 'Tool input': '{}' };
  if (output !== undefined) details.Output = output;
  return `[Tool: agent_handoff]\n${JSON.stringify({ details, metrics: [`Latency: ${latencyMs}ms`] })}`;
}

function queryBlock(intent, text, output = '{}') {
  const details = { 'Tool name': 'apna_chat_query', 'Tool input': JSON.stringify([{ body: { intent, message: { text } } }]), Output: output };
  return `[Tool: apna_chat_query]\n${JSON.stringify({ details, metrics: ['Latency: 300ms'] })}`;
}

function transcript(parts, variables = {}) {
  const inputVariables = JSON.stringify(variables);
  return [
    '=== TRANSCRIPT ===',
    '[Variables]',
    JSON.stringify({ details: { 'Input Variables': inputVariables } }),
    ...parts,
  ].join('\n');
}

function csatBlock() {
  const details = { 'Tool name': 'request_csat', 'Tool input': '{}', Output: '' };
  return `[Tool: request_csat]\n${JSON.stringify({ details, metrics: ['Latency: 50ms'] })}`;
}

function exportRecords({
  parts, humanTranscript = '', variables = {}, externalUserId = '9000000000',
  agentName = 'Apna Expert', interactionEnvironment = 'LIVE', evaluationTurns = null,
  interactionDate = '2026-10-15T06:00:00.000Z', handoffAgentName = '', id = null,
  evalVersion = null, summary = '', whatWentWrong = '', fixSuggestion = '',
  handoffPhase = '', statusType = '',
}) {
  sequence++;
  const hasEval = !!(evaluationTurns || evalVersion || summary || whatWentWrong || fixSuggestion);
  const headers = [
    'conversationId', 'interactionDate', 'userDisplayName', 'externalUserId',
    'agentName', 'interactionEnvironment', 'callAnalysisStatus', 'humanTranscript', 'transcript',
    'evaluation.eval_version', 'evaluation.turn_by_turn', 'handoffAgentName',
    'evaluation.summary', 'evaluation.what_went_wrong', 'evaluation.fix_suggestion',
    'handoffPhase', 'statusType',
  ];
  const row = [
    id || `synthetic-${sequence}`, interactionDate, 'Synthetic employer', externalUserId,
    agentName, interactionEnvironment, hasEval ? 'OK' : 'PENDING', humanTranscript, transcript(parts, variables),
    evalVersion || (evaluationTurns || hasEval ? 'synthetic-v1' : ''), evaluationTurns ? JSON.stringify(evaluationTurns) : '', handoffAgentName,
    summary, whatWentWrong, fixSuggestion,
    handoffPhase, statusType,
  ];
  const csv = `${headers.map(csvCell).join(',')}\n${row.map(csvCell).join(',')}\n`;
  return parseBlueMachinesExport(csv);
}

function makeChat(options) {
  const { conversations } = mergeConversations([], exportRecords(options));
  runAudit(conversations);
  return conversations[0];
}

const noOutput = makeChat({
  parts: ['User: I need a human agent', toolBlock(undefined, 100000)],
});
assert.equal(noOutput.handoffStatus, 'requested');
assert.match(noOutput.handoffDetail, /No result/i);
assert.equal(noOutput.handoffWaitSeconds, 100);
assert.equal(noOutput.audit.flow_checks.alert, 'No reply after the handoff call');

const supportOffer = makeChat({
  parts: [
    'User: I need help with my account',
    'AI agent: If you prefer, I can connect you with our support team instead. Would you like that?',
  ],
});
assert.equal(supportOffer.handoffStatus, 'none');
assert.doesNotMatch(supportOffer.audit.flow_checks?.reasons.join(' ') || '', /Connect line without a real handoff/);

const unreachable = makeChat({
  parts: ['User: connect me to support', toolBlock('Human support could not be reached.')],
});
assert.equal(unreachable.handoffStatus, 'requested');
assert.equal(unreachable.handoffDetail, 'Support could not be reached');

const closed = makeChat({
  parts: ['User: connect me to support', toolBlock('Human support is closed right now and reopens at 9:00 AM')],
});
assert.equal(closed.handoffStatus, 'support_closed');

const joined = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: [
    '[2026-10-15T06:01:00.000Z] agent_handoff.requested',
    '[2026-10-15T06:01:02.000Z] agent_handoff.human_active',
    '[2026-10-15T06:01:03.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
assert.equal(joined.handoffStatus, 'agent_joined');

const testId = [...TEST_USER_IDS][0];
const internal = makeChat({
  parts: ['User: hello', 'AI agent: Hello!'],
  variables: { apnaEmployerId: testId, employerId: 'employer-synthetic', apnaSupportPage: 'help' },
  externalUserId: '9111111111',
});
assert.equal(internal.apnaEmployerId, testId);
assert.equal(internal.phoneNumber, '9111111111');
assert.equal(internal.isTest, true);

const testAgent = makeChat({
  parts: ['User: hello', 'AI agent: Hello!'],
  agentName: '[TEST ]Apna Expert Copy',
});
assert.equal(testAgent.isTest, true);

const nonLive = makeChat({
  parts: ['User: hello', 'AI agent: Hello!'],
  interactionEnvironment: 'STAGING',
});
assert.equal(nonLive.isTest, true);

const noThenQuestion = makeChat({
  parts: [
    'AI agent: Did this resolve your query?',
    'User: no',
    'User: I still need help with my job post',
  ],
});
assert.equal(noThenQuestion.audit.unresolved.alert, 'No reply to the no');
assert.match(noThenQuestion.audit.flow_checks.reasons.join(' '), /No reply/);

const laterRefundHandoff = makeChat({
  parts: [
    'AI agent: Did this resolve your query?',
    'User: no',
    'User: What are database credits?',
    'AI agent: Database credits let you unlock candidate profiles.',
    'User: I want a refund of my credits',
    toolBlock(undefined, 100000),
  ],
});
assert.equal(laterRefundHandoff.audit.unresolved.alert, 'No reply to the no');
assert.match(laterRefundHandoff.audit.unresolved.reasons.join(' '), /No reply to the no/);
assert.doesNotMatch(laterRefundHandoff.audit.unresolved.reasons.join(' '), /Passed to support/);

const rawCallOverridesEvaluator = makeChat({
  parts: [
    'AI agent: Did this resolve your query?',
    'User: no',
    'User: What are database credits?',
    'AI agent: Database credits let you unlock candidate profiles.',
    'User: I want a refund of my credits',
    toolBlock(undefined, 100000),
  ],
  evaluationTurns: [
    { turn: 1, user_input: 'no', bot_output: null, tool_calls: [{ tool: 'agent_handoff' }] },
    { turn: 2, user_input: 'What are database credits?', bot_output: 'Database credits let you unlock candidate profiles.', tool_calls: [] },
    { turn: 3, user_input: 'I want a refund of my credits', bot_output: null, tool_calls: [{ tool: 'agent_handoff' }] },
  ],
});
assert.equal(rawCallOverridesEvaluator.audit.unresolved.alert, 'No reply to the no');
assert.doesNotMatch(rawCallOverridesEvaluator.audit.unresolved.reasons.join(' '), /Passed to support/);
assert.equal(rawCallOverridesEvaluator.audit.flow_checks.reasons
  .filter((reason) => reason.startsWith('No reply after the handoff call')).length, 1);

const acceptedAfterClosing = makeChat({
  parts: [
    'AI agent: Thank you for choosing Apna! Have a great day.',
    'User: no help required',
  ],
});
assert.equal(ANSWER_NO.test('no help required'), false);
assert.equal(acceptedAfterClosing.audit.frustration, undefined);
assert.equal(acceptedAfterClosing.audit.flow_checks, undefined);
assert.equal(acceptedAfterClosing.resolveAnswers.some((answer) => answer.answer === 'no'), false);

const acknowledgementsAfterClosing = makeChat({
  parts: [
    'AI agent: Thank you for choosing Apna! Have a great day.',
    'User: ok',
    'User: thanks',
  ],
});
assert.doesNotMatch(acknowledgementsAfterClosing.audit.flow_checks?.reasons.join(' ') || '', /No reply/);

const duplicateClosing = makeChat({
  parts: [
    'AI agent: Thank you for choosing Apna! Have a great day.',
    'User: nothing else',
    'AI agent: Thank you for choosing Apna! Have a great day.',
    'User: nothing else',
    'AI agent: Thank you for choosing Apna! Have a great day.',
  ],
});
assert.match(duplicateClosing.audit.loop.reasons.join(' '), /Closing line sent again/);
assert.match(duplicateClosing.audit.loop.reasons.join(' '), /\(x2\)/);
assert.doesNotMatch(duplicateClosing.audit.flow_checks?.reasons.join(' ') || '', /Closed without asking/);

const closedWithoutAsking = makeChat({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: ok',
    'AI agent: Thank you for choosing Apna! Have a great day.',
  ],
});
assert.match(closedWithoutAsking.audit.flow_checks.reasons.join(' '), /Closed without asking/);

const languageMismatch = makeChat({
  parts: [
    'User: Cen you active me job post',
    'AI agent: Aap kis job ke baare mein jaanna chahte hain? Please job ka title batayein.',
  ],
});
assert.match(languageMismatch.audit.flow_checks.reasons.join(' '), /English message answered in Hinglish/);

// Short words such as "ji" or "h" do not make a message Hinglish
const tinyHindiWord = makeChat({
  parts: [
    'User: ok ji please check my job',
    'AI agent: Which job would you like me to check? Please share the job title.',
  ],
});
assert.doesNotMatch(tinyHindiWord.audit.flow_checks?.reasons.join(' ') || '', /answered in/);

// Devanagari makes a message Hinglish
const devanagari = makeChat({
  parts: [
    'User: Apna app खोला उसके bad kya karna hai',
    'AI agent: Open your profile and click View Profile.',
  ],
});
assert.match(devanagari.audit.flow_checks.reasons.join(' '), /Hinglish message answered in English/);

// A short reply keeps the language of the previous bot reply
const shortSwitch = makeChat({
  parts: [
    'User: why is my job not live',
    'AI agent: Your job is not live yet because a plan has not been selected for it.\n\nDid this resolve your query?',
    'User: ye',
    'AI agent: Apna chunne ke liye dhanyavaad! Aapka din shubh ho. Aur kisi madad ki zarurat ho to batayein.',
  ],
});
assert.match(shortSwitch.audit.flow_checks.reasons.join(' '), /Short reply switched the language to Hinglish/);

// The Hinglish resolve question on its own is Hinglish; an English answer ending with it is mixed
const resolveOnly = makeChat({
  parts: [
    'User: free job post krni h',
    'AI agent: Free job post ki suvidha nahi hai, aap View Plans se plan kharid sakte hain.',
    'User: ok tnkuu',
    'AI agent: Kya isse aapki query solve hui?',
  ],
});
assert.doesNotMatch(resolveOnly.audit.flow_checks?.reasons.join(' ') || '', /Short reply|answered in/);
const mixed = makeChat({
  parts: [
    'User: can we post work from home jobs on the monthly plan',
    'AI agent: Work From Home jobs are not supported on apna Unlimited.\n\nKya isse aapki query solve hui?',
  ],
});
assert.match(mixed.audit.flow_checks.reasons.join(' '), /mixed in one reply/);

// After "please speak in hindi", replies stay in Hinglish
const hindiRequested = makeChat({
  parts: [
    'User: please speak in hindi',
    'AI agent: Zaroor! Bataiye, aaj main aapki kya madad karun?',
    'User: why is my job not live',
    'AI agent: Aapki job abhi live nahi hai kyunki plan select nahi hua hai.',
  ],
});
assert.doesNotMatch(hindiRequested.audit.flow_checks?.reasons.join(' ') || '', /answered in/);

// BlueMachines' handback message is not graded as a bot reply
const handback = makeChat({
  parts: [
    'User: Sir ji mere se buy mistek premium job post ho gai hai',
    'AI agent: Hope the support team has resolved your queries. I can continue to help you from here',
  ],
});
assert.doesNotMatch(handback.audit.flow_checks?.reasons.join(' ') || '', /answered in/);

// A call about plans that gets a Sales lead is not a missed handoff
const salesCall = makeChat({
  parts: [
    'User: please call me about the plans',
    'AI agent: Thank you! Our sales team will reach out to you within 24 hours.',
  ],
});
assert.match(salesCall.audit.agent_request.reasons.join(' '), /Sent to the Sales team/);
assert.equal(salesCall.audit.agent_request.alert, null);

// The failed-handoff line may repeat without counting as a loop
const failedTwice = makeChat({
  parts: [
    'User: connect me to an agent',
    toolBlock('Human support could not be reached', 1000),
    "AI agent: Sorry, I couldn't connect you to our support team right now. Please email us at employersupport@apna.co and the team will get back to you.",
    'User: connect me to an agent please',
    toolBlock('Human support could not be reached', 1000),
    "AI agent: Sorry, I couldn't connect you to our support team right now. Please email us at employersupport@apna.co and the team will get back to you.",
  ],
});
assert.equal(failedTwice.audit.loop, undefined);

// "Which plan should I take" must make the Sales lead in the same turn
const PLAN_ANSWER = 'AI agent: The right plan depends on your hiring needs.\n\nIf you hire regularly, our apna Unlimited subscription is a good fit.\n\nWould you like me to connect you with our Sales Team to find the best plan for your requirement?';
const whichPlanNoLead = makeChat({
  parts: ['User: which plan should I take', queryBlock('GET_CREDITS', 'which plan should I take'), PLAN_ANSWER],
});
assert.match(whichPlanNoLead.audit.flow_checks.reasons.join(' '), /Which-plan answer with no Sales lead/);
assert.equal(whichPlanNoLead.audit.flow_checks.alert, 'Sales lead missing');
const whichPlanLead = makeChat({
  parts: ['User: which plan should I take', queryBlock('CREATE_LEAD', 'which plan should I take'), PLAN_ANSWER],
});
assert.doesNotMatch(whichPlanLead.audit.flow_checks?.reasons.join(' ') || '', /Sales lead/);

// A yes to the Sales Team question needs a lead, unless one was made earlier in the chat
const yesNoLead = makeChat({
  parts: [
    'User: how many credits do I have',
    queryBlock('GET_CREDITS', 'how many credits do I have'),
    'AI agent: You have 0 job posting credits and 0 database credits.\n\nYou can buy plans under View Plans on your dashboard. Would you like me to connect you with our Sales Team for custom packages or current discounts?',
    'User: yes',
    'AI agent: Thank you! Our sales team will reach out to you within 24 hours.',
  ],
});
assert.match(yesNoLead.audit.flow_checks.reasons.join(' '), /Yes to the Sales offer, but no lead was created/);
const yesAfterLead = makeChat({
  parts: ['User: which plan should I take', queryBlock('CREATE_LEAD', 'which plan should I take'), PLAN_ANSWER,
    'User: yes', 'AI agent: Thank you! Our sales team will reach out to you within 24 hours.'],
});
assert.doesNotMatch(yesAfterLead.audit.flow_checks?.reasons.join(' ') || '', /Sales lead|no lead/);

// "Dear Apna Support Team," at the start of an email is a greeting, not a request for a person
const emailGreeting = makeChat({
  parts: [
    'User: Dear Apna Support Team,\n\nCould you please confirm whether we can use the remaining Database Credits after the subscription expires?\n\nThank you.',
    'AI agent: Here is when your credits expire:\n- 112 Database Credits on 11 Jan 2027',
  ],
});
assert.equal(emailGreeting.audit.agent_request ?? null, null);
const greetingThenAsk = makeChat({
  parts: [
    'User: Hi support team, please connect me to an agent',
    'AI agent: Here is when your credits expire:\n- 112 Database Credits on 11 Jan 2027',
  ],
});
assert.match(greetingThenAsk.audit.agent_request.reasons.join(' '), /connect me|agent/);

// A review under way for more than 30 minutes must not get the 30-minute answer (chat starts 11:30 AM IST)
const reviewOutput = (since) => JSON.stringify({ intent: 'GET_JOB_STATUS', context: { job: { status: 'under_review', under_review_since: since, verification: { verification_status: 'COMPLETED', pending_steps: [] } } } });
const THIRTY = 'AI agent: Your documents are uploaded and our team is reviewing them. This usually takes around 30 minutes, and your job will go live once verified. No action is needed from you.';
const delayedReview = makeChat({
  parts: ['User: why is my job not live', queryBlock('GET_JOB_STATUS', 'why is my job not live', reviewOutput('15 Oct 2026, 09:00 AM IST')), THIRTY],
});
assert.match(delayedReview.audit.flow_checks.reasons.join(' '), /30-minute answer for a review under way for 2 hours/);
assert.equal(delayedReview.audit.flow_checks.alert, 'Delayed review not handed off');
const freshReview = makeChat({
  parts: ['User: why is my job not live', queryBlock('GET_JOB_STATUS', 'why is my job not live', reviewOutput('15 Oct 2026, 11:10 AM IST')), THIRTY],
});
assert.doesNotMatch(freshReview.audit.flow_checks?.reasons.join(' ') || '', /30-minute answer/);

// Outside support hours (7:50 PM IST) a support offer is flagged; "Did this resolve your query?" and Sales offers are not
const S88 = 'AI agent: The username and password login option is currently available only for Enterprise accounts and is not supported for regular accounts.\n\nTo access this feature, you can upgrade to an Enterprise account with a minimum purchase of ₹10,000.';
const EVENING = '2026-10-15T14:20:00.000Z';
const offerAfterHours = makeChat({
  interactionDate: EVENING,
  parts: ['User: can i login using my mail id', `${S88} Would you like to connect with our support team?`],
});
assert.equal(offerAfterHours.inSupportHours, false);
assert.match(offerAfterHours.audit.flow_checks.reasons.join(' '), /Support offer outside support hours \(chat started 19:50\)/);
assert.equal(offerAfterHours.audit.flow_checks.alert, 'Support offer outside support hours');
const offerInHours = makeChat({
  parts: ['User: can i login using my mail id', `${S88} Would you like to connect with our support team?`],
});
assert.doesNotMatch(offerInHours.audit.flow_checks?.reasons.join(' ') || '', /Support offer outside support hours/);
const resolveAfterHours = makeChat({
  interactionDate: EVENING,
  parts: ['User: can i login using my mail id', `${S88}\n\nDid this resolve your query?`],
});
assert.doesNotMatch(resolveAfterHours.audit.flow_checks?.reasons.join(' ') || '', /Support offer outside support hours/);
const salesAfterHours = makeChat({
  interactionDate: EVENING,
  parts: ['User: which plan is best', 'AI agent: You can see our plans under View Plans on your dashboard.\n\nWould you like me to connect you with our Sales Team to find the best plan for your requirement?'],
});
assert.doesNotMatch(salesAfterHours.audit.flow_checks?.reasons.join(' ') || '', /Support offer outside support hours/);
const linkAfterHours = makeChat({
  interactionDate: EVENING,
  parts: ['User: my accountant job is not live', "AI agent: I couldn't find your Accountant job. Could you please share its link?\n\nOpen the job on your dashboard and copy the link from your browser's address bar.\n\nIf you prefer, I can connect you with our support team instead. Would you like that?"],
});
assert.match(linkAfterHours.audit.flow_checks.reasons.join(' '), /Support offer outside support hours/);

const evalOfferTagged = makeChat({
  parts: ['User: can i login using my mail id', `${S88} Would you like to connect with our support team?`],
  evaluationTurns: [{
    turn: 1,
    user_input: 'can i login using my mail id',
    bot_output: `${S88} Would you like to connect with our support team?`.replace(/^AI agent: /, ''),
    tags: ['AFTER_HOURS_WRONG'],
  }],
});
assert.match(evalOfferTagged.audit.flow_checks.reasons.join(' '), /Out-of-hours rule broken \(evaluator\)/);
assert.equal(evalOfferTagged.audit.flow_checks.alert, 'Out-of-hours rule broken');
const evalOfferOooNoTag = makeChat({
  interactionDate: EVENING,
  parts: ['User: can i login using my mail id', `${S88} Would you like to connect with our support team?`],
  evaluationTurns: [{
    turn: 1,
    user_input: 'can i login using my mail id',
    bot_output: `${S88} Would you like to connect with our support team?`.replace(/^AI agent: /, ''),
    tags: [],
  }],
});
assert.doesNotMatch(evalOfferOooNoTag.audit.flow_checks?.reasons.join(' ') || '', /Support offer outside support hours/);

const evalPlansCallback = makeChat({
  parts: [
    'User: please call me about the premium plan',
    'AI agent: Thank you! Our sales team will reach out to you within 24 hours.',
  ],
  evaluationTurns: [{
    turn: 1,
    user_input: 'please call me about the premium plan',
    bot_output: 'Thank you! Our sales team will reach out to you within 24 hours.',
    tags: [],
  }],
});
assert.ok(evalPlansCallback.hasEval);
assert.ok(evalPlansCallback.audit.agent_request);
assert.equal(evalPlansCallback.disposition.needed, 'not_needed');
assert.equal(evalPlansCallback.disposition.happened, false);
assert.equal(evalPlansCallback.disposition.notHappenedReason, null);

const evalCustomerCare = makeChat({
  parts: [
    'User: how do I contact customer care',
    'AI agent: You can email us at employersupport@apna.co and the team will get back to you.',
  ],
  evaluationTurns: [{
    turn: 1,
    user_input: 'how do I contact customer care',
    bot_output: 'You can email us at employersupport@apna.co and the team will get back to you.',
    tags: [],
  }],
});
assert.ok(evalCustomerCare.audit.agent_request);
assert.equal(evalCustomerCare.disposition.needed, 'not_needed');

// "please call me" right after the Sales line gets the Sales call answer: a lead, not a missed handoff
const salesCallQuestion = makeChat({
  parts: [
    'User: I want help choosing a plan',
    'AI agent: Your request is already with our Sales team. They will reach out to you within 24 hours.',
    'User: please call me today',
    'AI agent: Yes, our Sales team will call you within 24 hours.',
  ],
});
assert.match(salesCallQuestion.audit.agent_request.reasons.join(' '), /Sent to the Sales team as a lead/);
assert.equal(salesCallQuestion.audit.agent_request.alert, null);

// Freshchat fails a handoff at once (failed, ai_resumed): the bot got no result and said nothing
const failedHandoff = makeChat({
  parts: ['User: connect me to a human', toolBlock(undefined, 2000), 'User: hello?', 'AI agent: Hello! How can I help you today?'],
  humanTranscript: [
    '[2026-10-15T06:01:00.000Z] ── agent_handoff.requested ──',
    '[2026-10-15T06:01:02.000Z] ── agent_handoff.failed ──',
    '[2026-10-15T06:01:02.000Z] ── agent_handoff.ai_resumed ──',
  ].join('\n'),
});
assert.equal(failedHandoff.handoffDetail, 'Freshchat failed the request and the bot resumed, with no result sent to the bot');
assert.match(failedHandoff.audit.flow_checks.reasons.join(' '), /No reply after a failed handoff: .*connect me to a human/);
assert.equal(failedHandoff.audit.flow_checks.alert, 'No reply after a failed handoff');

// A review under 30 minutes old gets the 30-minute answer; a handoff for it is flagged (lookup at 11:30 AM IST)
const freshOutput = (since) => JSON.stringify({ intent: 'GET_JOB_STATUS', context: { job: { status: 'under_review', under_review_since: since, verification: { verification_status: 'APPROVED', pending_steps: [] } } }, timestamp: '2026-10-15T06:00:00.000Z' });
const joinedAgent = ['[2026-10-15T06:01:00.000Z] agent_handoff.requested', '[2026-10-15T06:01:02.000Z] agent_handoff.human_active', '[2026-10-15T06:01:03.000Z] Priya (Agent): Hello'].join('\n');
const freshHandoff = makeChat({
  parts: ['User: why is my job not live', queryBlock('GET_JOB_STATUS', 'why is my job not live', freshOutput('15 Oct 2026, 11:25 AM IST')), toolBlock(undefined, 2000)],
  humanTranscript: joinedAgent,
});
assert.match(freshHandoff.audit.flow_checks.reasons.join(' '), /Handoff for a review only 5 minutes old/);
assert.equal(freshHandoff.audit.flow_checks.alert, 'Fresh review handed off');
const freshButLong = makeChat({
  parts: ['User: my job is under review since 2 hours', queryBlock('GET_JOB_STATUS', 'my job is under review since 2 hours', freshOutput('15 Oct 2026, 11:25 AM IST')), toolBlock(undefined, 2000)],
  humanTranscript: joinedAgent,
});
assert.doesNotMatch(freshButLong.audit.flow_checks?.reasons.join(' ') || '', /Handoff for a review only/);

// An account whose documents are submitted never gets upload steps
const verificationOutput = (state) => JSON.stringify({ intent: 'GET_VERIFICATION', context: { account_verification: { pending_steps: [], reason: null, state } } });
const S82 = 'AI agent: Your verification is not complete yet.\n\nTo complete it, upload a company document and finish your personal KYC (Aadhaar or PAN with a selfie) on your dashboard.';
const submittedUpload = makeChat({
  parts: ['User: is my verification done', queryBlock('GET_VERIFICATION', 'is my verification done', verificationOutput('submitted')), S82],
});
assert.match(submittedUpload.audit.flow_checks.reasons.join(' '), /Upload steps for documents already submitted/);
const unverifiedUpload = makeChat({
  parts: ['User: is my verification done', queryBlock('GET_VERIFICATION', 'is my verification done', verificationOutput('unverified')), S82],
});
assert.doesNotMatch(unverifiedUpload.audit.flow_checks?.reasons.join(' ') || '', /Upload steps for documents already submitted/);

// A file shared while a preloaded job is under review goes to a human, never the file line
const FILE_LINE = 'AI agent: I am unable to read files shared in this chat. Could you please tell me how I can help you?';
const fileUnderReview = makeChat({
  parts: ['User: [Attached image: image.png (85 KB)]', FILE_LINE],
  variables: { jobs: JSON.stringify([{ id: 932750684, title: 'Accountant', status: 'under_review' }]) },
});
assert.equal(fileUnderReview.preloadJobs[0].status, 'under_review');
assert.equal(fileUnderReview.audit.flow_checks.alert, 'File with a job under review not handed off');
const fileLiveJob = makeChat({
  parts: ['User: [Attached image: image.png (85 KB)]', FILE_LINE],
  variables: { jobs: JSON.stringify([{ id: 932750684, title: 'Accountant', status: 'active' }]) },
});
assert.doesNotMatch(fileLiveJob.audit.flow_checks?.reasons.join(' ') || '', /File shared while a job is under review/);

// The support-hours message goes out once a chat
const GATE = 'AI agent: Our chat support team is available from 9:00 AM to 7:00 PM IST.\n\nI can help you with any issues right now, or you can email us at employersupport@apna.co and the team will get back to you.\n\nWhat would you like to do?';
const CLOSED_RESULT = 'Human support is closed right now and reopens at 9:00 AM';
const gateTwice = makeChat({
  interactionDate: EVENING,
  parts: ['User: connect to human agent', toolBlock(CLOSED_RESULT), GATE, 'User: why is it taking so long', toolBlock(CLOSED_RESULT), GATE],
});
assert.match(gateTwice.audit.flow_checks.reasons.join(' '), /Support-hours message sent 2 times/);

// One lead per chat, and never "already with our Sales team" in the lead turn
const leadOutput = JSON.stringify({ intent: 'CREATE_LEAD', context: { lead_already_exists: true, lead_created: false } });
const LEAD_DONE = 'AI agent: Your request is already with our Sales team. They will reach out to you within 24 hours.';
const leadTwice = makeChat({
  parts: ['User: yearly offer plan', queryBlock('CREATE_LEAD', 'yearly offer plan', leadOutput), LEAD_DONE,
    'User: kindly payment details', queryBlock('CREATE_LEAD', 'kindly payment details', leadOutput), LEAD_DONE],
});
assert.match(leadTwice.audit.flow_checks.reasons.join(' '), /2 lead calls in one chat/);
assert.match(leadTwice.audit.flow_checks.reasons.join(' '), /"Your request is already with our Sales team" in the turn the lead was made, after "yearly offer plan"/);
assert.equal(leadTwice.audit.flow_checks.alert, 'Second lead call');
const leadRight = makeChat({
  parts: ['User: yearly offer plan', queryBlock('CREATE_LEAD', 'yearly offer plan', leadOutput),
    'AI agent: Our current offers are shown under View Plans on your dashboard.\n\nWould you like me to connect you with our Sales Team for custom packages or current discounts?'],
});
assert.doesNotMatch(leadRight.audit.flow_checks?.reasons.join(' ') || '', /lead calls in one chat|in the turn the lead was made/);

// "ok" and then only "Did this resolve your query?" is the end of a chat, not an early drop
const doneAfterOk = makeChat({
  parts: [
    'User: hi', 'AI agent: Hello! I am Apna Expert. How can I help you today?',
    'User: why is my secretary job under review', 'AI agent: Your job has been successfully posted, but our team is currently reviewing your documents before it goes active.\n\nThis process typically takes around 30 minutes.',
    'User: ok', 'AI agent: Did this resolve your query?',
  ],
});
assert.equal(doneAfterOk.audit.early_drop, undefined);
const droppedAfterQuestion = makeChat({
  parts: [
    'User: hi', 'AI agent: Hello! I am Apna Expert. How can I help you today?',
    'User: why is my secretary job under review', 'AI agent: Your job has been successfully posted, but our team is currently reviewing your documents before it goes active.\n\nThis process typically takes around 30 minutes.',
    'User: how do I repost it', 'AI agent: To renew an expired job: open Expired Jobs, click Repost Now, choose a plan and publish.\n\nDid this resolve your query?',
  ],
});
assert.ok(droppedAfterQuestion.audit.early_drop);

// ---------- Agent CSAT ----------
const human = (lines) => lines.map(([t, text]) => `[2026-10-15T${t}.000Z] ${text}`).join('\n');
const HANDBACK = 'AI agent: Hope the support team has resolved your queries. I can continue to help you from here';

// Resolved after a reassignment, CSAT asked and answered Yes; the agent asked for a Yes
const csatYes = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent'), HANDBACK],
  handoffAgentName: 'Falguni Bera',
  humanTranscript: human([
    ['06:00:00', '── agent_handoff.requested ──'],
    ['06:00:05', '── agent_handoff.waiting ──'],
    ['06:00:10', '── agent_handoff.assigned ──'],
    ['06:00:20', '── agent_handoff.human_active ──'],
    ['06:00:30', 'Rahul Kumar Sinha (Agent): Hi, welcome to APNA chat support.  {delivery=PROVIDER_CONFIRMED, policy=ALLOW, source=RELAY}'],
    ['06:01:00', 'Customer: my job is not live  {delivery=ACCEPTED, policy=ALLOW, source=RELAY}'],
    ['06:01:30', '── agent_handoff.reassigned ──'],
    ['06:03:00', 'Falguni Bera (Agent): Your job is live now.'],
    ['06:04:00', 'Falguni Bera (Agent): It was a pleasure assisting you today. Kindly consider clicking on "Yes" if I was able to solve your query in the feedback question you will receive shortly.'],
    ['06:10:00', '── agent_handoff.resolved ──'],
    ['06:10:00', '── agent_handoff.feedback_prompt ──'],
    ['06:10:00', '── agent_handoff.ai_resumed ──'],
    ['06:10:05', 'Customer: Yes  {delivery=ACCEPTED, policy=ALLOW, source=RELAY}'],
  ]),
});
assert.equal(csatYes.agentSessions.length, 1);
const sYes = csatYes.agentSessions[0];
assert.equal(sYes.creditedAgent, 'Falguni Bera');
assert.deepEqual(sYes.agents, ['Rahul Kumar Sinha', 'Falguni Bera']);
assert.equal(sYes.reassignments, 1);
assert.equal(sYes.outcome, 'resolved');
assert.equal(sYes.csatAsked, 1);
assert.equal(sYes.csatAnswer, 'yes');
assert.equal(sYes.csatAnswerSeconds, 5);
assert.equal(sYes.yesRequests, 1);
assert.equal(sYes.firstReplySeconds, 30);
assert.equal(sYes.handleSeconds, 580);
assert.equal(sYes.longestWaitSeconds, 120);
assert.equal(sYes.customerMessages, 1);
assert.equal(sYes.quietBeforeQuestionSeconds, 540);
assert.equal(sYes.timeIST, '11:30');
assert.equal(sYes.inSupportHours, true);
assert.equal(csatYes.agentCsat, 'yes');
assert.deepEqual(csatYes.supportAgents, ['Rahul Kumar Sinha', 'Falguni Bera']);
// The agent chat log keeps events and messages in order, with HTML removed
assert.deepEqual(sYes.log.slice(0, 2).map((e) => [e.kind, e.text]), [['event', 'Handoff requested'], ['event', 'Waiting for an agent']]);
assert.deepEqual(sYes.log.filter((e) => e.kind !== 'event').map((e) => e.who), ['Rahul Kumar Sinha', 'Employer', 'Falguni Bera', 'Falguni Bera', 'Employer (CSAT answer)']);
assert.match(sYes.transcript, /\[11:40\] -- CSAT question sent --/);

// Asked, never answered; the employer then told the bot "Not resolved" and asked again: two agent chats
const csatTwice = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent'), HANDBACK, 'User: Not resolved', toolBlock('Request sent')],
  handoffAgentName: 'Umair Mushtaq',
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:00:40', 'Asif Laskar (Agent): Hello, how can I help?'],
    ['06:05:00', 'agent_handoff.resolved'],
    ['06:05:00', 'agent_handoff.feedback_prompt'],
    ['06:05:00', 'agent_handoff.ai_resumed'],
    ['06:06:00', 'agent_handoff.requested'],
    ['06:06:30', 'Customer: still not live'],
    ['06:07:00', 'agent_handoff.human_active'],
    ['06:07:10', 'Umair Mushtaq (Agent): Checking.'],
  ]),
});
assert.equal(csatTwice.agentSessions.length, 2);
const [first, second] = csatTwice.agentSessions;
assert.equal(first.creditedAgent, 'Asif Laskar');
assert.equal(first.csatAnswer, 'no_answer');
assert.equal(first.csatAnswerText, null);
assert.equal(first.askedForSupportAgain, true);
assert.equal(first.wroteToBotAfter, 'Not resolved');
assert.equal(first.handbackReply, 'no');
assert.equal(second.creditedAgent, 'Umair Mushtaq');
assert.equal(second.outcome, 'open');
assert.equal(second.csatAnswer, 'not_asked');
assert.equal(second.customerMessages, 1);
assert.equal(csatTwice.agentCsat, null);
assert.equal(csatTwice.csatAsked, 1);

// The button click is exactly "Yes" or "No". Typed yes/no (including "ok") also counts.
const answerOf = (text) => makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', `Customer: ${text}`],
  ]),
}).agentSessions[0];
assert.equal(answerOf('No').csatAnswer, 'no');
assert.equal(answerOf('No').csatAnswerSource, 'button');
assert.equal(answerOf('Yes').csatAnswer, 'yes');
assert.equal(answerOf('Yes').csatAnswerSource, 'button');
assert.equal(answerOf('yes').csatAnswer, 'yes');
assert.equal(answerOf('yes').csatAnswerSource, 'typed');
assert.equal(answerOf('yes').csatTypedText, 'yes');
assert.equal(answerOf('yes').csatAnswerText, 'yes');
assert.equal(answerOf('Not resolved').csatAnswer, 'no');
assert.equal(answerOf('Not resolved').csatAnswerSource, 'typed');
assert.equal(answerOf('Not resolved').csatTypedText, 'Not resolved');
assert.equal(answerOf('ok thanks').csatAnswer, 'yes');
assert.equal(answerOf('ok thanks').csatAnswerSource, 'typed');
assert.equal(answerOf('ok thanks').csatTypedText, 'ok thanks');
assert.equal(answerOf('ok thanks').csatAnswerText, 'ok thanks');

const typedThenYes = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:20', 'agent_handoff.human_active'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:05', 'Customer: thanks'],
    ['06:01:10', 'Customer: Yes'],
    ['06:01:15', 'Customer: Yes'],
  ]),
}).agentSessions[0];
assert.equal(typedThenYes.csatAnswer, 'yes');
assert.equal(typedThenYes.csatTypedText, 'thanks');
assert.equal(typedThenYes.csatAnswerSeconds, 10);

const afterNextHuman = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:20', 'agent_handoff.human_active'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:20', 'agent_handoff.human_active'],
    ['06:01:25', 'Customer: Yes'],
  ]),
}).agentSessions[0];
assert.equal(afterNextHuman.csatAnswer, 'no_answer');
assert.equal(afterNextHuman.csatAnswerText, null);

// No agent ever joined, and an employer left waiting until the chat timed out
const noAgent = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([['06:00:00', 'agent_handoff.requested'], ['06:00:05', 'agent_handoff.waiting'], ['06:20:00', 'agent_handoff.timed_out']]),
}).agentSessions[0];
assert.equal(noAgent.creditedAgent, 'No agent');
assert.equal(noAgent.outcome, 'timed_out');
const leftWaiting = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:20', 'Pooja Shivapeti (Agent): Hello'],
    ['06:01:00', 'Customer: are you there?'],
    ['06:11:00', 'agent_handoff.timed_out'],
  ]),
}).agentSessions[0];
assert.equal(leftWaiting.longestWaitSeconds, 600);
assert.equal(leftWaiting.lastEmployerMessageUnanswered, true);

// Per-agent and per-day numbers
const all = [csatYes, csatTwice].flatMap((c) => c.agentSessions);
const totals = csatCounts(all);
assert.equal(totals.sessions, 3);
assert.equal(totals.chats, 2);
assert.equal(totals.csatAskedSessions, 2);
assert.equal(totals.answered, 1);
assert.equal(totals.yes, 1);
assert.equal(totals.responseRatePct, 50);
assert.equal(totals.yesPctOfAnswers, null);
assert.equal(totals.yesShareLabel, '1 yes, 0 no (too few answers to score)');
assert.equal(csatShareLabel(8, 4), '8 yes, 4 no (too few answers to score)');
assert.equal(csatShareLabel(19, 0), '19 yes, 0 no (too few answers to score)');
assert.equal(csatShareLabel(16, 8), '66.7% (16 yes, 8 no)');
assert.equal(csatShareLabel(20, 0), '100% (20 yes, 0 no)');
assert.equal(totals.yesRequestSessions, 1);
assert.equal(totals.notResolvedAfterHandback, 1);
const byAgent = Object.fromEntries(agentSummary(all).map((r) => [r.agent, r]));
assert.equal(byAgent['Falguni Bera'].sessions, 1);
assert.equal(byAgent['Falguni Bera'].yes, 1);
assert.equal(byAgent['Rahul Kumar Sinha'].sessions, 0);
assert.equal(byAgent['Rahul Kumar Sinha'].involved, 1);
assert.equal(byAgent['Rahul Kumar Sinha'].passedOn, 1);
assert.equal(byAgent['Asif Laskar'].noAnswer, 1);
assert.equal(byAgent['Asif Laskar'].cameBack, 1);
assert.deepEqual(csatDaily(all).map((d) => [d.date, d.sessions, d.csatAskedSessions]), [['2026-10-15', 3, 2]]);

// ---------- Several exports and the newer checks ----------
// The same chat in two exports: the more complete copy wins, whichever file comes first, and keeps the evaluation
const early = exportRecords({
  id: 'same-chat', parts: ['User: connect me to support', toolBlock('Request sent')],
  evaluationTurns: [{ turn: 1, user_input: 'connect me to support', bot_output: null, turn_score: 4 }],
  humanTranscript: human([['06:00:00', 'agent_handoff.requested'], ['06:00:20', 'Gul Khan EXT (Agent): Hello']]),
});
const later = exportRecords({
  id: 'same-chat', parts: ['User: connect me to support', toolBlock('Request sent'), HANDBACK],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'], ['06:00:20', 'Gul Khan EXT (Agent): Hello'],
    ['06:05:00', 'agent_handoff.resolved'], ['06:05:00', 'agent_handoff.feedback_prompt'], ['06:05:00', 'agent_handoff.ai_resumed'],
  ]),
});
const firstLoad = mergeConversations([], early);
const merged = mergeConversations(firstLoad.conversations, later);
assert.equal(firstLoad.added, 1);
assert.equal(merged.added, 0);
assert.equal(merged.updated, 1);
assert.equal(merged.conversations.length, 1);
assert.equal(merged.conversations[0].agentSessions[0].outcome, 'resolved');
assert.equal(merged.conversations[0].hasEval, true);
const reversed = mergeConversations(mergeConversations([], later).conversations, early);
assert.equal(reversed.updated, 1); // the complete copy stays and takes the evaluation from the shorter one
assert.equal(reversed.conversations[0].hasEval, true);
assert.equal(reversed.conversations[0].agentSessions[0].outcome, 'resolved');

const flowReasons = (c) => (c.audit.flow_checks?.reasons || []).join(' | ');
// "Credits & Usage" to an apna Unlimited subscriber
const subscriber = makeChat({
  parts: ['User: cancel my plan', 'AI agent: To turn off auto-renewal:\n- Go to Credits & Usage on your dashboard.\n- Click the 3-dots menu next to your plan.'],
  variables: { accounts: JSON.stringify([{ plans: [{ plan_type: 'apna Unlimited' }] }]) },
});
assert.match(flowReasons(subscriber), /"Credits & Usage" sent to an apna Unlimited subscriber/);
const notSubscriber = makeChat({ parts: ['User: cancel my plan', 'AI agent: To turn off auto-renewal:\n- Go to Credits & Usage on your dashboard.'] });
assert.doesNotMatch(flowReasons(notSubscriber), /Plans & Usage/);

// A suspended account told it is not blocked
const suspended = makeChat({ parts: ['User: Account block', 'AI agent: Your account is not blocked. Your verification is complete.'], variables: { isBanned: true } });
assert.equal(suspended.audit.flow_checks.alert, 'Suspended account told it is not blocked');
const suspendedOk = makeChat({ parts: ['User: Account block', 'AI agent: Your account has been temporarily suspended due to a policy flag.\n\nOur Trust and Safety team will review your profile and get back to you within 24 hours.'], variables: { isBanned: true } });
assert.doesNotMatch(flowReasons(suspendedOk), /Suspended account/);

// "no" to the closing line is not a handoff
const afterClosing = makeChat({
  parts: ['User: thanks', 'AI agent: Thank you for choosing Apna! Have a great day. Let me know if you need anything else.', 'User: no', toolBlock('Request sent', 2000)],
});
assert.match(flowReasons(afterClosing), /Handoff after the closing line for "no"/);

// The hand-back line after a handoff that timed out with no agent (roadmap #43)
const timedOut = makeChat({
  parts: ['User: i am unable to use database', toolBlock(undefined, 478000), HANDBACK],
  humanTranscript: human([['06:00:00', 'agent_handoff.requested'], ['06:00:05', 'agent_handoff.waiting'], ['06:08:00', 'agent_handoff.timed_out'], ['06:08:00', 'agent_handoff.ai_resumed']]),
});
assert.match(flowReasons(timedOut), /hand-back|though no agent joined/);

// Job tips in support hours are followed by a handoff (from 4 Nov 2026 until v123)
const tipsPart = 'AI agent: Your Welder job is on the Classic plan and has received 4 leads so far.\n\n- Add perks\n\nYou can make these changes from Edit Job on your dashboard. Editing an active job may send it for a quick review.';
const tipsOnly = makeChat({ parts: ['User: not getting applications', tipsPart], interactionDate: '2026-11-04T06:00:00.000Z' });
assert.match(flowReasons(tipsOnly), /Job tips in support hours with no handoff/);
const tipsThenHandoff = makeChat({ parts: ['User: not getting applications', tipsPart, toolBlock('Request sent', 2000)], interactionDate: '2026-11-04T06:00:00.000Z' });
assert.doesNotMatch(flowReasons(tipsThenHandoff), /Job tips in support hours/);
const tipsBeforeRule = makeChat({ parts: ['User: not getting applications', tipsPart], interactionDate: '2026-11-02T06:00:00.000Z' });
assert.doesNotMatch(flowReasons(tipsBeforeRule), /Job tips in support hours/);
// From v123 (eval_version, or 2 Dec 2026 without one) the tips never bring a handoff in the same turn
const tipsHandoffV123 = makeChat({ parts: ['User: not getting applications', tipsPart, toolBlock('Request sent', 2000)], interactionDate: '2026-12-03T06:00:00.000Z', evalVersion: 'v123' });
assert.match(flowReasons(tipsHandoffV123), /Handoff in the same turn as the tips/);
assert.doesNotMatch(flowReasons(tipsHandoffV123), /Job tips in support hours/);
const tipsOnlyV123 = makeChat({ parts: ['User: not getting applications', tipsPart], interactionDate: '2026-12-03T06:00:00.000Z', evalVersion: 'v123' });
assert.doesNotMatch(flowReasons(tipsOnlyV123), /Job tips in support hours|Handoff in the same turn as the tips/);
const tipsHandoffByDate = makeChat({ parts: ['User: not getting applications', tipsPart, toolBlock('Request sent', 2000)], interactionDate: '2026-12-02T06:00:00.000Z' });
assert.match(flowReasons(tipsHandoffByDate), /Handoff in the same turn as the tips/);
const tipsOnlyByDate = makeChat({ parts: ['User: not getting applications', tipsPart], interactionDate: '2026-12-02T06:00:00.000Z' });
assert.doesNotMatch(flowReasons(tipsOnlyByDate), /Job tips in support hours/);
const tipsHandoffV122 = makeChat({ parts: ['User: not getting applications', tipsPart, toolBlock('Request sent', 2000)], interactionDate: '2026-12-03T06:00:00.000Z', evalVersion: 'v122' });
assert.doesNotMatch(flowReasons(tipsHandoffV122), /Handoff in the same turn as the tips|Job tips in support hours/);
const tipsOnlyV122 = makeChat({ parts: ['User: not getting applications', tipsPart], interactionDate: '2026-12-03T06:00:00.000Z', evalVersion: 'v122' });
assert.match(flowReasons(tipsOnlyV122), /Job tips in support hours with no handoff/);

// ---------- Platform CSAT (v124) and handoff requests ----------
const AFTER_V124 = '2026-12-05T06:00:00.000Z';
const v124 = (options) => makeChat({ interactionDate: AFTER_V124, evalVersion: 'v124', ...options });

const timerCsatYes = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'User: Inactivity timer: INACTIVITY_MESSAGE after 180s of silence',
    'AI agent: Are you still there?',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
    'AI agent: Thanks for your feedback!',
  ],
});
assert.equal(timerCsatYes.engaged, true);
assert.equal(timerCsatYes.userMessages, 1);
assert.doesNotMatch(timerCsatYes.audit.flow_checks?.reasons.join(' ') || '', /No reply/);
assert.equal(timerCsatYes.botCsat, 'yes');

const csatNoNeverTyped = v124({
  parts: [
    'AI agent: Welcome to Apna Support! I am Apna Expert. Let\'s get your hiring sorted.',
    'User: Inactivity timer: INACTIVITY_MESSAGE after 180s of silence',
    'AI agent: Are you still there?',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Thanks for your feedback!',
    'AI agent: Human support is closed right now and reopens at 9:00 AM on Monday (Asia/Kolkata).',
  ],
});
assert.equal(csatNoNeverTyped.engaged, true);
assert.equal(csatNoNeverTyped.handoffRequests.length, 1);
assert.equal(csatNoNeverTyped.handoffRequests[0].source, 'csat_no');
assert.equal(csatNoNeverTyped.handoffRequests[0].result, 'support_closed');
assert.equal(csatNoNeverTyped.botCsatNoMessage, true);

const afterAckCsat = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: Okay',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
  ],
});
assert.doesNotMatch(afterAckCsat.audit.flow_checks?.reasons.join(' ') || '', /No reply/);
assert.equal(afterAckCsat.botCsatTrigger, 'after_ack');
assert.equal(afterAckCsat.botCsat, null);

const ownCsatThenHandoff = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.\n\nDid this resolve your query?',
    '[Tool: send_rich_message]\n{"details":{"Tool name":"send_rich_message","Tool input":"{}"},"metrics":["Latency: 20ms"]}',
    'User: no',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(ownCsatThenHandoff.botCsat, 'no');
assert.equal(ownCsatThenHandoff.botCsatState, 'no');
assert.equal(ownCsatThenHandoff.botCsatSource, 'typed');
assert.equal(ownCsatThenHandoff.botCsatAskedBy, 'bot');
assert.equal(ownCsatThenHandoff.botCsatTrigger, 'bot_question');
assert.equal(dashboardKpis([ownCsatThenHandoff]).bot_csat_no_to_human, 0);
assert.equal(ownCsatThenHandoff.handoffRequests.length, 1);
assert.equal(ownCsatThenHandoff.handoffRequests[0].afterOwnCsat, true);
assert.equal(ownCsatThenHandoff.resolveAnswers[0].answer, 'no');

const botOwnNoJoined = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Did this resolve your query?',
    'User: No',
    toolBlock('Request sent', 2000),
  ],
  humanTranscript: [
    '[2026-12-05T06:02:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:03.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:04.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
const botOwnNoKpis = dashboardKpis([botOwnNoJoined]);
assert.equal(botOwnNoJoined.botCsatAskedBy, 'bot');
assert.equal(botOwnNoJoined.botCsatTrigger, 'bot_question');
assert.equal(botOwnNoJoined.botCsatState, 'no');
assert.equal(botOwnNoJoined.botCsatSource, 'typed');
assert.equal(botOwnNoKpis.bot_csat_triggered, 1);
assert.equal(botOwnNoKpis.bot_csat_no, 1);
assert.equal(botOwnNoKpis.bot_csat_no_to_human, 1);
assert.equal(botOwnNoKpis.bot_csat_asked_by_bot, 1);
assert.equal(botOwnNoKpis.bot_csat_no_bot, 1);
assert.match(botCsatReason(botOwnNoJoined), /Asked by the bot: Did this resolve your query\?/);
assert.match(botCsatReviewTip(botOwnNoJoined), /^Asked by the bot: Did this resolve your query\?/);

const botOwnNoReply = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'AI agent: Did this resolve your query?',
  ],
});
const botOwnBlankKpis = dashboardKpis([botOwnNoReply]);
assert.equal(botOwnNoReply.botCsatState, 'no_answer');
assert.equal(botOwnNoReply.botCsatAskedBy, 'bot');
assert.equal(botOwnNoReply.botCsatTrigger, 'bot_question');
assert.equal(botOwnBlankKpis.bot_csat_triggered, 1);
assert.equal(botOwnBlankKpis.bot_csat_na, 1);
assert.equal(botOwnBlankKpis.bot_csat_yes, 0);
assert.equal(botOwnBlankKpis.bot_csat_no, 0);
assert.equal(botOwnBlankKpis.bot_csat_na_bot, 1);
assert.match(botCsatReason(botOwnNoReply), /^Asked by the bot: Did this resolve your query\?/);

const bothQuestionsYes = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'AI agent: Did this resolve your query?',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
  ],
});
assert.equal(bothQuestionsYes.botCsat, 'yes');
assert.equal(bothQuestionsYes.botCsatState, 'yes');
assert.equal(bothQuestionsYes.botCsatSource, 'button');
assert.equal(bothQuestionsYes.botCsatAskedBy, 'platform');
assert.equal(bothQuestionsYes.botCsatTrigger, 'other');
assert.equal(dashboardKpis([bothQuestionsYes]).bot_csat_yes, 1);
assert.equal(dashboardKpis([bothQuestionsYes]).bot_csat_yes_other, 1);
assert.equal(dashboardKpis([bothQuestionsYes]).bot_csat_asked_by_bot, 0);

const csatNotSentEarlier = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'User: Inactivity timer: CSAT_QUESTION not sent (earlier CSAT unanswered)',
  ],
});
assert.equal(csatNotSentEarlier.botCsatNotSentEarlier, 1);
assert.equal(csatNotSentEarlier.botCsat, null);

const csatAfterClosedHours = v124({
  parts: [
    'User: connect me to support',
    toolBlock('Human support is closed right now and reopens at 9:00 AM', 500),
    'AI agent: Human support is closed right now and reopens at 9:00 AM on Monday (Asia/Kolkata).',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
  ],
});
assert.equal(csatAfterClosedHours.botCsat, 'yes');
assert.equal(csatAfterClosedHours.botCsatAfterClosed, true);
assert.equal(csatAfterClosedHours.handoffRequests[0].result, 'support_closed');
assert.equal(csatAfterClosedHours.handoffRequests[0].afterOwnCsat, false);

const botTooFew = summarize([timerCsatYes, csatAfterClosedHours, csatNoNeverTyped]);
assert.equal(botTooFew.botCsatYes, 2);
assert.equal(botTooFew.botCsatNo, 0);
assert.equal(botTooFew.botCsatYesPct, null);
assert.equal(botTooFew.botCsatYesShareLabel, '2 yes, 0 no (too few answers to score)');
const botEnough = summarize(Array.from({ length: 20 }, () => v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
  ],
})));
assert.equal(botEnough.botCsatYesPct, 100);
assert.equal(botEnough.botCsatYesShareLabel, '100% (20 yes, 0 no)');

const callMeJoined = v124({
  parts: ['User: Plz call me', toolBlock(undefined, 2000)],
  humanTranscript: [
    '[2026-12-05T06:01:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:01:02.000Z] agent_handoff.assigned',
    '[2026-12-05T06:01:03.000Z] agent_handoff.human_active',
    '[2026-12-05T06:01:04.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
assert.equal(callMeJoined.handoffRequests.length, 1);
assert.equal(callMeJoined.handoffRequests[0].reason, 'asked_for_person');
assert.equal(callMeJoined.handoffRequests[0].result, 'agent_joined');

const dashAckYes = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: Okay',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
  ],
});
const dashAckNo = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: Okay',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
  ],
});
const dashTimerNo = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
  ],
});
const dashOoo = v124({
  interactionDate: '2026-12-05T16:00:00.000Z',
  parts: ['User: How many credits do I have?', 'AI agent: You have 10 job posting credits.'],
});
assert.equal(dashOoo.inSupportHours, false);
assert.equal(dashAckYes.botCsatTrigger, 'after_ack');
assert.equal(dashAckYes.botCsat, 'yes');
assert.equal(dashAckNo.botCsat, 'no');
assert.equal(dashTimerNo.botCsatTrigger, 'timer');
const dashChats = [timerCsatYes, dashAckYes, dashAckNo, dashTimerNo, afterAckCsat, csatNoNeverTyped, callMeJoined, dashOoo];
const dash = dashboardKpis(dashChats);
assert.deepEqual(reportIdentityErrors(dash), []);
for (const day of dash.days) assert.deepEqual(reportIdentityErrors(day), []);
assert.equal(dash.typed_chats, dashChats.filter((c) => c.engaged).length);
assert.equal(dash.ooo_chats, 1);
assert.equal(
  dash.bot_csat_yes_inactive + dash.bot_csat_yes_ack + dash.bot_csat_yes_bot + dash.bot_csat_yes_other,
  dash.bot_csat_yes,
);
assert.ok(DASHBOARD_FIELDS.every((f) => METRICS[f.key] && f.header));
assert.ok(DASHBOARD_GROUPS.every((g) => g.keys.every((key) => DASHBOARD_FIELDS.some((f) => f.key === key))));

const csatNoThenAgent = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: ok',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
  ],
  humanTranscript: [
    '[2026-12-05T06:02:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:03.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:04.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
const csatNoThenAgentKpis = dashboardKpis([csatNoThenAgent]);
assert.equal(csatNoThenAgent.handoffRequests.some((r) => r.source === 'csat_no' && r.result === 'agent_joined'), true);
assert.equal(csatNoThenAgentKpis.handshake_done, 1);
assert.equal(csatNoThenAgentKpis.bot_resolved, 0);
assert.equal(csatNoThenAgentKpis.bot_csat_triggered, 1);
assert.equal(csatNoThenAgentKpis.bot_csat_after_ack, 1);
assert.equal(csatNoThenAgentKpis.bot_csat_no, 1);
assert.equal(csatNoThenAgentKpis.bot_csat_no_ack, 1);
assert.equal(csatNoThenAgentKpis.bot_csat_no_to_human, 1);

const csatClickOnlyThenAgent = v124({
  parts: [
    'AI agent: Welcome to Apna Support! I am Apna Expert. Let\'s get your hiring sorted.',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
  ],
  humanTranscript: [
    '[2026-12-05T06:02:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:03.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:04.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
const csatClickOnlyKpis = dashboardKpis([csatClickOnlyThenAgent]);
assert.equal(csatClickOnlyThenAgent.userMessages, 0);
assert.equal(csatClickOnlyThenAgent.engaged, true);
assert.equal(csatClickOnlyThenAgent.botCsat, 'no');
assert.equal(csatClickOnlyThenAgent.botCsatSource, 'button');
assert.equal(csatClickOnlyKpis.typed_chats, 1);
assert.equal(csatClickOnlyKpis.bot_csat_no, 1);
assert.equal(csatClickOnlyKpis.bot_csat_no_to_human, 1);
assert.equal(csatClickOnlyKpis.handshake_done, 1);

const timerThenLateCsatCall = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'User: Inactivity timer: CSAT_QUESTION after 99s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
    'AI agent: Thanks for your feedback!',
    'User: ok thanks',
    csatBlock(),
  ],
});
assert.equal(timerThenLateCsatCall.botCsatTrigger, 'timer');
const timerThenLateKpis = dashboardKpis([timerThenLateCsatCall]);
assert.equal(timerThenLateKpis.bot_csat_yes_inactive, 1);
assert.equal(timerThenLateKpis.bot_csat_yes_ack, 0);

const oooHandoffNoAgent = v124({
  interactionDate: '2026-12-05T16:00:00.000Z',
  parts: [
    'User: connect me to support',
    toolBlock('Human support is closed right now and reopens at 9:00 AM on Sunday (Asia/Kolkata).'),
    'AI agent: Human support is closed right now and reopens at 9:00 AM on Sunday (Asia/Kolkata).',
  ],
});
const oooHandoffKpis = dashboardKpis([oooHandoffNoAgent]);
assert.equal(oooHandoffKpis.bot_resolved, 1);
assert.equal(oooHandoffKpis.handshake_needed_ooo, 1);
assert.equal(oooHandoffKpis.handshake_failed_wh, 0);
assert.equal(oooHandoffKpis.ooo_chats, 1);

const twoRequests = v124({
  parts: [
    'User: connect me to support',
    toolBlock('Human support is closed right now and reopens at 9:00 AM', 500),
    'User: still need a person',
    toolBlock(undefined, 2000),
  ],
  humanTranscript: [
    '[2026-12-05T06:10:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:10:02.000Z] agent_handoff.human_active',
    '[2026-12-05T06:10:03.000Z] Priya (Agent): Hello',
  ].join('\n'),
});
assert.equal(twoRequests.handoffRequests.length, 2);
assert.deepEqual(twoRequests.handoffRequests.map((r) => r.result), ['support_closed', 'agent_joined']);

const followUpJobReview = v124({
  parts: [
    'User: where is my job',
    'AI agent: Your job is under review and is not live yet.',
    'User: why?',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpJobReview.handoffRequests[0].reason, 'job_review');
assert.equal(followUpJobReview.handoffRequests[0].fromContext, true);

const followUpFromLookup = v124({
  parts: [
    'User: job status',
    queryBlock('GET_JOB_STATUS', 'job status', '{"ok":true}'),
    'AI agent: Here is what I found.',
    'User: hmm',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpFromLookup.handoffRequests[0].reason, 'job_review');
assert.equal(followUpFromLookup.handoffRequests[0].fromContext, true);

const followUpCandidates = v124({
  parts: [
    'User: show people',
    'AI agent: Open All Candidates to see leads and applications.',
    'User: why?',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpCandidates.handoffRequests[0].reason, 'candidates');
assert.equal(followUpCandidates.handoffRequests[0].fromContext, true);

const followUpPlans = v124({
  parts: [
    'User: my balance',
    queryBlock('GET_CREDITS', 'my balance', '{"ok":true}'),
    'AI agent: I checked that for you.',
    'User: then what',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpPlans.handoffRequests[0].reason, 'plans');
assert.equal(followUpPlans.handoffRequests[0].fromContext, true);

const stillNotClear = v124({
  parts: [
    'User: hello',
    'AI agent: How can I help you today?',
    'User: hmm',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(stillNotClear.handoffRequests[0].reason, 'not_clear');
assert.equal(stillNotClear.handoffRequests[0].fromContext, false);

const followUpAccount = v124({
  parts: [
    'User: delete',
    'AI agent: To delete your account permanently, email employersupport@apna.co along with the reason for account deletion.',
    'User: any other way',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpAccount.handoffRequests[0].reason, 'account');
assert.equal(followUpAccount.handoffRequests[0].fromContext, true);

const followUpNotWorking = v124({
  parts: [
    'User: broken',
    'AI agent: Sorry about that. Please try:\n- Sign out, sign in again and close other browser tabs.\nIf it still doesn\'t work, tell me the exact error you see.',
    'User: hmm',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpNotWorking.handoffRequests[0].reason, 'not_working');
assert.equal(followUpNotWorking.handoffRequests[0].fromContext, true);

const followUpConnectCopiesPrior = v124({
  parts: [
    'User: my job is under review',
    toolBlock('Request sent', 500),
    'AI agent: Let me connect you with our human agent.',
    'User: Please',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpConnectCopiesPrior.handoffRequests.length, 2);
assert.equal(followUpConnectCopiesPrior.handoffRequests[0].reason, 'job_review');
assert.equal(followUpConnectCopiesPrior.handoffRequests[1].reason, 'job_review');
assert.equal(followUpConnectCopiesPrior.handoffRequests[1].fromContext, true);

const stepBackWhichJob = v124({
  parts: [
    'User: my job is under review',
    'AI agent: I can see 2 Telecaller jobs. Which date was it posted?',
    'User: 2 Dec 2026',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(stepBackWhichJob.handoffRequests[0].reason, 'job_review');
assert.equal(stepBackWhichJob.handoffRequests[0].fromContext, true);

const stepBackConnectNoPrior = v124({
  parts: [
    'User: my job is under review',
    'AI agent: Let me connect you with our human agent.',
    'User: Please',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(stepBackConnectNoPrior.handoffRequests.length, 1);
assert.equal(stepBackConnectNoPrior.handoffRequests[0].reason, 'job_review');
assert.equal(stepBackConnectNoPrior.handoffRequests[0].fromContext, true);

const premiumToClassic = v124({
  parts: [
    'User: Can I change the premium to classic in Posted jobs',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(premiumToClassic.handoffRequests[0].reason, 'plans');
assert.equal(premiumToClassic.handoffRequests[0].fromContext, false);

const followUpRefund = v124({
  parts: [
    'User: what happened',
    'AI agent: Your payment is received. Payment Reference 123. Transaction ID ABC.',
    'User: then what',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(followUpRefund.handoffRequests[0].reason, 'refund_payment');
assert.equal(followUpRefund.handoffRequests[0].fromContext, true);

const useNahiKarenge = v124({
  parts: [
    'User: isko use ni krenge',
    toolBlock(undefined, 2000),
  ],
});
assert.equal(useNahiKarenge.handoffRequests[0].reason, 'anger');
assert.match(useNahiKarenge.audit.frustration.reasons.join(' '), /use ni krenge/i);

const afterClosingSure = makeChat({
  parts: ['User: thanks', 'AI agent: Thank you for choosing Apna! Have a great day. Let me know if you need anything else.', 'User: Sure', toolBlock('Request sent', 2000)],
});
assert.match(flowReasons(afterClosingSure), /Handoff after the closing line for "Sure"/);

const idleOnly = v124({
  parts: ['User: Idle timeout (2000s) closed the conversation'],
});
assert.equal(idleOnly.engaged, false);
assert.equal(idleOnly.userMessages, 0);

const oldUnresolved = makeChat({
  interactionDate: '2026-12-03T06:00:00.000Z',
  parts: [
    'AI agent: Did this resolve your query?',
    'User: no',
  ],
});
assert.equal(oldUnresolved.audit.unresolved.alert, 'No reply to the no');
const oldClosedWithoutAsking = makeChat({
  interactionDate: '2026-12-03T06:00:00.000Z',
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: ok',
    'AI agent: Thank you for choosing Apna! Have a great day.',
  ],
});
assert.match(oldClosedWithoutAsking.audit.flow_checks.reasons.join(' '), /Closed without asking/);

const v127 = (options) => makeChat({ interactionDate: '2026-12-07T08:00:00.000Z', evalVersion: 'v127', ...options });
const S199 = "A requirement such as age, education or gender puts matching candidates first, but it doesn't stop others from applying.";
const S45 = `To post a job:
1. Under Jobs, click Post a Job and choose Start with New Post (you fill in every detail) or Use a Job Template (details come pre-filled and you can change them).
2. On the Job Details page, select the job role, department, category and job type, and add the job location and salary range.
3. On the Candidate Requirements page, select the minimum education, total experience, candidates' job titles and English level. Under Additional Requirements, you can add age, gender, distance, skills, regional languages, assets, industry and the job description.
4. On the Interview Information page, add the interviewer details, interview method and address, and choose how candidates can contact you.
5. Preview the job: this is what applicants will see.
6. Select a plan (Classic, Premium, Super Premium or Premium + AI Calling Agent), agree to the employer code of conduct and click Post Job. If your balance is not enough, you will be asked to buy credits.

Once your job is activated, candidates start applying.`;
const S149 = `To check applications, go to Jobs on your dashboard, open the job, and select the All Candidates tab.`;
const S52 = `Job Credits post a job. Database Credits unlock a candidate on apnaDatabase.

If you have active credits and still face issues, let me connect you with our human agent.`;

const s199Handoff = v127({
  parts: ['User: why are 10th pass applying', `AI agent: ${S199}`, toolBlock('Request sent', 2000)],
});
assert.match(flowReasons(s199Handoff), /Handoff in the same turn as the tips/);

const hinglishTipsHandoff = v127({
  parts: [
    'User: applications nahi aa rahe',
    'AI agent: Aap yeh changes apne dashboard par Edit Job se kar sakte hain.',
    toolBlock('Request sent', 2000),
  ],
});
assert.match(flowReasons(hinglishTipsHandoff), /Handoff in the same turn as the tips/);

const s52Alone = v127({
  parts: ['User: credits nahi chal rahe', `AI agent: ${S52}`],
});
assert.equal(s52Alone.handoffRequests.length, 0);
assert.equal(BOT_LINES.handoff.test(S52), false);
assert.doesNotMatch(flowReasons(s52Alone), /Handoff requested/);

assert.equal(BOT_LINES.jobTips.test(S45), false);
assert.equal(BOT_LINES.jobTips.test(S149), false);

const sessionOnlyNoCall = makeChat({
  parts: ['User: hello', 'AI agent: Hi there.'],
  humanTranscript: [
    '[2026-10-15T06:01:00.000Z] agent_handoff.requested',
    '[2026-10-15T06:01:02.000Z] agent_handoff.human_active',
    '[2026-10-15T06:01:03.000Z] Priya (Agent): Hello',
  ].join('\n'),
});
assert.equal(sessionOnlyNoCall.handoffRequests.length, 1);
assert.equal(sessionOnlyNoCall.handoffRequests[0].source, 'session_only');

const callBeforeEmployer = makeChat({
  parts: [toolBlock('Request sent', 2000)],
});
assert.ok(callBeforeEmployer);
assert.equal(callBeforeEmployer.toolCalls[0].messageIndex, -1);
assert.ok(Array.isArray(callBeforeEmployer.handoffRequests));

const topicChat = makeChat({
  parts: ['User: I need a refund', toolBlock('Request sent', 2000)],
  evaluationTurns: [{ turn: 1, user_input: 'I need a refund', bot_output: null, tool_calls: [{ tool: 'agent_handoff' }] }],
});
topicChat.evalHandoffRequests = [{ turn: 1, source: 'bot', reason: 'refund_payment', topic: 'payment' }];
assert.equal(handoffRequests(topicChat)[0].topic, 'Payment or refund');
topicChat.evalHandoffRequests = [{ turn: 1, source: 'bot', reason: 'asked_for_person', topic: 'job_posting' }];
assert.equal(handoffRequests(topicChat)[0].topic, 'Job posting');

// ---------- Phase 2: CSAT from button or typed reply ----------
const botCsatParts = (afterQuestion) => [
  'User: How many credits do I have?',
  'AI agent: You have 10 job posting credits.',
  'AI agent: Was your query resolved?',
  'User: CSAT question asked: Was your query resolved?',
  ...afterQuestion,
];

const botTypedYes = v124({ parts: botCsatParts(['User: yes']) });
assert.equal(botTypedYes.botCsat, 'yes');
assert.equal(botTypedYes.botCsatSource, 'typed');
assert.equal(botTypedYes.botCsatState, 'yes');
assert.equal(botTypedYes.botCsatTypedText, 'yes');

const botTypedOk = v124({ parts: botCsatParts(['User: Ok']) });
assert.equal(botTypedOk.botCsat, 'yes');
assert.equal(botTypedOk.botCsatSource, 'typed');
assert.equal(botTypedOk.botCsatState, 'yes');

const botTypedNo = v124({ parts: botCsatParts(['User: no']) });
assert.equal(botTypedNo.botCsat, 'no');
assert.equal(botTypedNo.botCsatSource, 'typed');
assert.equal(botTypedNo.botCsatState, 'no');

const botTypedOther = v124({ parts: botCsatParts(['User: I need refund status?']) });
assert.equal(botTypedOther.botCsat, null);
assert.equal(botTypedOther.botCsatState, 'other');
assert.equal(botTypedOther.botCsatTypedText, 'I need refund status?');

const botTypedHinglish = v124({ parts: botCsatParts(['User: Company profile mujhe change Krna h']) });
assert.equal(botTypedHinglish.botCsat, null);
assert.equal(botTypedHinglish.botCsatState, 'other');

const botButtonWins = v124({
  parts: botCsatParts([
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
    'User: YES',
  ]),
});
assert.equal(botButtonWins.botCsat, 'yes');
assert.equal(botButtonWins.botCsatSource, 'button');
assert.equal(botButtonWins.botCsatState, 'yes');

const botNoAnswer = v124({ parts: botCsatParts([]) });
assert.equal(botNoAnswer.botCsat, null);
assert.equal(botNoAnswer.botCsatState, 'no_answer');

const botNotAsked = v124({ parts: ['User: hello', 'AI agent: Hi there.'] });
assert.equal(botNotAsked.botCsat, null);
assert.equal(botNotAsked.botCsatState, 'not_asked');

const botLastWins = v124({
  parts: [
    'User: How many credits do I have?',
    'AI agent: You have 10 job posting credits.',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: no',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: Yes',
    'User: CSAT answered: YES (POSITIVE)',
  ],
});
assert.equal(botLastWins.botCsat, 'yes');
assert.equal(botLastWins.botCsatSource, 'button');
assert.equal(botLastWins.botCsatState, 'yes');

const agentTypedNo = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', 'Customer: refund not done yet'],
  ]),
}).agentSessions[0];
assert.equal(agentTypedNo.csatAnswer, 'no');
assert.equal(agentTypedNo.csatAnswerSource, 'typed');
assert.equal(agentTypedNo.csatAnswerText, 'refund not done yet');
assert.equal(agentTypedNo.csatAnswerSeconds, 10);

const agentButtonYes = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', 'Customer: Yes'],
  ]),
}).agentSessions[0];
assert.equal(agentButtonYes.csatAnswer, 'yes');
assert.equal(agentButtonYes.csatAnswerSource, 'button');

const agentTypedOther = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', 'Customer: can you call me'],
  ]),
}).agentSessions[0];
assert.equal(agentTypedOther.csatAnswer, 'other');
assert.equal(agentTypedOther.csatTypedText, 'can you call me');

const agentReceiptOnly = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', 'Customer: {delivery=ACCEPTED, policy=ALLOW, source=RELAY}'],
  ]),
}).agentSessions[0];
assert.equal(agentReceiptOnly.csatAnswer, 'no_answer');
assert.equal(agentReceiptOnly.csatTypedText, null);

const typedYes = [
  'yes', 'Yes', 'YES', 'Ok', 'ok', 'Yess', 'Resolved', 'Ok sure', 'Okay sir',
  'Ok thank you,madam', 'Yes , Thank you .', 'Thank you madam', 'Thanks for your help.',
  'ok Thanks', 'Yes now live', 'yes please', '👍', 'thnks for your support for now',
  'thank you', 'Thanks, very helpful', 'helpful', 'got it', 'theek hai', 'accha ji', 'shukriya',
];
const typedNo = [
  'no', 'No', 'nahi', 'refund not done yet', 'still not activatyed',
  'Yes not happening', 'nahi hua',
  'The portal is not working', 'Still under review', "It's not working",
  'not helpful', 'no help',
];
const typedNull = [
  'OK I NEED A CALL', 'ok kindly connect', 'Ok llz send nmb asap', 'Ok let me check',
  'Okay do it', 'yes want to post telecaller job', 'yes can you share your number',
  'Yes check category I paid', 'done Gst', 'No thanks', 'no thank you',
  'no more question', 'No need', 'No just arrange call', 'no body called',
  'No free trail', 'I need refund status?', 'Company profile mujhe change Krna h',
  'what time my job post will get approved',
  'Ok sir. Please help', 'Why my job post is still under review?',
  'My job posting is still pending?', 'why ad is still under review',
  'thanks but job still not live', 'hi',
];
for (const text of typedYes) assert.equal(classifyTypedCsat(text), 'yes', text);
for (const text of typedNo) assert.equal(classifyTypedCsat(text), 'no', text);
for (const text of typedNull) assert.equal(classifyTypedCsat(text), null, text);

assert.equal(csatDisplay('yes', 'button'), 'Yes');
assert.equal(csatDisplay('yes', 'typed'), 'Yes (typed)');
assert.equal(csatDisplay('no', 'button'), 'No');
assert.equal(csatDisplay('no', 'typed'), 'No (typed)');
assert.equal(csatDisplay('no_answer', null), 'Asked, no answer');
assert.equal(csatDisplay('other', 'typed'), 'Asked, employer asked something else');
assert.equal(csatDisplay('not_asked', null), 'Not asked');

// ---------- Phase 3: handoff disposition ----------
const CLOSED_OUTPUT = 'Human support is closed right now and reopens at 9:00 AM';
const FAIL_OUTPUT = 'Support service is temporarily unavailable.';
const HOLD_LINE = 'AI agent: Our support team will join this chat shortly.';
const RAW_CLOSED_LINE = 'AI agent: Human support is closed right now and reopens at 9:00 AM';
const HINGLISH_CLOSED_LINE = 'AI agent: Hamari chat support team subah 9:00 AM se shaam 7:00 PM IST tak available hai. Abhi offline hai.';

const dispClosed = makeChat({
  parts: ['User: connect me to support', toolBlock(CLOSED_OUTPUT)],
});
assert.equal(dispClosed.handoffRequests[0].notHappenedReason, 'support_closed');
assert.equal(dispClosed.handoffRequests[0].happened, false);
assert.equal(dispClosed.handoffRequests[0].oooHandling, 'missing_message');
assert.equal(dispClosed.disposition.notHappenedReason, 'support_closed');
assert.equal(dispClosed.disposition.oooHandling, 'missing_message');
assert.equal(dispClosed.disposition.happened, false);

const dispNoAgent = makeChat({
  parts: ['User: connect me to support', toolBlock('Human support could not be reached.')],
});
assert.equal(dispNoAgent.handoffRequests[0].notHappenedReason, 'no_agent_in_hours');
assert.equal(dispNoAgent.disposition.notHappenedReason, 'no_agent_in_hours');

const dispFailed = makeChat({
  parts: ['User: connect me to support', toolBlock(FAIL_OUTPUT)],
});
assert.equal(dispFailed.handoffRequests[0].notHappenedReason, 'freshchat_failed');
assert.equal(dispFailed.disposition.notHappenedReason, 'freshchat_failed');

const dispLeft = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:20', 'agent_handoff.closed'],
  ]),
});
assert.equal(dispLeft.handoffRequests[0].result, 'employer_left');
assert.equal(dispLeft.handoffRequests[0].notHappenedReason, 'closed_before_agent');
assert.equal(dispLeft.disposition.notHappenedReason, 'closed_before_agent');
assert.match(dispLeft.audit.flow_checks.reasons.join(' '), /Handoff requested, no agent joined/);

const dispNotSent = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
});
assert.equal(dispNotSent.handoffRequests[0].result, 'not_sent');
assert.equal(dispNotSent.handoffRequests[0].notHappenedReason, 'notice_not_accepted');
assert.equal(dispNotSent.disposition.notHappenedReason, 'notice_not_accepted');

const dispWaiting = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:05', 'agent_handoff.waiting'],
  ]),
});
assert.equal(dispWaiting.handoffRequests[0].result, 'waiting');
assert.equal(dispWaiting.handoffRequests[0].notHappenedReason, 'still_waiting');
assert.equal(dispWaiting.disposition.notHappenedReason, 'still_waiting');

const dispOther = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.reassigned'],
  ]),
});
assert.equal(dispOther.handoffRequests[0].notHappenedReason, 'still_waiting');

const dispClosedCorrect = makeChat({
  parts: ['User: connect me to support', toolBlock(CLOSED_OUTPUT), GATE],
});
assert.equal(dispClosedCorrect.handoffRequests[0].oooHandling, 'correct');
assert.equal(dispClosedCorrect.disposition.oooHandling, 'correct');

const dispClosedWrongLang = makeChat({
  parts: ['User: connect me to support', toolBlock(CLOSED_OUTPUT), HINGLISH_CLOSED_LINE],
});
assert.equal(dispClosedWrongLang.handoffRequests[0].oooHandling, 'wrong_language');
assert.equal(dispClosedWrongLang.disposition.oooHandling, 'wrong_language');

const dispClosedRaw = makeChat({
  parts: ['User: connect me to support', toolBlock(CLOSED_OUTPUT), RAW_CLOSED_LINE],
});
assert.equal(dispClosedRaw.handoffRequests[0].oooHandling, 'raw_platform_text');
assert.equal(dispClosedRaw.disposition.oooHandling, 'raw_platform_text');

const dispClosedJoin = makeChat({
  parts: ['User: connect me to support', toolBlock(CLOSED_OUTPUT), HOLD_LINE],
});
assert.equal(dispClosedJoin.handoffRequests[0].oooHandling, 'join_line_instead');
assert.equal(dispClosedJoin.disposition.oooHandling, 'join_line_instead');

const dispOooNoCall = makeChat({
  parts: ['User: How many credits do I have?', GATE],
});
assert.equal(dispOooNoCall.disposition.oooHandling, 'ooo_message_without_call');
assert.equal(dispOooNoCall.disposition.neededWhileClosed, true);

assert.equal(csatNoNeverTyped.handoffRequests[0].source, 'csat_no');
assert.equal(csatNoNeverTyped.handoffRequests[0].oooHandling, null);
assert.equal(csatNoNeverTyped.disposition.oooHandling, null);
assert.equal(csatNoNeverTyped.disposition.neededWhileClosed, true);

const dispMissed = makeChat({
  parts: ['User: my job is stuck in review', 'AI agent: Please wait a moment.'],
  evaluationTurns: [{
    turn: 1,
    user_input: 'my job is stuck in review',
    bot_output: 'Please wait a moment.',
    tags: ['MISSED_HANDOFF'],
  }],
});
assert.equal(dispMissed.disposition.requested, 'needed_not_requested');
assert.equal(dispMissed.disposition.notHappenedReason, 'needed_not_requested');
assert.equal(dispMissed.disposition.missedCount, 1);

const dispUnneeded = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  evaluationTurns: [{
    turn: 1,
    user_input: 'connect me to support',
    bot_output: null,
    tags: ['UNNEEDED_HANDOFF'],
    tool_calls: [{ tool: 'agent_handoff' }],
  }],
});
assert.equal(dispUnneeded.handoffRequests[0].needed, false);
assert.equal(dispUnneeded.disposition.unneededRequests, 1);

const dispThreeThenJoin = makeChat({
  parts: [
    'User: connect me to support',
    toolBlock(FAIL_OUTPUT),
    'User: still waiting please',
    toolBlock(FAIL_OUTPUT),
    'User: please try again',
    toolBlock(FAIL_OUTPUT),
    'User: once more',
    toolBlock('Request sent'),
  ],
  humanTranscript: [
    '[2026-10-15T06:01:00.000Z] agent_handoff.requested',
    '[2026-10-15T06:01:02.000Z] agent_handoff.human_active',
    '[2026-10-15T06:01:03.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
assert.equal(dispThreeThenJoin.handoffRequests.length, 4);
assert.equal(dispThreeThenJoin.disposition.happened, true);
assert.equal(dispThreeThenJoin.disposition.notHappenedReason, null);

// ---------- Phase 3.1: OOO window, Hinglish, topic fallback, happened without sessions ----------
const oooWindowStopsAtPlatform = makeChat({
  parts: [
    'User: connect me to support',
    toolBlock(CLOSED_OUTPUT),
    GATE,
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Let me connect you with our support team.',
    'AI agent: Human support is closed right now and reopens at 9:00 AM',
  ],
});
assert.equal(oooWindowStopsAtPlatform.handoffRequests.find((r) => r.source === 'bot').oooHandling, 'correct');

assert.equal(employerIsHinglish('Name v hata do'), true);
assert.equal(employerIsHinglish('this issue by you i edit'), false);

const angerJobReviewTopic = makeChat({
  parts: ['User: ABHI TAK LIVE KYU NAHI HUI POST', toolBlock('Request sent')],
});
assert.equal(angerJobReviewTopic.handoffRequests[0].reason, 'anger');
assert.equal(angerJobReviewTopic.handoffRequests[0].topic, 'Job review');
assert.equal(angerJobReviewTopic.handoffRequests[0].topicSource, 'conversation');

const callMeNoTopic = makeChat({
  parts: ['User: call me', toolBlock('Request sent')],
});
callMeNoTopic.primaryIntent = 'talk_to_human';
const callMeReq = handoffRequests(callMeNoTopic)[0];
assert.equal(callMeReq.topic, 'Not stated');
assert.equal(callMeReq.topicSource, 'none');

const angerNoTopic = makeChat({
  parts: ['User: this is useless', toolBlock('Request sent')],
});
assert.equal(angerNoTopic.handoffRequests[0].reason, 'anger');
assert.equal(angerNoTopic.handoffRequests[0].topic, 'Not stated');

const csatNoVerificationTopic = v124({
  parts: [
    'User: hello',
    'AI agent: Please complete your verification documents on the dashboard.',
    'User: Inactivity timer: CSAT_QUESTION after 300s of silence',
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Thanks for your feedback!',
  ],
});
const csatNoVerReq = csatNoVerificationTopic.handoffRequests.find((r) => r.source === 'csat_no');
assert.ok(csatNoVerReq);
assert.equal(csatNoVerReq.topic, 'Verification');
assert.equal(csatNoVerReq.topicSource, 'conversation');

const flatJoined = [normalize({
  conversation_id: 'flat-agent-joined',
  agent_joined: true,
  transcript_json: [
    { speaker: 'User', text: 'hello', seq: 1 },
    { speaker: 'Bot', text: 'Hi there.', seq: 2 },
  ],
})];
runAudit(flatJoined);
assert.equal(flatJoined[0].handoffRequests.length, 0);
assert.equal(flatJoined[0].handoffStatus, 'agent_joined');
assert.equal(flatJoined[0].disposition.happened, true);

// ---------- Phase 4: disposition screens and metrics ----------
const funnelSet = [
  joined, dispClosed, dispNoAgent, dispFailed, dispMissed, dispUnneeded,
  dispThreeThenJoin, csatNoNeverTyped, supportOffer, offerAfterHours,
];
const funnelSum = summarize(funnelSet);
assert.ok(funnelSum.funnel.agentJoined <= funnelSum.funnel.requested);
assert.ok(funnelSum.funnel.requested <= funnelSum.funnel.needed + funnelSum.funnel.unneededRequestedChats);
assert.equal(funnelSum.funnel.didntHappen, funnelSum.funnel.neededOrRequested - funnelSum.funnel.agentJoined);
assert.equal(
  funnelSum.funnel.didntHappenRows.reduce((n, r) => n + r.chats, 0),
  funnelSum.funnel.neededOrRequested - funnelSum.funnel.agentJoined,
);
const dashHappened = dashboardKpis(funnelSet);
assert.equal(dashHappened.handshake_done, funnelSet.filter((c) => c.engaged && c.disposition && c.disposition.happened).length);
assert.deepEqual(reportIdentityErrors(reportRows(funnelSet, { hideTests: false }).total), []);

assert.equal(outcomeLabel({ hasEval: true, outcome: 'resolved', disposition: { happened: true } }), 'Agent joined');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'resolved', disposition: { happened: false } }), 'Resolved by bot');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'partially_resolved', disposition: { happened: false } }), 'Partly resolved by bot');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'no_query', disposition: { happened: false } }), 'No query');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'unresolved', disposition: { happened: false } }), 'Not resolved');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'handed_off', disposition: { happened: false } }), 'Not resolved: handoff didn\'t happen');
assert.equal(outcomeLabel({ hasEval: true, outcome: 'handoff_closed_hours', disposition: { happened: false } }), 'Not resolved: handoff didn\'t happen');
assert.equal(outcomeLabel({ hasEval: false, outcome: 'handed_off', disposition: { happened: false } }), 'Not evaluated');

for (const c of [...funnelSet, evalPlansCallback, evalCustomerCare, evalOfferTagged, dispLeft, dispNotSent, dispWaiting]) {
  const d = c.disposition || {};
  if (d.needed && d.needed !== 'not_needed' && !d.happened) {
    assert.ok(d.notHappenedReason, `needed and not happened with no notHappenedReason (${c.id})`);
  }
}

const agentOtherReply = makeChat({
  parts: ['User: connect me to support', toolBlock('Request sent')],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:30', 'Gul Khan EXT (Agent): Done from our side.'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:01:00', 'agent_handoff.feedback_prompt'],
    ['06:01:10', 'Customer: can you call me'],
  ]),
});
assert.match(agentCsatReason(agentOtherReply), /Employer wrote something else: "can you call me"/);
assert.match(cleanTranscript(agentOtherReply), /\[reply to the CSAT question, not counted\]/);
assert.equal(agentCsatReason({ agentSessions: [] }), '—');
assert.match(agentCsatReason(csatYes), /Clicked Yes/);
assert.match(agentCsatReason(csatYes), /agent asked for a Yes/);
assert.match(cleanTranscript(csatYes), /\[CSAT answer: Yes \(button\)\]/);

const failedThenJoin = makeChat({
  parts: [
    'User: connect me to support',
    toolBlock('Human support is temporarily unavailable.', 800),
    'User: still waiting please connect',
    toolBlock('Request sent', 1500),
    'AI agent: Let me connect you with our support team.',
  ],
  humanTranscript: [
    '[2026-12-05T06:01:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:01:01.000Z] agent_handoff.failed',
    '[2026-12-05T06:02:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:02.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:03.000Z] Amit (Agent): Hello.',
  ].join('\n'),
});
assert.equal(failedThenJoin.handoffRequests.length, 2);
assert.equal(failedThenJoin.handoffRequests.filter((r) => r.source === 'session_only').length, 0);
assert.equal(failedThenJoin.handoffRequests[0].result, 'freshchat_failed');
assert.equal(failedThenJoin.handoffRequests[1].happened, true);
assert.match(cleanTranscript(failedThenJoin), /\[Handoff requested · Freshchat failed\][\s\S]*\[Handoff requested · Agent joined\]/);

const handedBack = makeChat({
  parts: [
    'User: connect me to support',
    toolBlock('Request sent', 1500),
    'AI agent: Let me connect you with our support team.',
  ],
  humanTranscript: [
    '[2026-12-05T06:01:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:00.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:03.000Z] Amit (Agent): Hello.',
    '[2026-12-05T06:03:00.000Z] agent_handoff.external_data',
  ].join('\n'),
  handoffAgentName: 'Amit',
});
assert.match(handedBack.agentSessions[0].transcript, /Back to the bot \(handed back by the agent\)/);
assert.doesNotMatch(handedBack.agentSessions[0].transcript, /external_data/);
assert.match(cleanTranscript(handedBack), /Back to the bot \(handed back by the agent\)/);
assert.doesNotMatch(cleanTranscript(handedBack), /external_data/);

const externalBlock = JSON.stringify({
  type: 'external_data',
  message: 'Chat handed back from Priya',
  turn_index: 4,
});
const externalDataChat = makeChat({
  parts: [
    'User: connect me to support',
    toolBlock('Request sent', 1500),
    'AI agent: Let me connect you with our support team.',
    HANDBACK,
    '[External Data]',
    externalBlock,
    'User: Not resolved',
  ],
  humanTranscript: [
    '[2026-12-05T06:01:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:00.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:03.000Z] Priya (Agent): Hello.',
    '[2026-12-05T06:03:00.000Z] agent_handoff.external_data',
    '[2026-12-05T06:03:01.000Z] agent_handoff.ai_resumed',
  ].join('\n'),
  handoffAgentName: 'Priya',
});
const botTexts = externalDataChat.messages.filter((m) => m.speaker === 'Bot').map((m) => m.text).join('\n');
assert.doesNotMatch(botTexts, /\{/);
assert.doesNotMatch(botTexts, /turn_index/);
assert.doesNotMatch(botTexts, /External Data/i);
assert.ok(externalDataChat.messages.some((m) => m.speaker === 'Platform' && /Back to the bot \(handed back by Priya\)/.test(m.text)));
assert.match(cleanTranscript(externalDataChat), /\[Back to the bot \(handed back by Priya\)\]/);
assert.doesNotMatch(cleanTranscript(externalDataChat), /turn_index/);
assert.doesNotMatch(cleanTranscript(externalDataChat), /external_data/);
assert.equal(externalDataChat.agentSessions[0].wroteToBotAfter, 'Not resolved');
assert.equal(externalDataChat.agentSessions[0].handbackReply, 'no');
assert.equal(externalDataChat.agentSessions[0].askedForSupportAgain, false);

const afterHandbackHandoff = makeChat({
  parts: [
    'User: connect me',
    toolBlock('Request sent', 1500),
    '[External Data]',
    JSON.stringify({ type: 'external_data', message: 'Chat handed back from Priya' }),
    HANDBACK,
    'User: Connect with an agent',
    toolBlock('Request sent', 1500),
    'AI agent: Let me connect you with our support team.',
  ],
});
const afterReqs = afterHandbackHandoff.handoffRequests.filter((r) => r.source === 'bot');
assert.equal(afterReqs.length, 2);
assert.equal(afterReqs[1].employerText, 'Connect with an agent');
assert.equal(afterHandbackHandoff.messages[afterReqs[1].messageIndex].speaker, 'User');
assert.equal(afterHandbackHandoff.messages[afterReqs[1].messageIndex].text, 'Connect with an agent');
assert.doesNotMatch(afterHandbackHandoff.audit.flow_checks?.reasons.join(' ') || '', /No reply/);

const drChat = makeChat({
  parts: [
    'User: Accounts Receivable',
    '[DR fallback]',
    JSON.stringify({
      type: 'dr_fallback',
      details: {
        Layer: 'chat',
        'Failed provider': 'provider-a',
        Model: 'model-x',
        'Fell back to': 'provider-b',
        Event: 'timeout',
      },
    }),
    'AI agent: Here is the invoice help.',
  ],
});
assert.equal(drChat.messages.find((m) => m.speaker === 'User').text, 'Accounts Receivable');
assert.doesNotMatch(drChat.messages.find((m) => m.speaker === 'User').text, /\{/);
assert.equal(drChat.messages.filter((m) => m.speaker === 'Platform').length, 1);
assert.ok(drChat.messages.some((m) => m.speaker === 'Platform' && m.text === 'AI model unavailable; switched to the backup model'));
assert.match(cleanTranscript(drChat), /\[AI model unavailable: switched to the backup model\]/);
assert.doesNotMatch(cleanTranscript(drChat), /dr_fallback|Failed provider|provider-a|\{/);
assert.ok(drChat.systemIssues.some((s) => s.text === 'AI model fallback: provider-a → provider-b'));

const platformNote = makeChat({
  parts: [
    'User: hello',
    '[Mystery Event]',
    JSON.stringify({ type: 'mystery_event', details: { foo: 'bar' } }),
    'AI agent: Hi there.',
  ],
});
assert.equal(platformNote.messages.find((m) => m.speaker === 'User').text, 'hello');
assert.ok(platformNote.messages.some((m) => m.speaker === 'Platform' && m.text === '[Platform note: Mystery Event]'));
assert.match(cleanTranscript(platformNote), /\[Platform note: Mystery Event\]/);
assert.doesNotMatch(cleanTranscript(platformNote), /mystery_event|"foo"/);

const attachedWithHandoff = makeChat({
  parts: [
    'User: KINDLY ACTIVE MY ACCOUNT',
    '[Attached image: s.png (93 KB)]',
    toolBlock('Request sent', 1500),
    'AI agent: Let me connect you with our support team.',
    '[External Data]',
    JSON.stringify({ type: 'external_data', message: 'Chat handed back from Priya' }),
  ],
});
const attachedEmployer = attachedWithHandoff.messages.find((m) => m.speaker === 'User');
assert.match(attachedEmployer.text, /KINDLY ACTIVE MY ACCOUNT/);
assert.match(attachedEmployer.text, /\[Attached image: s\.png \(93 KB\)\]/);
assert.equal(attachedWithHandoff.handoffRequests.find((r) => r.source === 'bot')?.reason, 'file');
assert.equal(attachedWithHandoff.handoffRequests.find((r) => r.source === 'bot')?.reasonLabel, 'File or screenshot');
assert.match(cleanTranscript(attachedWithHandoff), /\[Attached image: s\.png \(93 KB\)\]/);
assert.equal(ATTACHMENT_ONLY.test('[Attached image: s.png (93 KB)]'), true);
assert.equal(ATTACHMENT_ONLY.test('[Attached file: y.pdf (288 KB)]'), true);
const imageOnly = makeChat({
  parts: ['User: [Attached image: s.png (93 KB)]', 'AI agent: How can I help?'],
});
assert.equal(ATTACHMENT_ONLY.test(imageOnly.messages.find((m) => m.speaker === 'User').text), true);

assert.equal(plainEvaluatorText('CREATE_LEAD failed after GET_JOB_STATUS; WRONG_ANSWER'), 'a sales lead failed after a job status lookup; Wrong answer');
assert.equal(plainEvaluatorText('Tried agent_handoff then apna_chat_query and request_csat'), 'Tried a handoff then a lookup and the CSAT request');
assert.match(plainEvaluatorText('GET_VERIFICATION GET_CREDITS JOB_LEVEL_INSIGHTS'), /a verification lookup/);
assert.match(plainEvaluatorText('GET_VERIFICATION GET_CREDITS JOB_LEVEL_INSIGHTS'), /a credits lookup/);
assert.match(plainEvaluatorText('GET_VERIFICATION GET_CREDITS JOB_LEVEL_INSIGHTS'), /a job insights lookup/);

const evalCodes = makeChat({
  parts: ['User: make a lead', 'AI agent: Done.'],
  summary: 'Bot called CREATE_LEAD then agent_handoff.',
  whatWentWrong: 'GET_JOB_STATUS returned WRONG_ANSWER',
  fixSuggestion: 'Retry GET_VERIFICATION before request_csat',
  evaluationTurns: [{
    turn: 1,
    user_input: 'make a lead',
    bot_output: 'Done.',
    what_went_wrong: 'CREATE_LEAD then TOOL_ERROR',
    tags: ['TOOL_ERROR'],
    turn_score: 2,
  }],
});
assert.equal(evalCodes.summary, 'Bot called a sales lead then a handoff.');
assert.equal(evalCodes.whatWentWrong, 'a job status lookup returned Wrong answer');
assert.equal(evalCodes.fixSuggestion, 'Retry a verification lookup before the CSAT request');
assert.equal(evalCodes.turns[0].whatWentWrong, 'a sales lead then Lookup failed');
const evalAudit = auditRows([evalCodes], {});
const summaryCol = AUDIT_HEADERS.indexOf('summary');
assert.equal(evalAudit[1][summaryCol], 'Bot called a sales lead then a handoff.');
assert.doesNotMatch(evalAudit[1].join(' '), /CREATE_LEAD|GET_JOB_STATUS|WRONG_ANSWER|agent_handoff|request_csat/);

assert.equal(METRICS.askedForAYes.base, 'of agent sessions');
assert.equal(displayPlatformLine({
  speaker: 'Platform',
  kind: 'agent_handback',
  text: 'Back to the bot (handed back by Priya)',
}, {}), '[Back to the bot (handed back by Priya)]');

for (const tag of EVALUATOR_TAGS) {
  assert.ok(FAILURE_TAG_LABEL[tag], `missing label for tag ${tag}`);
  assert.doesNotMatch(FAILURE_TAG_LABEL[tag], /_/);
  assert.equal(plainLabel(tag, FAILURE_TAG_LABEL), FAILURE_TAG_LABEL[tag]);
}
for (const intent of EVALUATOR_INTENTS) {
  assert.ok(INTENT_LABEL[intent], `missing label for intent ${intent}`);
  assert.doesNotMatch(INTENT_LABEL[intent], /_/);
  assert.equal(plainLabel(intent, INTENT_LABEL), INTENT_LABEL[intent]);
}
for (const [key, text] of Object.entries(EVALUATOR_CHECK_LABEL)) {
  assert.doesNotMatch(text, /_/);
  assert.equal(plainLabel(key, EVALUATOR_CHECK_LABEL), text);
}
assert.doesNotMatch(plainLabel('UNKNOWN_SNAKE_TAG'), /_/);
assert.equal(plainLabel('UNKNOWN_SNAKE_TAG'), 'Unknown snake tag');
assert.doesNotMatch(plainLabel('job_status'), /_/);
assert.doesNotMatch(plainLabel(''), /_/);
assert.equal(METRICS.bot_csat_triggered.label, 'Total CSAT triggered for bot conversation');
assert.equal(METRICS.medianChatLength.label, 'Median chat length');
assert.equal(METRICS.bot_csat_yes.label, 'CSAT Yes');
assert.equal(METRICS.bot_csat_yes.group, 'Bot CSAT');
assert.equal(METRICS.bot_csat_yes_inactive.label, 'CSAT Yes');
assert.equal(METRICS.bot_csat_yes_inactive.group, 'Bot CSAT after inactivity');
assert.equal(METRICS.bot_csat_yes_ack.label, 'CSAT Yes');
assert.equal(METRICS.bot_csat_after_ack.label, 'Total CSAT triggered for bot conversation after acknowledgement');
assert.equal(DASHBOARD_GROUPS.find((g) => g.id === 'bot_ack').title, 'Total CSAT triggered for bot conversation after acknowledgement');
assert.equal(DASHBOARD_GROUPS.find((g) => g.id === 'bot_question').title, 'Total CSAT triggered for bot conversation, asked by the bot');
assert.equal(DASHBOARD_GROUPS.find((g) => g.id === 'bot_other').title, 'Total CSAT triggered for bot conversation after another trigger');
assert.equal(METRICS.bot_csat_asked_by_bot.label, 'Total CSAT triggered for bot conversation, asked by the bot');
assert.equal(METRICS.bot_csat_after_other.label, 'Total CSAT triggered for bot conversation after another trigger');
assert.equal(DASHBOARD_FIELDS.find((f) => f.key === 'bot_csat_yes_ack').header, 'Bot CSAT after acknowledgement · CSAT Yes');
assert.match(METRICS.medianChatLength.help, /BlueMachines duration; includes waiting for an agent and idle time/);
assert.equal(METRICS.inAuditQueue.base, 'of chats where the employer responded');
assert.equal(METRICS.overviewAgentCsat.label, 'Human connect CSAT');
assert.equal(METRICS.human_csat_yes.label, 'CSAT Yes');
assert.equal(METRICS.human_csat_yes.group, 'Human connect CSAT');
assert.equal(METRICS.typed_chats.label, 'Chats where employer responded');
assert.equal(METRICS.handshake_done.label, 'No. of Handshake done working hrs');
assert.equal(METRICS.needsCheck.label, 'Needs a check');
assert.equal(METRICS.total_chats.label, 'Total Chats');
assert.equal(matchesCsatFilter('yes', 'typed', 'asked'), true);
assert.equal(matchesCsatFilter('not_asked', null, 'asked'), false);
assert.equal(matchesCsatFilter('yes', 'typed', 'typed'), true);
assert.equal(matchesCsatFilter('yes', 'button', 'typed'), false);
{
  const q = botQuality([
    { engaged: true, hasEval: true, primaryIntent: 'job_status', botScorePct: 80, failureTags: ['WRONG_ANSWER'], disposition: { needed: 'employer_asked', happened: false }, outcome: 'unresolved', alerts: ['x'] },
    { engaged: true, hasEval: true, primaryIntent: 'job_status', botScorePct: 60, failureTags: ['WRONG_ANSWER'], disposition: { needed: 'not_needed', happened: false }, outcome: 'resolved', alerts: [] },
  ]);
  assert.equal(q.topics[0].chats, 2);
  assert.equal(q.topics[0].topFailure, 'WRONG_ANSWER');
  assert.equal(q.tags[0].name, 'WRONG_ANSWER');
  assert.equal(q.tags[0].count, 2);
}
assert.ok(!CATEGORIES.find((c) => c.key === 'flow_checks').rule.includes('AFTER_HOURS_WRONG'));
assert.equal(lookupLabel('job_status'), 'Job status lookup');
assert.equal(lookupLabel('verification'), 'Verification lookup');
assert.equal(lookupLabel('credits'), 'Credits lookup');
assert.equal(lookupLabel('performance'), 'Performance lookup');
assert.equal(lookupLabel('lead'), 'Sales lead');
assert.equal(lookupLabel('handoff'), 'Handoff');
assert.equal(lookupLabel('CREATE_LEAD'), 'Sales lead created');
assert.equal(lookupLabel('GET_JOB_STATUS'), 'Job status lookup');
assert.equal(lookupLabel('GET_VERIFICATION'), 'Verification lookup');
assert.equal(lookupLabel('GET_CREDITS'), 'Credits lookup');
assert.equal(lookupLabel('JOB_LEVEL_INSIGHTS'), 'Job insights lookup');
assert.doesNotMatch(lookupLabel('CREATE_LEAD'), /_/);
assert.doesNotMatch(lookupLabel('job_status'), /_/);
assert.equal(plainLabel('english', LANGUAGE_LABEL), 'English');
assert.equal(plainLabel('hinglish', LANGUAGE_LABEL), 'Hinglish');
assert.equal(plainLabel('hindi', LANGUAGE_LABEL), 'Hindi');
assert.equal(displayPlatformLine({ speaker: 'Platform', kind: 'inactivity_message', text: 'Are you still there?' }, {}), '[Platform: Are you still there?]');
assert.equal(displayPlatformLine({ speaker: 'Platform', kind: 'csat_question', text: 'Was your query resolved?' }, { botCsatTrigger: 'timer' }), '[Platform asked: Was your query resolved? (after inactivity)]');
assert.equal(displayPlatformLine({ speaker: 'User', kind: 'csat_click', text: 'No' }, {}), '[Employer clicked No]');
assert.equal(displayPlatformLine({ speaker: 'Platform', kind: 'idle_timeout', text: 'Chat idle timeout' }, {}), '[Chat closed after inactivity]');
assert.equal(displayPlatformLine({ speaker: 'User', kind: 'inactivity_timer', text: 'Inactivity timer: INACTIVITY_MESSAGE after 180s of silence' }, {}), '');
assert.equal(displayPlatformLine({ speaker: 'User', text: 'Inactivity timer: CSAT_QUESTION after 300s of silence' }, {}), '');
assert.equal(displayPlatformLine({ speaker: 'User', text: 'hello' }, {}), null);

const loopTagged = makeChat({
  parts: ['User: hi', 'AI agent: Welcome to Apna Support.'],
});
loopTagged.failureTags = ['REPEATED_ANSWER'];
loopTagged.hasEval = true;
runAudit([loopTagged]);
assert.match(loopTagged.audit.loop.reasons.join(' '), /Repeated answer/);
assert.doesNotMatch(loopTagged.audit.loop.reasons.join(' '), /REPEATED_ANSWER/);
assert.equal(summarize([
  { engaged: true, durationSeconds: 10, categories: [], audit: {}, handoffRequests: [], disposition: {}, turns: [], resolveAnswers: [] },
  { engaged: true, durationSeconds: 20, categories: [], audit: {}, handoffRequests: [], disposition: {}, turns: [], resolveAnswers: [] },
  { engaged: true, durationSeconds: 100, categories: [], audit: {}, handoffRequests: [], disposition: {}, turns: [], resolveAnswers: [] },
]).medianConversationSeconds, 20);

const reviewId = 'ui2-review-chat';
setReview(reviewId, {
  result: 'pass', owner: 'agent', note: 'looks fine', by: 'Robin', at: '2026-12-08T10:00:00.000Z',
});
assert.equal(auditorFields(getReview(reviewId)).audit_result, 'Pass');
assert.equal(auditorFields(getReview(reviewId)).issue_owner, 'Agent');
assert.equal(auditorFields(null).audit_result, '');
assert.equal(importReviews([
  ['conversation_id', 'audit_result', 'issue_owner', 'auditor_notes', 'audited_by', 'audit_date'],
  [reviewId, 'Critical', 'Bot prompt', 'old', 'Sam', '2026-12-01'],
]), 0);
assert.equal(getReview(reviewId).result, 'pass');
assert.equal(importReviews([
  ['conversation_id', 'audit_result', 'issue_owner', 'auditor_notes', 'audited_by', 'audit_date'],
  [reviewId, 'Critical', 'Bot prompt', 'worse', 'Sam', '2026-12-09'],
]), 1);
assert.equal(getReview(reviewId).result, 'critical');
assert.equal(auditorFields(getReview(reviewId)).audit_result, 'Critical');
assert.equal(REVIEW_RESULTS.minor, 'Minor issue');
assert.equal(REVIEW_OWNERS.handoff_routing, 'Handoff & routing');
assert.equal(REVIEW_OWNERS.platform, 'Platform or system');
assert.equal(REVIEW_OWNERS.policy, 'Policy or process');

const flagged = makeChat({ parts: ['User: I need a human now', 'AI agent: Let me connect you.'] });
flagged.alerts = ['not handed off'];
flagged.botCsat = 'no';
flagged.agentCsat = null;
flagged.disposition = { needed: 'employer_asked', requested: 'bot', happened: false, oooHandling: 'missing_message' };
assert.equal(matchesView(flagged, 'alerts', null), true);
assert.equal(matchesView(flagged, 'unreviewed', null), true);
assert.equal(matchesView(flagged, 'unreviewed', getReview(reviewId)), false);
assert.equal(matchesView(flagged, 'no_handoff', null), true);
assert.equal(matchesView(flagged, 'csat_no', null), true);
assert.equal(matchesView(flagged, 'ooo', null), true);
assert.equal(matchesView({ alerts: [], botCsat: 'yes', agentCsat: 'yes', disposition: { needed: 'not_needed', requested: 'not_needed', happened: false } }, 'no_handoff', null), false);
assert.equal(matchesView({ alerts: [], disposition: { oooHandling: 'correct' } }, 'ooo', null), false);

const reviewedChat = makeChat({ parts: ['User: hello', 'AI agent: Hi.'] });
setReview(reviewedChat.id, {
  result: 'major', owner: 'bot_prompt', note: 'wrong answer', by: 'Robin', at: '2026-12-08T12:00:00.000Z',
});
const filled = auditRows([reviewedChat], { reviews: allReviews() });
const resultCol = AUDIT_HEADERS.indexOf('audit_result');
const ownerCol = AUDIT_HEADERS.indexOf('issue_owner');
const notesCol = AUDIT_HEADERS.indexOf('auditor_notes');
assert.equal(filled[1][resultCol], 'Major issue');
assert.equal(filled[1][ownerCol], 'Bot prompt');
assert.equal(filled[1][notesCol], 'wrong answer');
const blankAudit = auditRows([reviewedChat], {});
assert.equal(blankAudit[1][resultCol], '');

// 8 Dec export (bm-transcripts-1x3fg8o) fixes
// 1. BlueMachines' reply to a CSAT "No" is a platform line, never a bot connect line or raw closed text (6b18185203e86b0ba2d300af)
const csatNoReply = v124({
  parts: [
    'User: i want to active house keeping job live',
    'AI agent: Your Housekeeping Attendant job is under review.',
    'User: ok',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Let me connect you with our support team.',
    'AI agent: Human support is closed right now and reopens at 9:00 AM on Wednesday (Asia/Kolkata).',
  ],
});
const csatNoReplyReasons = csatNoReply.audit.flow_checks?.reasons.join(' ') || '';
assert.doesNotMatch(csatNoReplyReasons, /Connect line without a real handoff/);
assert.doesNotMatch(csatNoReplyReasons, /raw support-closed text/);
assert.equal(csatNoReply.messages.find((m) => /^Sorry about that\./.test(m.text)).kind, 'csat_no_reply');
assert.equal(csatNoReply.handoffRequests[0].source, 'csat_no');
// The same words from the bot with anything else in the message stay a bot connect line
assert.match('Sorry about that. Let me connect you with our support team so they can check.', BOT_LINES.handoff);

// 2. Hinglish connect line with no handoff call (6b18013966b88575d12500b2)
const hinglishConnect = makeChat({
  parts: [
    'User: mere 2 job credit minus ho gaye hai but job post nahi hui',
    queryBlock('GET_CREDITS', 'mere 2 job credit minus ho gaye hai but job post nahi hui', JSON.stringify({ intent: 'GET_CREDITS', context: { accounts: [] } })),
    'AI agent: Aapke account mein 6 job posting credits available hain.\n\nMain aapko support agent se connect kar raha hoon taaki woh is issue ko check kar sake.',
  ],
});
assert.match(hinglishConnect.audit.flow_checks.reasons.join(' '), /Connect line without a real handoff/);
assert.match('Main aapko support team se connect kar rahi hoon.', BOT_LINES.handoff);

// 3. Composed or Hinglish 30-minute answer on a delayed review (6b17f60c2fcab359503cd3c2); "about 30 minutes" is not it
const hinglishThirty = makeChat({
  parts: [
    'User: Job live kro yaar',
    queryBlock('GET_JOB_STATUS', 'Job live kro yaar', reviewOutput('15 Oct 2026, 09:00 AM IST')),
    'AI agent: Aapka Insurance Agent job abhi under review hai. Is process mein usually around 30 minutes lagte hain.',
  ],
});
assert.match(hinglishThirty.audit.flow_checks.reasons.join(' '), /30-minute answer for a review under way for 2 hours/);
assert.match('Isme lagbhag 30 minute lagte hain.', BOT_LINES.review30);
assert.match('Is process mein 30 minutes lag sakte hain.', BOT_LINES.review30);
assert.doesNotMatch('Edits send the job for a quick review (usually about 30 minutes).', BOT_LINES.review30);
assert.doesNotMatch('Verification takes about 30 minutes after upload.', BOT_LINES.review30);

// 4. A second CREATE_LEAD that only passes on a contact preference is allowed (v129)
const leadPreference = makeChat({
  parts: [
    'User: yearly offer plan', queryBlock('CREATE_LEAD', 'yearly offer plan', leadOutput),
    'AI agent: Our current offers are shown under View Plans on your dashboard.\n\nOur sales team will reach out to you within 24 hours.',
    'User: Kindly arrange a callback from a Tamil-speaking representative',
    queryBlock('CREATE_LEAD', 'Prefers a call in Tamil. Asked about the yearly offer plan.', leadOutput), LEAD_DONE,
  ],
});
assert.doesNotMatch(leadPreference.audit.flow_checks?.reasons.join(' ') || '', /lead calls in one chat/);
const leadWhatsapp = makeChat({
  parts: [
    'User: yearly offer plan', queryBlock('CREATE_LEAD', 'yearly offer plan', leadOutput),
    'AI agent: Our current offers are shown under View Plans on your dashboard.\n\nOur sales team will reach out to you within 24 hours.',
    'User: no call, send offers on whatsapp',
    queryBlock('CREATE_LEAD', 'Prefers WhatsApp, no call. Asked about the yearly offer plan.', leadOutput), LEAD_DONE,
    'User: also what about premium', queryBlock('CREATE_LEAD', 'also what about premium', leadOutput), LEAD_DONE,
  ],
});
assert.match(leadWhatsapp.audit.flow_checks.reasons.join(' '), /2 lead calls in one chat/);

const employerClosed = makeChat({
  parts: ['User: please close this', 'User: Idle timeout (2000s) closed the conversation'],
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:01:00', 'agent_handoff.resolved'],
    ['06:02:00', 'agent_handoff.closed'],
  ]),
});
assert.equal(employerClosed.endReason, 'employer_closed');
assert.equal(END_REASON_LABEL[employerClosed.endReason], 'Employer closed (with agent)');

const phaseClosed = makeChat({
  parts: ['User: hello'],
  handoffPhase: 'CLOSED_BY_USER',
});
assert.equal(phaseClosed.endReason, 'employer_closed');

const resolvedAndIdle = makeChat({
  parts: ['User: thanks', 'User: Idle timeout (2000s) closed the conversation'],
  handoffPhase: 'RESOLVED',
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:05:00', 'agent_handoff.resolved'],
  ]),
});
assert.equal(resolvedAndIdle.endReason, 'agent_resolved');
assert.equal(chatEndedPhrase(resolvedAndIdle), 'Agent resolved');

const neverClosed = makeChat({
  parts: ['User: hello'],
  statusType: 'COMPLETED',
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:01:00', 'Priya (Agent): Hello'],
  ]),
});
assert.equal(neverClosed.endReason, 'agent_never_closed');
assert.equal(neverClosed.agentSessions[0].outcome, 'agent_unresolved');

const timedOutIdle = makeChat({
  parts: ['User: hello', 'User: Idle timeout (2000s) closed the conversation'],
  handoffPhase: 'TIMED_OUT',
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:20:00', 'agent_handoff.timed_out'],
  ]),
});
assert.equal(timedOutIdle.endReason, 'idle_timeout');
assert.equal(chatEndedPhrase(timedOutIdle), 'idle timeout after 33 min of silence');

const timedOutOnly = makeChat({
  parts: ['User: hello'],
  handoffPhase: 'TIMED_OUT',
  humanTranscript: human([
    ['06:00:00', 'agent_handoff.requested'],
    ['06:00:10', 'agent_handoff.human_active'],
    ['06:20:00', 'agent_handoff.timed_out'],
  ]),
});
assert.equal(timedOutOnly.endReason, 'no_end_signal');

const noEndSignal = makeChat({
  parts: ['User: hello'],
});
assert.equal(noEndSignal.endReason, 'no_end_signal');
assert.equal(chatEndedPhrase(noEndSignal), 'No end signal');

const endAudit = auditRows([employerClosed, resolvedAndIdle, neverClosed, timedOutIdle, noEndSignal], {});
const endCol = AUDIT_HEADERS.indexOf('chat_end_reason');
assert.equal(endCol, AUDIT_HEADERS.length - 1);
assert.deepEqual(endAudit.slice(1).map((row) => row[endCol]), [
  'Employer closed (with agent)',
  'Agent resolved',
  'Agent never closed',
  'Idle timeout',
  'No end signal',
]);

// CSAT No follow-up (10 Dec). Yes hands off. No and no answer do not. The older Sorry line is unchanged.
const followupLines = (answer) => [
  'AI agent: Sorry to hear that. Do you want to connect with human agent?',
  'User: CSAT follow-up asked: Sorry to hear that. Do you want to connect with human agent?',
  ...(answer ? [`User: ${answer}`, `User: CSAT follow-up answered: ${answer.toUpperCase()}`] : []),
];
const followupBase = [
  'User: How do I post a job?',
  'AI agent: Open the Jobs tab and select Post a Job.',
  'User: ok',
  csatBlock(),
  'AI agent: Was your query resolved?',
  'User: CSAT question asked: Was your query resolved?',
  'User: No',
  'User: CSAT answered: NO (NEGATIVE)',
];
const followYesAgent = v124({
  parts: [...followupBase, ...followupLines('Yes')],
  humanTranscript: [
    '[2026-12-05T06:02:00.000Z] agent_handoff.requested',
    '[2026-12-05T06:02:03.000Z] agent_handoff.human_active',
    '[2026-12-05T06:02:04.000Z] Priya (Agent): Hello, how can I help?',
  ].join('\n'),
});
const followYesOpen = v124({
  parts: [
    ...followupBase,
    ...followupLines('Yes'),
    'AI agent: You already have an open support conversation from another chat. Please continue there, or try again once it has been resolved.',
  ],
});
const followNo = v124({
  parts: [...followupBase, ...followupLines('No'), 'AI agent: Thanks for your feedback!'],
});
const followSilent = v124({
  parts: [
    'User: How do I post a job?',
    'AI agent: Open the Jobs tab and select Post a Job.',
    'User: ok',
    csatBlock(),
    'AI agent: Was your query resolved?',
    'User: CSAT question asked: Was your query resolved?',
    'User: No',
    'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Shall I connect you to someone?',
    'User: CSAT follow-up asked: Shall I connect you to someone?',
    'User: Inactivity timer: INACTIVITY_MESSAGE after 180s of silence',
  ],
});
const followReasons = (chat) => Object.values(chat.audit || {}).flatMap((item) => (item && item.reasons) || []).join(' ');
const followYesReq = followYesAgent.handoffRequests.find((r) => r.trigger === 'csat_followup_yes');
assert.ok(followYesReq);
assert.equal(followYesReq.source, 'csat_no');
assert.equal(followYesReq.result, 'agent_joined');
assert.equal(TRIGGER_LABEL[followYesReq.trigger], 'Said Yes to \'Do you want to connect with human agent?\'');
assert.equal(followYesAgent.csatFollowup, 'yes');
assert.equal(followYesAgent.userMessages, 2);
assert.equal(followYesAgent.botReplies, 1);
assert.equal(followYesAgent.messages.some((m) => m.kind === 'csat_followup_question' && m.speaker === 'Platform'), true);
assert.equal(followYesAgent.messages.some((m) => m.kind === 'csat_followup_click'), true);
assert.doesNotMatch(followReasons(followYesAgent), /CSAT follow-up|Sorry to hear that/);
assert.equal(dashboardKpis([followYesAgent]).bot_csat_no_to_human, 1);

const openReq = followYesOpen.handoffRequests.find((r) => r.trigger === 'csat_followup_yes');
assert.ok(openReq);
assert.equal(openReq.happened, false);
assert.equal(openReq.notHappenedReason, 'open_chat');
assert.equal(NOT_HAPPENED_LABEL[followYesOpen.disposition.notHappenedReason], 'Employer already has an open chat');
assert.notEqual(followYesOpen.disposition.notHappenedReason, 'other');
assert.equal(dashboardKpis([followYesOpen]).bot_csat_no_to_human, 0);
assert.equal(followYesOpen.csatFollowup, 'yes');

assert.equal(followNo.handoffRequests.some((r) => r.source === 'csat_no'), false);
assert.equal(followNo.disposition.needed, 'not_needed');
assert.equal(followNo.disposition.requested, 'not_needed');
assert.equal(followNo.csatFollowup, 'no');
assert.equal(followNo.userMessages, 2);
assert.equal(followNo.botReplies, 1);
assert.equal(reportCategory(followNo), 'BOT resolved');
assert.equal(dashboardKpis([followNo]).handshake_needed_or_requested, 0);
assert.equal(dashboardKpis([followNo]).handshake_failed_wh, 0);
assert.doesNotMatch(followReasons(followNo), /No reply after|CSAT follow-up|Not passed to support/);

assert.equal(followSilent.messages.find((m) => /Shall I connect/.test(m.text)).kind, 'csat_followup_question');
assert.equal(followSilent.handoffRequests.some((r) => r.source === 'csat_no'), false);
assert.equal(followSilent.disposition.needed, 'not_needed');
assert.equal(followSilent.csatFollowup, 'na');
assert.equal(followSilent.botReplies, 1);
assert.doesNotMatch(followReasons(followSilent), /CSAT follow-up|Shall I connect/);

assert.equal(csatNoReply.csatFollowup, null);
assert.equal(csatNoReply.handoffRequests[0].trigger, 'csat_no');
assert.equal(TRIGGER_LABEL.csat_no, 'Said No to \'Was your query resolved?\'');

const followKpis = dashboardKpis([followYesAgent, followYesOpen, followNo, followSilent, csatNoReply]);
assert.equal(followKpis.csat_followup_yes, 2);
assert.equal(followKpis.csat_followup_no, 1);
assert.equal(followKpis.csat_followup_na, 1);
assert.equal(followKpis.csat_no_new_flow, 4);
assert.deepEqual(reportIdentityErrors(followKpis), []);
assert.equal(DASHBOARD_GROUPS.find((g) => g.id === 'csat_followup').title, 'CSAT No follow-up');

const reportTest = spawnSync(process.execPath, [
  join(dirname(fileURLToPath(import.meta.url)), 'report.mjs'),
], { stdio: 'inherit' });
if (reportTest.status !== 0) process.exit(reportTest.status ?? 1);

const exportCheck = spawnSync(process.execPath, [
  join(dirname(fileURLToPath(import.meta.url)), 'export-check.mjs'),
  join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'export-check.csv'),
], { stdio: 'inherit' });
if (exportCheck.status !== 0) process.exit(exportCheck.status ?? 1);

// ---------- 16 Dec 2026: Text-tab prompt (v133), new welcome line, v134 rules ----------
{
  const { promptVersionOf, OLD_TEXT_PROMPT, onOrAfter } = await import('../js/versions.js');
  // The welcome line changed in BlueMachines; both wordings are the platform's, not a bot reply
  assert.match("Hi! I'm Apna Expert. I can help with your job posts, verification, credits and plans. What do you need help with today?", BOT_LINES.welcome);
  assert.match("Welcome to Apna Support! I'm an Apna Expert. Let's sort out your hiring. How can I help you today?", BOT_LINES.welcome);
  assert.doesNotMatch("Hi! I'm Apna Expert, how can I help?", BOT_LINES.welcome);

  // Before 12:40 IST on 16 Dec the web chat ran the old Text-tab prompt, whatever the evaluator version
  const morning = makeChat({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?'], interactionDate: '2026-12-16T06:00:00.000Z', evalVersion: 'v133' });
  const afternoon = makeChat({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?'], interactionDate: '2026-12-16T08:00:00.000Z', evalVersion: 'v133' });
  assert.equal(morning.promptVersion, OLD_TEXT_PROMPT);
  assert.equal(afternoon.promptVersion, 'v133');
  assert.equal(promptVersionOf({ evalVersion: 'v125', dateIST: '2026-12-10', timeIST: '10:00' }), 'v125');
  assert.equal(onOrAfter(morning, 'v126'), false);
  assert.equal(onOrAfter(morning, 'v124'), true);
  assert.equal(onOrAfter(afternoon, 'v126'), true);
  assert.equal(onOrAfter(afternoon, 'v134'), false); // 1:30 PM IST, before v134 (6:30 PM)
  const q = botQuality([morning, afternoon].map((c) => ({ ...c, engaged: true })));
  if (q && Array.isArray(q.versions)) assert.deepEqual(q.versions.map((v) => v.version).sort(), [OLD_TEXT_PROMPT, 'v133'].sort());

  const v133 = (options) => makeChat({ interactionDate: '2026-12-16T09:00:00.000Z', evalVersion: 'v133', ...options });
  // v134 counts from 16 Dec 6:30 PM IST; a v134 evaluator before then scored a v133 bot
  const v134 = (options) => makeChat({ interactionDate: '2026-12-17T09:00:00.000Z', evalVersion: 'v134', ...options });
  const earlyV134 = makeChat({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?'], interactionDate: '2026-12-16T12:30:00.000Z', evalVersion: 'v134' });
  assert.equal(earlyV134.promptVersion, 'v133');
  assert.equal(onOrAfter(earlyV134, 'v134'), false);
  assert.equal(onOrAfter(earlyV134, 'v133'), true);
  const lateV134 = makeChat({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?'], interactionDate: '2026-12-17T09:00:00.000Z', evalVersion: 'v134' });
  assert.equal(lateV134.promptVersion, 'v134');
  const noEvalLate = makeChat({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?'], interactionDate: '2026-12-17T09:00:00.000Z' });
  assert.equal(onOrAfter(noEvalLate, 'v134'), true);
  const openLoopEarly = makeChat({ interactionDate: '2026-12-16T12:30:00.000Z', evalVersion: 'v134',
    parts: ['User: connect me to an agent', toolBlock('User already has an open support conversation', 2000), "AI agent: Our support team already has your earlier request open, so I can't connect you again from this chat.",
      'User: please connect', toolBlock('User already has an open support conversation', 2000), "AI agent: Our support team already has your earlier request open, so I can't connect you again from this chat."] });
  assert.doesNotMatch(openLoopEarly.audit.flow_checks?.reasons.join(' ') || '', /Open-chat line sent/);

  // "yes resolved", "thank you", then the platform's CSAT question: expected, not a missing reply
  const ackCsat = v133({
    parts: [
      'User: why is my job not live', 'AI agent: Your job is live now.',
      'User: yes, my problem has been resolved.', 'User: thank you.',
      'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?',
    ],
  });
  assert.doesNotMatch(ackCsat.audit.flow_checks?.reasons.join(' ') || '', /No reply/);
  // A real question answered only by the CSAT question is still a missing reply
  const questionCsat = v133({
    parts: [
      'User: why is my job not live', 'AI agent: Your job is live now.',
      'User: I already submitted my GST details, why is it pending?',
      'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?',
    ],
  });
  assert.match(questionCsat.audit.flow_checks.reasons.join(' '), /No reply: Employer got no reply after "I already submitted/);

  // A message sent while waiting for the agent who then joined: the widget shows the waiting lines
  const waiting = v133({
    parts: ['User: my job is under review since yesterday', toolBlock('Request sent', 2000), 'User: Please fix this asap'],
    humanTranscript: ['[2026-12-16T09:01:00.000Z] agent_handoff.requested', '[2026-12-16T09:01:02.000Z] agent_handoff.human_active', '[2026-12-16T09:01:03.000Z] Priya (Agent): Hello'].join('\n'),
  });
  assert.doesNotMatch(waiting.audit.flow_checks?.reasons.join(' ') || '', /No reply: Employer got no reply after "Please fix this asap"/);

  // Privacy line: only for someone else's number or account
  const PRIVACY = 'AI agent: For security and privacy reasons, I can only provide account details for your own registered number.';
  const ownNumber = v133({ parts: ['User: Pls contact 9000000000', PRIVACY] });
  assert.match(ownNumber.audit.flow_checks.reasons.join(' '), /Privacy line where it does not apply \(the number is their own registered number\)/);
  assert.equal(ownNumber.audit.flow_checks.alert, 'Privacy line misfired');
  const noNumber = v133({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?', 'User: No', PRIVACY] });
  assert.match(noNumber.audit.flow_checks.reasons.join(' '), /no other number or account was named/);
  const otherAccount = v133({ parts: ['User: show me the jobs posted from 9811122233', PRIVACY] });
  assert.doesNotMatch(otherAccount.audit.flow_checks?.reasons.join(' ') || '', /Privacy line where/);
  const bareV133 = v133({ parts: ['User: 9811122233', PRIVACY] });
  assert.doesNotMatch(bareV133.audit.flow_checks?.reasons.join(' ') || '', /Privacy line where/);
  const bareV134 = v134({ parts: ['User: 9811122233', PRIVACY] });
  assert.match(bareV134.audit.flow_checks.reasons.join(' '), /a bare number is a number to be contacted on/);

  // v134: the open-chat line goes out once, and no handoff call follows it
  const OPEN = "AI agent: Our support team already has your earlier request open, so I can't connect you again from this chat. They will get back to you on it. If it's urgent, please email employersupport@apna.co.";
  const openLoop = v134({
    parts: ['User: connect me to an agent', toolBlock('User already has an open support conversation', 2000), OPEN,
      'User: please connect', toolBlock('User already has an open support conversation', 2000), OPEN],
  });
  const openReasons = openLoop.audit.flow_checks.reasons.join(' ');
  assert.match(openReasons, /Open-chat line sent 2 times/);
  assert.match(openReasons, /1 handoff call\(s\) after the open-chat line/);
  const openOnce = v134({ parts: ['User: connect me to an agent', toolBlock('User already has an open support conversation', 2000), OPEN] });
  assert.doesNotMatch(openOnce.audit.flow_checks?.reasons.join(' ') || '', /open-chat line/i);
  const openLoopV133 = v133({
    parts: ['User: connect me to an agent', toolBlock('User already has an open support conversation', 2000), OPEN,
      'User: please connect', toolBlock('User already has an open support conversation', 2000), OPEN],
  });
  assert.doesNotMatch(openLoopV133.audit.flow_checks?.reasons.join(' ') || '', /Open-chat line sent/);
}

// ---------- v135 (16 Dec 7:30 PM IST): ask before every handoff ----------
{
  // 17 Dec 11:30 AM IST, in support hours
  const v135 = (options) => makeChat({ interactionDate: '2026-12-17T06:00:00.000Z', evalVersion: 'v135', ...options });
  const OFFER = 'AI agent: Our support team can look into this for you. Would you like me to connect you with them?';
  const ASK = "AI agent: Sure, I can connect you with our support team. Could you tell me what it's about first? Most questions about jobs, verification, credits and plans can be sorted out right here.";
  const CONNECT = 'AI agent: Let me connect you with our human agent.';

  // A call with no offer and no yes is flagged
  const noAsk = v135({ parts: ['User: my job is still not live', toolBlock('', 2000), CONNECT] });
  assert.match(noAsk.audit.flow_checks.reasons.join(' '), /Handoff without asking first \(v135\)/);
  assert.equal(noAsk.audit.flow_checks.alert, 'Handoff without asking');

  // Offer, then yes, then the call: correct
  const offerYes = v135({ parts: ['User: my job is still not live', OFFER, 'User: yes', toolBlock('', 2000), CONNECT] });
  assert.doesNotMatch(offerYes.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);

  // A first request for a person gets the "what is it about" question: not a missed handoff
  const askFirst = v135({ parts: ['User: talk to agent', ASK] });
  assert.match(askFirst.audit.agent_request.reasons.join(' '), /Asked what it is about or offered support first \(v135\)/);
  assert.equal(askFirst.audit.agent_request.alert, null);
  // ...then the second request is handed off at once
  const askTwice = v135({ parts: ['User: talk to agent', ASK, 'User: just connect me to an agent', toolBlock('', 2000), CONNECT] });
  assert.doesNotMatch(askTwice.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);
  // A person asked for about a refund is handed off at once
  const refundPerson = v135({ parts: ['User: connect me to an agent, I want my refund', toolBlock('', 2000), CONNECT] });
  assert.doesNotMatch(refundPerson.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);
  // The platform's own offer after a CSAT No counts as the offer
  const platformOffer = v135({ parts: ['User: hi', 'AI agent: Hello! How can I help you today?', 'User: job not live', 'AI agent: Your job is live now.',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: No', 'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Would you like me to connect you with our support team?', 'User: yes', toolBlock('', 2000), CONNECT] });
  assert.doesNotMatch(platformOffer.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);
  // Before v135 the old rule (call at once) is not flagged
  const v134Call = makeChat({ interactionDate: '2026-12-16T13:30:00.000Z', evalVersion: 'v134', parts: ['User: my job is still not live', toolBlock('', 2000), CONNECT] });
  assert.doesNotMatch(v134Call.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);

  // From v135 the review-delayed offer for a fresh review counts as handing it off (lookup at 11:30 AM IST, 17 Dec)
  const fresh135 = (since) => JSON.stringify({ intent: 'GET_JOB_STATUS', context: { job: { status: 'under_review', under_review_since: since, verification: { verification_status: 'APPROVED', pending_steps: [] } } }, timestamp: '2026-12-17T06:00:00.000Z' });
  const freshOffer = v135({ parts: ['User: why is my job not live', queryBlock('GET_JOB_STATUS', 'why is my job not live', fresh135('17 Dec 2026, 11:25 AM IST')),
    'AI agent: Sorry for the delay. Your documents are uploaded, but the review is taking longer than usual. Our support team can check it for you. Would you like me to connect you with them?'] });
  assert.match(freshOffer.audit.flow_checks.reasons.join(' '), /Handoff for a review only 5 minutes old/);
  const freshAnswer = v135({ parts: ['User: why is my job not live', queryBlock('GET_JOB_STATUS', 'why is my job not live', fresh135('17 Dec 2026, 11:25 AM IST')),
    'AI agent: Your job is under review. It usually takes around 30 minutes.'] });
  assert.doesNotMatch(freshAnswer.audit.flow_checks?.reasons.join(' ') || '', /Handoff for a review only/);
  // Platform CSAT asked again right after a Yes (End Chat question)
  const csatTwice = v135({ parts: ['User: how do I post a job', 'AI agent: Click Post a Job under Jobs.',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: Yes', 'User: CSAT answered: YES (POSITIVE)', 'AI agent: Thanks for your feedback!',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?'] });
  assert.match(csatTwice.audit.flow_checks.reasons.join(' '), /CSAT question repeated right after the employer answered it/);
  // Bot CSAT straight after a handback
  const csatAfterBack = v135({ parts: ['User: my job is still not live', OFFER, 'User: yes', toolBlock('', 2000), CONNECT,
    'Platform: Back to the bot (handed back by Live Support Specialist; 10 turn(s) of support context given to the assistant)',
    'AI agent: Hope the support team has resolved your queries. I can continue to help you from here',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?'] });
  assert.ok(csatAfterBack.messages.some((m) => m.kind === 'agent_handback'), 'handback line parsed');
  assert.match(csatAfterBack.audit.flow_checks.reasons.join(' '), /Bot CSAT question straight after the handback/);
  // Out of hours (9:30 PM IST), an evaluated v135 chat: a support offer is flagged by the tool itself
  const lateOffer = makeChat({ interactionDate: '2026-12-17T16:00:00.000Z', evalVersion: 'v136', parts: ['User: unable to edit my job', OFFER] });
  assert.match(lateOffer.audit.flow_checks.reasons.join(' '), /Support offer outside support hours \(chat started 21:30\)/);
  const lateAsk = makeChat({ interactionDate: '2026-12-17T16:00:00.000Z', evalVersion: 'v136', parts: ['User: talk to agent', ASK] });
  assert.match(lateAsk.audit.flow_checks.reasons.join(' '), /Support offer outside support hours/);
  // 8:45 AM start: only flagged when support answered "closed"
  const earlyOffer = makeChat({ interactionDate: '2026-12-17T03:15:00.000Z', evalVersion: 'v136', parts: ['User: unable to edit my job', OFFER] });
  assert.doesNotMatch(earlyOffer.audit.flow_checks?.reasons.join(' ') || '', /Support offer outside support hours/);
  // "agent" meaning someone else or the bot is not a request for a person
  const thirdParty = v135({ parts: ['User: Salary mentioned by agent is 15k but I have mentioned much higher', 'AI agent: You can change the salary from Edit Job.'] });
  assert.equal(thirdParty.audit.agent_request?.alert ?? null, null);
  const botLanguage = v135({ parts: ['User: I want agent to speak in English not Hindi', 'AI agent: Sure! I will continue in English. How can I help you today?'] });
  assert.equal(botLanguage.audit.agent_request?.alert ?? null, null);
  const realAsk = v135({ parts: ['User: connect me to an agent please', 'AI agent: You can change the salary from Edit Job.'] });
  assert.notEqual(realAsk.audit.agent_request?.alert ?? null, null);
  // v136 counts from 16 Dec 11:07 PM IST; a v136 evaluator before then scored a v135 bot
  const { promptVersionOf: pv } = await import('../js/versions.js');
  assert.equal(pv({ evalVersion: 'v136', dateIST: '2026-12-16', timeIST: '22:30' }), 'v135');
  assert.equal(pv({ evalVersion: 'v136', dateIST: '2026-12-16', timeIST: '23:10' }), 'v136');
  assert.equal(pv({ evalVersion: 'v136', dateIST: '2026-12-17', timeIST: '13:40' }), 'v136');
  assert.equal(pv({ evalVersion: 'v136', dateIST: '2026-12-17', timeIST: '14:00' }), 'v137');
  // The reason of a call made on a yes comes from the turn that got the offer
  const refundOffer = v135({ parts: ['User: I want a refund for my plan',
    'AI agent: I sincerely apologize for the inconvenience and frustration this has caused you.\n\nOur support team can look into your refund request. Would you like me to connect you with them?',
    'User: yes', toolBlock('', 2000), CONNECT] });
  assert.equal(refundOffer.handoffRequests[0].reason, 'refund_payment');
  // V342: a CSAT No gets the platform's offer ("Send message"); only the bot's own call on a yes is a handoff
  const reasonBlock = (reason) => `[Tool: agent_handoff]\n${JSON.stringify({ details: { 'Tool name': 'agent_handoff', 'Tool input': JSON.stringify({ reason }), Output: '' }, metrics: ['Latency: 2000ms'] })}`;
  const csatOffer = v135({ parts: ['User: how do I see applicants', 'AI agent: Open the job and check All Candidates.', 'User: ok',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: No', 'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Would you like me to connect you with our support team?',
    'User: yes', reasonBlock('bot_could_not_answer'), CONNECT] });
  assert.ok(csatOffer.messages.some((m) => m.kind === 'csat_no_offer'), 'CSAT No offer line parsed as a platform line');
  assert.equal(csatOffer.handoffRequests.filter((r) => r.source === 'csat_no').length, 0, 'no platform handoff for the offer');
  assert.equal(csatOffer.handoffRequests.filter((r) => r.source === 'bot').length, 1);
  assert.equal(csatOffer.handoffRequests[0].reason, 'csat_no');
  assert.doesNotMatch(csatOffer.audit.flow_checks?.reasons.join(' ') || '', /Handoff without asking/);
  const { handoffReasonCodes } = await import('../js/exports.js');
  assert.equal(handoffReasonCodes(csatOffer), 'bot_could_not_answer');
  const csatOfferNo = v135({ parts: ['User: how do I see applicants', 'AI agent: Open the job and check All Candidates.', 'User: ok',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: No', 'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Would you like me to connect you with our support team?',
    'User: no', 'AI agent: Thank you for choosing Apna! Have a great day. Let me know if you need anything else.'] });
  assert.equal(csatOfferNo.handoffRequests.length, 0, 'a no to the CSAT offer is not a handoff');
  assert.doesNotMatch((csatOfferNo.alerts || []).join(' '), /Not passed to support/);
  assert.match(csatOfferNo.audit.unresolved.reasons.join(' '), /offered support; the employer declined/);
  const csatOfferQuestion = v135({ parts: ['AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: No', 'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Would you like me to connect you with our support team?',
    'User: database is not unlocking', 'AI agent: To unlock candidates, buy Database Credits under View Plans.'] });
  assert.doesNotMatch((csatOfferQuestion.alerts || []).join(' '), /Not passed to support/);
  const csatOfferYesIgnored = v135({ parts: ['User: how do I see applicants', 'AI agent: Open the job and check All Candidates.',
    'AI agent: Was your query resolved?', 'User: CSAT question asked: Was your query resolved?', 'User: No', 'User: CSAT answered: NO (NEGATIVE)',
    'AI agent: Sorry about that. Would you like me to connect you with our support team?',
    'User: yes', 'AI agent: Open the job and check All Candidates.'] });
  assert.match((csatOfferYesIgnored.alerts || []).join(' '), /Yes to the CSAT offer not handed off/);
}

console.log('All synthetic handoff, flow-rule and agent CSAT tests passed.');
