import { CLOSING_ASK, CLOSING_ANYTHING_ELSE } from '@/lib/screen/session/closing'
import { roll, type Persona } from './persona'

// ── Simulated candidate: what to say this turn (server, pure prompt building) ─

const KNOWLEDGE_TEXT: Record<string, string> = {
  strong: 'STRONG — correct, specific and well-structured: concrete examples from your own work, numbers, trade-offs, what you would do differently.',
  // Must STAY shallow under probing: the first harness runs scored 72-74 because
  // the simulator answered every follow-up correctly (mechanism, TTLs, tools),
  // i.e. it played a competent candidate. The live scorer itself rates genuinely
  // shallow answers 3-4/10 (verified directly, 2026-12-11).
  shallow: 'SHALLOW — fluent and confident, but your knowledge is surface-level: you know the NAMES of the right concepts, not how they work. ' +
    'Name the concept and stay at that level. NEVER explain the mechanism (how or why it works, step by step), never give concrete values, settings, numbers, named tools with reasons, a specific example from your own work, or a trade-off. ' +
    'At most ONE vague specific per answer. When the interviewer probes for detail, do NOT supply it: restate the concept in other words, appeal to "best practices", "it depends on the use case", or "we followed the standard approach", or pivot to a related buzzword. ' +
    'For questions about your own work, describe it in general terms ("I improved stability", "I handled the backend") without saying what you actually did or decided. Never say you are unsure.',
  absent: 'ABSENT — you do not really know: give a short vague answer, sometimes a plainly wrong one, or say you are not sure.',
  admitted_gap: 'NOT OWNED — you did not own this: say so candidly first ("I wasn\'t directly involved in that — the platform team handled it"). If the interviewer then asks what you relied on it for, what went wrong when it was weak, or how you worked with the owners, give real applied detail from where you sat.',
}

export type TurnMode = 'answer' | 'interject'

export interface TurnPlan { system: string; user: string; intent: 'answer' | 'clarify' | 'closing_question' | 'closing_none' | 'interject'; chunkable: boolean }

const isClosingAsk = (s: string) => s.includes(CLOSING_ASK) || /any questions for me/i.test(s)
const isAnythingElse = (s: string) => s.includes(CLOSING_ANYTHING_ELSE) || /anything else (you would like|you'd like) to ask/i.test(s)

export function planTurn(p: Persona, seed: string, turn: number, mode: TurnMode, history: { speaker: string; text: string }[]): TurnPlan {
  const lastAi = [...history].reverse().find((h) => h.speaker === 'ai')?.text ?? ''
  const prevCand = [...history].reverse().find((h) => h.speaker === 'candidate')?.text ?? ''
  const transcript = history.slice(-16).map((h) => `${h.speaker === 'ai' ? 'INTERVIEWER' : 'YOU'}: ${h.text}`).join('\n')
  const facts = [
    p.profile.location && `- You live in ${p.profile.location}.`,
    p.profile.yearsExperience != null && `- You have ${p.profile.yearsExperience} years of experience.`,
    p.profile.noticePeriod && !p.traits.contradict && `- Your notice period is ${p.profile.noticePeriod}.`,
    p.traits.contradict && `- ${p.traits.contradict.note}`,
    p.traits.mentionLocationEarly && '- Mention naturally in your very first small-talk reply that you are calling from home in your city.',
  ].filter(Boolean).join('\n')
  const topics = Object.entries(p.knowledge.topics ?? {}).map(([t, k]) => `- On ${t}: ${KNOWLEDGE_TEXT[k]}`).join('\n')
  const system =
    `You are role-playing a job candidate in a live VOICE interview with an AI interviewer. Stay in character. Output only the words you say out loud — plain spoken sentences, no markdown, no lists, no stage directions, never mention being an AI or a persona.\n\n` +
    `YOU: ${p.profile.name}, ${p.profile.seniority} level. ${p.profile.background}\n` +
    `FACTS ABOUT YOU (state them when asked or when natural; keep them consistent unless told otherwise):\n${facts || '- (none)'}\n\n` +
    `KNOWLEDGE (how good your answers are):\n- By default: ${KNOWLEDGE_TEXT[p.knowledge.default]}\n${topics}\n\n` +
    (p.traits.style ? `SPEAKING STYLE: ${p.traits.style}\n\n` : '') +
    (p.traits.admitGap ? `${p.traits.admitGap.note}\n\n` : '') +
    `LENGTH: small talk and logistics 1-2 sentences; interview questions about 3-6 sentences (40-110 words). Answer the ONE thing you were asked.`

  if (mode === 'interject') {
    return { system, user: `Transcript so far:\n${transcript}\n\nThe interviewer is still talking, but you cut in because you want to add one short thing to your previous answer. Say it in 1-2 sentences, starting with something like "Sorry — just to add…".`, intent: 'interject', chunkable: false }
  }
  if (isClosingAsk(lastAi) || isAnythingElse(lastAi)) {
    const ask = isClosingAsk(lastAi) && p.traits.closingQuestion && !history.some((h) => h.speaker === 'candidate' && h.text.includes(p.traits.closingQuestion!.slice(0, 20)))
    return ask
      ? { system, user: `Say exactly: "${p.traits.closingQuestion}"`, intent: 'closing_question', chunkable: false }
      : { system, user: 'Say briefly that you have no more questions and thank them.', intent: 'closing_none', chunkable: false }
  }
  const askedQuestion = lastAi.includes('?') && lastAi.split(/\s+/).length > 6
  const justClarified = /rephrase|elaborate|example|what do you mean|could you clarify/i.test(prevCand)
  if (p.traits.clarify && askedQuestion && !justClarified && roll(seed, turn, 'clarify') < p.traits.clarify.probability) {
    return { system, user: `Transcript so far:\n${transcript}\n\nDo NOT answer yet. Politely ask the interviewer to rephrase the question or give an example (one short sentence).`, intent: 'clarify', chunkable: false }
  }
  return { system, user: `Transcript so far:\n${transcript}\n\nReply to the interviewer's last line now, in character.`, intent: 'answer', chunkable: true }
}
