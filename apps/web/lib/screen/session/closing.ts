// ── Closing sequence (Screen-scoped, isomorphic) — #4 real-user bug ────────
// wrap-up signal → "do you have any questions for me?" → honest answer(s) →
// sign-off. The candidate-question segment is UNSCORED: its transcript lines
// carry segment 'closing_qa', which every scorer excludes (see
// UNSCORED_SEGMENTS). Copy lives here so it can be tuned in one place.

import { identityBlock, type SessionIdentity } from '@/lib/screen/session/identity'

/** Transcript segments that never reach competency scoring. */
export const UNSCORED_SEGMENTS: readonly string[] = ['logistics', 'closing_qa']
export const isScoredSegment = (segment?: string) => !segment || !UNSCORED_SEGMENTS.includes(segment)

export const CLOSING_ASK = 'Before we finish, do you have any questions for me?'
export const CLOSING_ANYTHING_ELSE = 'Anything else you would like to ask?'
export const CLOSING_MAX_QUESTIONS = 2          // time-up: 1
export const CLOSING_REPLY_TIMEOUT_MS = 15000

// ── Dynamic, outcome-neutral closing (wrap-up + sign-off) ───────────────────
// Varies with the interview itself — how long it ran, how much ground it
// covered, the candidate's time of day — and is seeded by the interview id, so
// two candidates rarely hear the same closing but one interview is stable.
// EVERY variant is outcome-neutral: it thanks the candidate by their own name,
// acknowledges their time/effort (never the quality of their answers), gives
// honest next steps without implying a decision, and signs off warmly. No
// model call: zero latency and no chance of an off-script judgement.
// closingIsNeutral() is the guard the tests run over every variant.

export interface ClosingFactors {
  firstName: string     // the CANDIDATE's own first name
  timeUp: boolean       // ended on the clock rather than the question list
  minutes: number       // minutes since the warm-up began
  answered: number      // scored questions the candidate answered
  areas: number         // distinct sections / topic areas covered
  partOfDay?: string    // candidate's local 'morning' | 'afternoon' | 'evening'
  seed: string          // interview id — stable per interview, varies across candidates
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
const pickFor = <T,>(seed: string, slot: string, xs: readonly T[]): T => xs[hash(`${seed}:${slot}`) % xs.length]

const THANKS = (n: string) => [`Thank you, ${n}.`, `Thanks, ${n}.`, `Thank you for that, ${n}.`, `Thanks very much, ${n}.`] as const
const END_LIST = ['That brings us to the end of my questions.', "That's all the questions I had for you today.", 'That wraps up the questions from my side.', "And that's the last of my questions."] as const
const END_TIME = ["That's the time we have for the questions today.", "We've reached the end of our time for questions.", "That's us at time for the questions today."] as const
// Scope — about the CONVERSATION (breadth, time given), never about how well they did.
const WIDE = ['We went across quite a few different areas today.', 'We covered a number of different topics today.', 'We moved through several different areas in this conversation.'] as const
const LONG = ['Thank you for the time and attention you have given this.', "I appreciate the time you've put into this conversation.", 'Thanks for staying with me through the whole conversation.'] as const
const BRIEF = ['I appreciate you walking me through your experience.', 'Thanks for taking me through your work.', 'I appreciate you sharing how you approach things.'] as const

/** Wrap-up line before "any questions for me?" — varies, never signals the outcome. */
export function wrapLine(f: ClosingFactors): string {
  const n = f.firstName || 'there'
  const thanks = pickFor(f.seed, 'thanks', THANKS(n))
  const end = pickFor(f.seed, 'end', f.timeUp ? END_TIME : END_LIST)
  // Breadth first, then time given; a short session just thanks them for sharing.
  const scope = f.areas >= 3 || f.answered >= 6 ? pickFor(f.seed, 'scope', WIDE)
    : f.minutes >= 18 ? pickFor(f.seed, 'scope', LONG)
    : pickFor(f.seed, 'scope', BRIEF)
  return `${thanks} ${end} ${scope}`
}

const AGAIN = (n: string) => [`Thanks again, ${n}.`, `Thank you again, ${n}.`, `Thanks once more for your time, ${n}.`] as const
// Honest next steps — the hiring team reviews and decides; nothing implied either way.
const NEXT = [
  'The hiring team will review this conversation and be in touch about next steps.',
  'Everything from today goes to the hiring team, and they will reach out about next steps.',
  'The hiring team reviews each conversation and will get in touch about what comes next.',
] as const
const BYE = (part?: string) => {
  const p = part === 'morning' || part === 'afternoon' || part === 'evening' ? part : 'day'
  return [`Enjoy the rest of your ${p}.`, `Take care, and have a good ${p}.`, 'All the best, and take care.', `Wishing you a good rest of your ${p}.`] as const
}

/** Final line — varies, never signals the outcome. */
export function signOff(f: ClosingFactors): string {
  const n = f.firstName || 'there'
  return `${pickFor(f.seed, 'again', AGAIN(n))} ${pickFor(f.seed, 'next', NEXT)} ${pickFor(f.seed, 'bye', BYE(f.partOfDay))}`
}

/** Outcome / judgement language a closing must never contain (tests run every variant through this). */
const VALENCE = /\b(great job|well done|good job|impressive|impressed|excellent|outstanding|strong (answers?|candidate|performance)|weak|poor|did (great|well|badly)|nailed|unfortunately|regret|next round|move (you )?forward|moving forward with|proceed|selected|shortlist|rejected|not (a|the right) fit|good fit|great fit|congratulations|pass(ed)?|fail(ed)?|thoughtful(ly)?)\b/i
export const closingIsNeutral = (line: string) => !VALENCE.test(line)

/** "No", "nothing", "I'm good", "that's all" → no (more) questions. */
export function noQuestions(reply: string): boolean {
  const t = reply.toLowerCase().replace(/[^a-z' ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return true
  if (t.split(' ').length > 12) return false
  return /^(no|nope|nah|not really|none|nothing|no questions?|i'?m good|i'?m fine|all good|that'?s (all|it)|i think that'?s (all|it)|no that'?s (all|it)|not at the moment|not right now|no thanks?( you)?|nothing (else|more|for now))\b/.test(t) && !/\?|\b(what|how|when|why|who|which|can|could|will|would|is|are|do|does)\b.*\b(you|team|role|process|company|next)\b/.test(t)
}

export const closingAnswerSystem = (id: SessionIdentity) =>
  `You are ${id.interviewer}, the AI interviewer, answering a candidate's question at the very end of a screening interview. ` +
  `${identityBlock(id)}\n` +
  `Be warm, brief and HONEST. Rules:\n` +
  `- 1-3 short spoken sentences (under 60 words). Plain speech, no lists, no emoji, no stage directions.\n` +
  `- You do NOT know the outcome, the timeline, the salary, the team, the interviewers, or anything about the company beyond the role title. NEVER invent specifics (no "within a week", no numbers, no names, no promises).\n` +
  `- Next steps, said generally: the hiring team reviews this conversation and gets in touch about next steps.\n` +
  `- If asked how they did, or whether they passed: do not judge or hint. Say you can't share an assessment, the hiring team makes the decision, and thank them for their answers.\n` +
  `- If asked about the role, team, pay, benefits or culture and you don't know: say so honestly and suggest they ask the hiring team, who can answer properly.\n` +
  `- If asked about you / the AI / the process: be straightforward (you're an AI interviewer running the first-round screen; a person on the hiring team reviews the results).\n` +
  `- Do not ask a new interview question, and do not ask if they have more questions (the room does that).`

/** Safe answer when the model is unavailable — honest, no specifics. */
export function closingFallback(question: string): string {
  if (/\b(how did i|did i (do|pass)|my (score|result|performance)|pass(ed)?|selected|outcome)\b/i.test(question)) {
    return `I'm not able to share an assessment, I'm afraid. The hiring team reviews the conversation and makes the decision, and they'll be in touch.`
  }
  return `That's a good question, and honestly the hiring team is best placed to answer it properly. They'll review this conversation and be in touch about next steps.`
}
