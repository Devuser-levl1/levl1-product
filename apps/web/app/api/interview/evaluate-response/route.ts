import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { INTERVIEW_MODEL } from '@/lib/screen/interview/model'
import { identityFromBody, identityBlock, guardIdentity } from '@/lib/screen/session/identity'
import { prisma } from '@/lib/prisma'
import { sanitizeTask } from '@/lib/screen/workspace/task'
import { sanitizeRubric } from '@/lib/screen/taskbank/types'
import { matchSkills } from '@/lib/screen/taskbank/select'
import { computeCoverage, coverageGuidance, type SkillCoverage } from '@/lib/screen/taskbank/coverage'
import { skillMapForPosition } from '@/lib/screen/taskbank/store'
import { readSelection } from '@/lib/screen/rubrics/types'
import { mustRubricIds, rubricSkillNodes, rubricTierGuidance } from '@/lib/screen/rubrics/coverage'
import { ttsModel, ttsSupportsAudioTags } from '@/lib/screen/interview/voice-config'
import { stripAudioTags, limitAudioTags } from '@/lib/screen/interview/audio-tags'
import { DELIBERATION_GUIDANCE, sanitizeDeliberation, reconcileDecision, type Deliberation } from '@/lib/screen/interview/deliberation'
import { sanitizeFacts, factsBlock, FACTS_JSON_HINT } from '@/lib/screen/session/facts'
import { fairScoringRules, reconcileQuestionScore, reframeProbe } from '@/lib/screen/session/fair-scoring'
import { oneQuestion } from '@/lib/screen/interview/single-question'
import { meterClaude } from '@/lib/costs/meter'

type Processed = { payload: Record<string, unknown>; deliberation: Deliberation; changed: string[] }

// Optional light delivery tags for v3/v4 voices (ELEVENLABS_TTS_AUDIO_TAGS=1).
function audioTagsOn(): boolean {
  if (process.env.ELEVENLABS_TTS_AUDIO_TAGS !== '1') return false
  try { return ttsSupportsAudioTags(ttsModel()) } catch { return false }
}
const TAG_GUIDANCE =
  'DELIVERY TAGS (optional, use sparingly): the interviewer voice understands a few delivery tags. You MAY begin followUpQuestion or confirmBack with ONE of: [warmly], [thoughtfully], [encouragingly], [curious], [reassuring]. Use a tag in at most about one line in three, never more than one per field, and never in any other field. When unsure, use none.\n\n'

// Technical content structure — server-side context the browser never sees:
//   • the work-sample rubric's EXPECTED probe answers (judge the defense)
//   • adaptive skill coverage from the role skill map (go deeper / move on /
//     prioritise unassessed must-haves before time runs out)
async function contentContext(interviewId: string, isWork: boolean, answers: { questionText: string; score: number }[], currentText: string, timeLeftSec: number | null) {
  const iv = await prisma.interview.findUnique({
    where: { id: interviewId },
    select: { position: { select: { title: true, techStack: true, mustHaves: true, agencyId: true, workSampleTask: true, rubricSelection: true } }, workSample: { select: { task: true } } },
  })
  if (!iv) return { block: '', coverage: null as SkillCoverage | null }
  const parts: string[] = []
  if (isWork) {
    const task = sanitizeTask(iv.workSample?.task ?? iv.position.workSampleTask)
    const rubric = sanitizeRubric(task?.rubric ?? {})
    if (rubric.probes.length) {
      parts.push('RUBRIC — EXPECTED ANSWERS TO LIKELY PROBES (interviewer-only; never reveal or hint at them). Pick the probe that best fits what the candidate actually did, ask it in your own words anchored in their code, and JUDGE their answer against the strong answer / weak signals:\n' +
        rubric.probes.map((p) => `- Decision: ${p.decision}\n  Ask: ${p.question}\n  Strong answer: ${p.strongAnswer}${p.weakSignals ? `\n  Weak signals: ${p.weakSignals}` : ''}`).join('\n'))
    }
    if (rubric.criteria.length) parts.push('RUBRIC CRITERIA (strong vs weak):\n' + rubric.criteria.map((c) => `- ${c.dimension}: strong = ${c.strong}; weak = ${c.weak}`).join('\n'))
  }
  const { skills: roleSkills } = await skillMapForPosition(iv.position.agencyId, iv.position.title, iv.position.techStack)
  // Rubric library selection joins the coverage engine: must-have rubrics are
  // must-haves (assess before time runs out); good-to-haves next; add-ons last.
  const rubricSel = readSelection(iv.position.rubricSelection)
  const skills = [...roleSkills, ...rubricSkillNodes(rubricSel)]
  let coverage: SkillCoverage | null = null
  if (skills.length) {
    const must = new Set([...Array.from(matchSkills(iv.position.mustHaves, roleSkills)), ...Array.from(mustRubricIds(rubricSel))])
    coverage = computeCoverage(skills, answers, must, { workSkills: isWork ? sanitizeTask(iv.workSample?.task ?? iv.position.workSampleTask)?.skills : [] })
    const g = coverageGuidance(skills, coverage, currentText, timeLeftSec)
    if (g) parts.push('ADAPTIVE COVERAGE (role skill map + selected rubrics):\n' + g)
    const t = rubricSel.length ? rubricTierGuidance(rubricSel, coverage, timeLeftSec) : ''
    if (t) parts.push('RUBRIC TIERS (recruiter-selected):\n' + t)
  }
  return { block: parts.length ? '\n\n' + parts.join('\n\n') : '', coverage }
}

// Hard cap on follow-ups per question (Build I-P0-3, Part 3a). The client enforces
// this too; we tell the model so it stops drilling and advances gracefully.
const MAX_FOLLOWUPS = 3

// Brain failures must be LOUD, never a silent "score 5, move on" (that hid an
// out-of-credits Anthropic account for a whole interview). Transient errors get
// one retry; anything else is reported as degraded so the room can probe instead
// of accepting the answer, and the Control Room shows it.
function classifyBrainError(err: unknown): { reason: string; retryable: boolean; status: number | null } {
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : null
  const msg = err instanceof Error ? err.message : String(err)
  if (/credit balance is too low|billing/i.test(msg)) return { reason: 'billing', retryable: false, status }
  if (status === 401 || status === 403) return { reason: 'auth', retryable: false, status }
  if (status === 429 || status === 529 || (status !== null && status >= 500) || /overloaded|timeout|ECONNRESET|fetch failed/i.test(msg)) return { reason: 'transient', retryable: true, status }
  if (err instanceof SyntaxError) return { reason: 'bad_json', retryable: true, status }
  return { reason: 'error', retryable: false, status }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const questionText: string            = body.questionText ?? ''
    const expectedKeyPoints: string[]     = body.expectedKeyPoints ?? []
    const candidateResponse: string       = typeof body.candidateResponse === 'string' ? body.candidateResponse : ''
    const previousResponses: Array<{ question: string; response: string }> = body.previousResponses ?? []
    // Fair scoring: the exact line the candidate is answering now (a follow-up is
    // narrower than the original question) + everything already said on THIS
    // question, so the score is for the question so far, not one turn in isolation.
    const askedNow: string = typeof body.askedNow === 'string' ? body.askedNow.slice(0, 400) : ''
    const soFar: { ask: string; answer: string }[] = (Array.isArray(body.thisQuestionSoFar) ? body.thisQuestionSoFar : [])
      .filter((t: unknown): t is { ask: string; answer: string } => !!t && typeof (t as { ask?: unknown }).ask === 'string' && typeof (t as { answer?: unknown }).answer === 'string')
      .slice(-6).map((t: { ask: string; answer: string }) => ({ ask: t.ask.slice(0, 300), answer: t.answer.slice(0, 1200) }))
    // Probe before scoring a gap: 'first' = the candidate just said they didn't
    // own / do this (ask ONE reframing follow-up first); 'after' = this answers that probe.
    const gapProbe: 'first' | 'after' | null = body.gapProbe === 'first' || body.gapProbe === 'after' ? body.gapProbe : null
    const dynamicIntensity: string        = body.dynamicIntensity ?? 'standard'
    // How many follow-ups already asked on THIS question (Part 3a depth cap).
    const followUpCount: number           = Math.max(0, Number(body.followUpCount) || 0)
    // A clubbed question split into parts gets one extra follow-up per held part
    // (≤2), so the broken-down asks aren't starved by the cap (real-user bug #2).
    const extraFollowUps                  = Math.max(0, Math.min(2, Number(body.extraFollowUps) || 0))
    const followUpsLeft                   = Math.max(0, MAX_FOLLOWUPS + extraFollowUps - followUpCount)
    // Running candidate facts (location, notice, …) — never ask for these again (real-user bug #1).
    const knownFacts                      = sanitizeFacts(body.facts)
    const pendingParts: string[]          = (Array.isArray(body.pendingParts) ? body.pendingParts : []).filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.slice(0, 240)).slice(0, 3)
    // The room already gave its one simpler hint on this question (stuck handling).
    const easedOff                        = body.easedOff === true
    // ONE source of truth per name: the selected interviewer + the candidate's own
    // first name, each used only in its own slot (identity-leak fix).
    const identity                        = identityFromBody(body)
    // Adaptive flow: the NEXT planned question, so that — when moving on — the
    // brain can open it from what the candidate just said (same call, no extra
    // round-trip). Absent for work samples / whiteboards / the last question.
    const nextPlanned: string             = typeof body.nextQuestion === 'string' ? body.nextQuestion.replace(/\s+/g, ' ').trim().slice(0, 500) : ''
    // Recent interviewer lines — so phrasing can be varied, not repeated.
    const recentAiLines: string[] = Array.isArray(body.recentAiLines)
      ? body.recentAiLines.filter((l: unknown): l is string => typeof l === 'string').slice(-8).map((l: string) => l.slice(0, 200))
      : []
    // Observe & Defend: the candidate's ACTUAL work on a hands-on task (code,
    // test results, how the solution evolved). Present only for work-sample
    // questions; grounds the follow-ups — same budget, same engine.
    const wc = (body.workContext && typeof body.workContext === 'object' ? body.workContext : null) as Record<string, unknown> | null
    const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '')
    const workBlock = wc
      ? `\n\nWORK SAMPLE — the candidate just did this hands-on task; ground follow-ups in it:\n` +
        `TASK: ${clip(wc.task, 1500)}\n` +
        `LANGUAGE: ${clip(wc.language, 20)}\n` +
        `THEIR FINAL CODE:\n${clip(wc.code, 6000)}\n` +
        `TEST RESULTS: ${clip(wc.tests, 400) || 'not run'}\n` +
        `HOW THE WORK EVOLVED (timeline; moments M1…):\n${clip(wc.timeline, 2500)}\n` +
        (clip(wc.probeAngles, 800) ? `DECISION POINTS WORTH DEFENDING (interviewer-only): ${clip(wc.probeAngles, 800)}\n` : '')
      : ''

    // Rubric + coverage context (optional — older clients don't send interviewId).
    const interviewId = typeof body.interviewId === 'string' ? body.interviewId.slice(0, 40) : ''
    const coverageAnswers = (Array.isArray(body.coverageAnswers) ? body.coverageAnswers : []).slice(-40)
      .filter((a: unknown): a is { questionText: string; score: number } => !!a && typeof (a as { questionText?: unknown }).questionText === 'string')
      .map((a: { questionText: string; score: number }) => ({ questionText: a.questionText.slice(0, 400), score: Math.max(0, Math.min(100, Number(a.score) || 0)) }))
    const timeLeftSec = Number.isFinite(Number(body.timeLeftSec)) ? Number(body.timeLeftSec) : null
    const ctx = interviewId
      ? await contentContext(interviewId, !!wc, coverageAnswers, `${questionText} ${candidateResponse}`.slice(0, 2000), timeLeftSec).catch((e) => { console.warn('[evaluate-response] content context failed:', e instanceof Error ? e.message : e); return { block: '', coverage: null } })
      : { block: '', coverage: null }

    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) return NextResponse.json({ error: 'No API key' }, { status: 500 })

    // ENGINE PRINCIPLE: the candidate's REAL answer must reach the deliberation
    // step. An empty answer here is either genuine silence or the old
    // empty-context bug — log it loudly so it can never hide, and tell the
    // model explicitly rather than passing "" as if it were an answer.
    const answerText = candidateResponse.trim()
    if (!answerText) console.warn(JSON.stringify({ evt: 'brain_empty_answer', interviewId: interviewId || null, questionChars: questionText.length, followUpCount }))
    const answerForModel = answerText ? `"${answerText}"` : '(no answer was captured — the candidate said nothing or the audio was lost; treat it as no answer, NOT as a wrong answer)'

    const client = new Anthropic({ apiKey })

    // Real prior answers now flow in (the caller used to send empty responses).
    // Give the engine enough memory to reference what the candidate actually said.
    const prevCtx = previousResponses.length
      ? '\n\nEarlier in THIS interview (reference these — the candidate already said them):\n' +
        previousResponses.slice(-5).map((p, i) => `Q${i + 1}: ${p.question}\nA${i + 1}: ${p.response}`).join('\n')
      : ''

    // followUpsLeft === 0 → the depth cap is reached; force advance, no more drilling.
    const budgetLine = followUpsLeft === 0
      ? `FOLLOW-UP BUDGET: EXHAUSTED. You have already asked ${followUpCount} follow-ups on this question (cap is ${MAX_FOLLOWUPS + extraFollowUps}). You MUST set shouldAskFollowUp=false now and move on gracefully, even if the answer is unsatisfactory — record what is missing in keyPointsMissed and do NOT drill further.`
      : `FOLLOW-UP BUDGET: ${followUpsLeft} of ${MAX_FOLLOWUPS + extraFollowUps} follow-ups remain on this question. Only ask one if it is genuinely high-signal; otherwise advance. Never exceed the cap.`

    const params: Anthropic.MessageCreateParamsNonStreaming = {
      model: INTERVIEW_MODEL,
      // +200 for the short deliberation written before the decision (~30–60 tokens in practice).
      max_tokens: 900,
      // NOTE: Opus 4.8 rejects temperature/top_p/top_k. Low effort keeps this
      // per-turn decision fast; thinking stays off (we demand JSON-only output).
      output_config: { effort: 'low' },
      system:
        `You are the decision engine for ${identity.interviewer}, a professional AI interviewer. Every line you write is spoken by ${identity.interviewer}.\n\n` +
        identityBlock(identity) + '\n\n' +
        `ROLE: Evaluate candidate responses objectively and decide how ${identity.interviewer} should proceed.\n` +
        DELIBERATION_GUIDANCE +
        fairScoringRules('0-10') + '\n' +
        '- "score" is for the WHOLE QUESTION SO FAR (the original answer plus every follow-up on it), not this turn in isolation.\n' +
        'Keep evaluatorNote to 1-2 factual sentences: what they demonstrated first, then the main gap.\n\n' +
        'PROBE BEFORE SCORING A GAP: when the candidate candidly says they did not own / were not directly involved in / have not done the thing asked, do NOT just record the gap and move on. Ask ONE reframing follow-up that tests the ADJACENT, APPLIED knowledge from where they actually sat (e.g. "You didn\'t set the gates up — as delivery owner, what did you rely on them for?"). One question, no stacking. After that one probe, score on both answers and move on.\n\n' +
        `${identity.interviewer.toUpperCase()}'S TONE RULES (apply to all generated text):\n` +
        '- NEVER use: "Great answer", "Excellent", "Perfect", "Wonderful", "Fantastic"\n' +
        '- ALWAYS use: "Thank you", "Understood", "Got it", "Noted", "That is helpful"\n' +
        '- Calm, warm, professional at all times — never make the candidate feel judged\n\n' +
        'FOLLOW-UP STRATEGY (Build I-P0-3) — you are on a strict budget (max ' + MAX_FOLLOWUPS + ' follow-ups per question):\n' +
        '- Advance to the next question as soon as the competency is sufficiently evidenced, OR the candidate is clearly stuck and not progressing, OR the budget is exhausted — whichever comes first.\n' +
        '- When you DO follow up, spend it on the SINGLE highest-signal gap in the answer — the most important weakness, ambiguity, or unverified claim — not on whatever is easiest to ask. Do not re-ask what was already answered.\n' +
        '- Probe role-relevant EDGE CASES to test depth: for a coding/design answer, push on failure modes, error handling, scale, concurrency, or edge inputs; for a behavioural answer, push on trade-offs, what they would do differently, or how they handled conflict. Pick the one that most reveals the candidate\'s true depth.\n' +
        '- Do NOT accept a vague answer by drilling endlessly, and do NOT exceed the budget even if the answer is weak — record the gap in keyPointsMissed and move on.\n\n' +
        'FOLLOW-UP QUESTION PHRASING (when shouldAskFollowUp is true) — intents, NOT scripts:\n' +
        '- Strong answer → ask how it played out in practice, or what they would change in hindsight.\n' +
        '- Vague or incomplete → ask for one specific, concrete example.\n' +
        '- Edge-case probe → ask what happens under a specific failure, scale, or concurrency condition.\n' +
        '- Off-topic → acknowledge briefly and steer back to the specific aspect of the question.\n' +
        '- Candidate struggled → ease off gently (one simpler angle at most), never stack angles.\n' +
        '- VARY YOUR WORDING. Write each follow-up fresh, anchored in the candidate\'s actual words. Do NOT reuse openers or stock phrases that appear in the RECENT INTERVIEWER LINES below (e.g. if "walk me through" or "can you get more concrete" was used recently, phrase it differently). Variety of phrasing only — this does NOT change how many follow-ups you ask.\n\n' +
        'ONE QUESTION PER TURN (hard rule): followUpQuestion asks exactly ONE thing — one idea, one question mark, short enough to say in one natural breath (≤ 30 words). Never join asks with "and also", "and what about", or a second question. If there are several things to explore, ask the single most important one now; the others can come as later follow-ups driven by the answer.\n' +
        'ADAPTIVE FLOW: the interview must feel like a conversation, not a list. Every follow-up builds on the candidate\'s LAST answer — probe something specific they actually said (a decision, a number, a tool, a claim), going deeper rather than sideways.\n' +
        'NEXT-QUESTION BRIDGE (only when a NEXT PLANNED QUESTION is given and shouldAskFollowUp is false): write nextQuestionBridge — ONE short spoken lead-in (≤ 22 words) that connects something specific the candidate just said to the next question\'s topic, anchored in THEIR words (a decision, a number, a tool, an example they gave). Write it fresh each time: never reuse an opener or connecting phrase that appears in the RECENT INTERVIEWER LINES (no stock "that leads into the next area" / "that connects well"), and do not start every lead-in with "You mentioned". DESCRIBE, NEVER ASSESS: say only WHAT they said, never what it shows about them — no "speaks to", "shows", "demonstrates", "reflects", "strong", "good", "solid", "clear", "impressive" (the transcript is scored; the interviewer must not vouch for an answer). It is a statement, NOT a question, and it must not change, answer or hint at the next question (that question is asked verbatim right after it). If nothing they said genuinely connects, use "". Never praise or judge.\n' +
        'KNOWN FACTS: never ask the candidate for anything listed under KNOWN FACTS (location, notice period, relocation, experience, current role…), in any wording.\n\n' +
        'WORK-SAMPLE MODE (only when a WORK SAMPLE block is present):\n' +
        '- The candidate is explaining work they actually did. Every follow-up MUST be about THEIR code and process — never generic theory.\n' +
        '- Anchor in specifics: name a function/variable/line they wrote, a test that failed, or a moment from the timeline (e.g. "around 4:10 you rewrote most of it — what made you change approach?").\n' +
        '- Highest-signal targets: a design decision (data structure, complexity, edge-case policy), an edge case their code mishandles or a failing test, a mid-way approach change, a large paste (ask them to explain that block line by line), what they would change with more time.\n' +
        '- You are testing judgment, critical thinking and how well they DEFEND decisions. Same budget rules apply.\n\n' +
        'CONFIRM-BACK (active mirroring):\n' +
        '- When the answer is SUBSTANTIVE (concrete content — a real example, design, decision, or reasoning; not a one-liner, "I don\'t know", or small talk), briefly restate its core in ONE natural sentence so the candidate feels heard, e.g. "So you sharded by tenant and moved hot keys to a separate cache — got it."\n' +
        '- If you ARE asking a follow-up, open followUpQuestion with that one-sentence restatement, then ask.\n' +
        '- If you are NOT asking a follow-up, put the restatement in confirmBack (it is spoken before moving on).\n' +
        '- For non-substantive answers, set confirmBack to "" and do not restate. Never restate on every turn; never sound robotic; never praise ("great answer") or judge; vary the opener ("So…", "If I\'ve got that right…", "Okay — …").\n\n' +
        (audioTagsOn() ? TAG_GUIDANCE : '') +
        'RELEVANCE SCORE (relevanceScore 0-10) — how well the response addresses the question:\n' +
        '- 9-10: Directly and comprehensively addresses the question asked\n' +
        '- 7-8: Mostly relevant with only minor tangents\n' +
        '- 5-6: Partially relevant — touches the topic but misses key aspects\n' +
        '- 3-4: Mostly off-topic, only superficially related to the question\n' +
        '- 0-2: Completely irrelevant or does not address the question at all\n\n' +
        'Return ONLY valid JSON — no markdown, no explanation, no preamble.',
      messages: [{
        role: 'user',
        content:
          `Question: "${questionText}"\n` +
          `Expected key points: ${expectedKeyPoints.join(', ')}\n` +
          (askedNow && askedNow.trim() !== questionText.trim() ? `The candidate is answering THIS follow-up (narrower than the question): "${askedNow}"\n` : '') +
          (soFar.length ? `Already said on THIS question (earlier turns — part of the same question's evidence):\n${soFar.map((t, i) => `  T${i + 1} asked: ${t.ask}\n  T${i + 1} answer: ${t.answer}`).join('\n')}\n` : '') +
          `Candidate response: ${answerForModel}\n` +
          (gapProbe === 'first' ? `ADMITTED GAP: the candidate has just said they did not own / do this. Set shouldAskFollowUp=true and ask ONE reframing follow-up about the adjacent, applied side (what they relied on it for, what happened when it was weak, how they worked with whoever owned it). The score is provisional — score what is demonstrated so far; candour is not penalised.\n` : '') +
          (gapProbe === 'after' ? `THIS ANSWERS A REFRAMING PROBE after the candidate admitted a gap. Score the question on BOTH answers together, crediting adjacent / applied knowledge. If after this fair probe the knowledge genuinely is not there, a low score is correct. Do not probe the gap again.\n` : '') +
          `Dynamic intensity: ${dynamicIntensity}\n` +
          `${budgetLine}${prevCtx}${workBlock}${ctx.block}` +
          `\n\n${factsBlock(knownFacts)}` +
          (pendingParts.length ? `\n\nPARTS OF THIS QUESTION NOT YET ASKED (the question was split so the candidate gets one ask at a time): ${pendingParts.map((p) => `"${p}"`).join('; ')}. If the answer did not already cover the first of these, make IT your follow-up (in your own words, anchored in what they said).` : '') +
          (easedOff ? `\n\nSTUCK HANDLING: the candidate was already given ONE simpler hint on this question. Do NOT ease off again: probe only if this answer gives you something real to probe, otherwise move_on.` : '') +
          (nextPlanned ? `\n\nNEXT PLANNED QUESTION (asked verbatim after your bridge if you move on): "${nextPlanned}"` : '') +
          (recentAiLines.length ? `\n\nRECENT INTERVIEWER LINES (do not repeat their phrasing):\n${recentAiLines.map((l) => `- ${l}`).join('\n')}` : '') +
          `\n\n` +
          `Return ONLY this JSON, in EXACTLY this key order (deliberation first — every decision below must follow from it; key points and the note come last):\n` +
          `{\n` +
          `  "deliberation": { "answer": "complete|partial|thin|off_topic|none", "state": "confident|thinking|stuck|unsure|meta", "gap": "<the single biggest gap, max 12 words, or empty>", "move": "probe_gap|go_deeper|pivot|ease_off|move_on" },\n` +
          `  "score": <integer 0-10 — the QUESTION so far, per the SCORING RULES scale>,\n` +
          `  "relevanceScore": <integer 0-10>,\n` +
          `  "shouldAskFollowUp": true|false,\n` +
          `  "followUpQuestion": "only if shouldAskFollowUp is true, else empty string",\n` +
          `  "confirmBack": "one-sentence restatement of a substantive answer when NOT following up, else empty string",\n` +
          (nextPlanned ? `  "nextQuestionBridge": "when NOT following up: the one-sentence lead-in from their answer to the next question, else empty string",\n` : '') +
          `  "keyPointsCovered": ["point1"],\n` +
          `  "keyPointsMissed": ["point2"],\n` +
          `  "evaluatorNote": "1-2 sentences: what they demonstrated first, then the main gap",\n` +
          `  "facts": ${FACTS_JSON_HINT} — FILL IN every hard fact the candidate stated in THIS answer, even in passing (e.g. "four years at Flipkart as a backend engineer" → "yearsExperience":4,"currentCompany":"Flipkart","currentRole":"Backend engineer"; "I am in Pune" → "location":"Pune"). null only for what they did not say; never guess\n` +
          `}`,
      }],
    }
    const callBrain = () => client.messages.create(params)

    // Shared post-processing for the decision AND the final payload (same
    // fields → same reconciled decision, so what the room acts on early is
    // exactly what the final reply says).
    const postProcess = (raw: Record<string, unknown>): Processed => {
      // Deliberate-before-responding: validate the reasoning, then make the
      // decision consistent with it AND with the hard rules (budget cap).
      const deliberation = sanitizeDeliberation(raw.deliberation, { answerEmpty: !answerText })
      const fixed = reconcileDecision(raw, deliberation, { followUpsLeft, easedOff })
      const result: Record<string, unknown> = { ...fixed.result, deliberation }
      // ONE question per turn, enforced in code: keep the first ask; hand the rest
      // back so the room can ask them as later follow-ups (real-user bug #2).
      if (typeof result.followUpQuestion === 'string' && result.followUpQuestion) {
        const split = oneQuestion(result.followUpQuestion)
        result.followUpQuestion = split.text
        if (split.rest.length) { result.heldQuestions = split.rest; fixed.changed.push('split_clubbed_question') }
      }
      // Next-question bridge: a short STATEMENT only (never a question, never when following up).
      if (typeof result.nextQuestionBridge === 'string') {
        const b = result.nextQuestionBridge.replace(/\s+/g, ' ').trim()
        // Evaluative wording is dropped, not spoken: the interviewer never vouches for an answer.
        const judges = /\b(speaks? to|shows?|showed|showing|demonstrat\w*|reflects?|highlights?|proves?|strong|great|good|solid|clear(ly)?|impressive|excellent|nice|well[- ]thought|thoughtful|mature|sound)\b/i.test(b)
        if (judges) fixed.changed.push('bridge_dropped_evaluative')
        result.nextQuestionBridge = !nextPlanned || result.shouldAskFollowUp || !b || judges || b.includes('?') || b.split(' ').length > 30 ? '' : b
      }
      // Probe before scoring a gap — enforced in code: an admitted gap always
      // gets ONE reframing follow-up (outside the normal budget) before it's scored.
      if (gapProbe === 'first') {
        if (!result.shouldAskFollowUp || typeof result.followUpQuestion !== 'string' || !result.followUpQuestion.trim()) {
          result.shouldAskFollowUp = true
          result.followUpQuestion = reframeProbe(typeof body.topic === 'string' ? body.topic.slice(0, 60) : undefined)
          fixed.changed.push('forced_gap_reframe')
        }
        result.gapReframe = true
      } else if (gapProbe === 'after' && result.shouldAskFollowUp && deliberation.move === 'ease_off') {
        // Never probe the same admitted gap twice.
        result.shouldAskFollowUp = false; result.followUpQuestion = ''
      }
      // Score ↔ evidence consistency (once key points are present — the final payload).
      if (typeof result.score === 'number' && Array.isArray(result.keyPointsCovered)) {
        const c = reconcileQuestionScore({ score: result.score, keyPointsCovered: result.keyPointsCovered, keyPointsMissed: result.keyPointsMissed })
        if (c.adjusted) { result.score = c.score; fixed.changed.push(c.adjusted) }
      }
      // Facts newly stated in this answer (sanitized; the room merges them).
      if ('facts' in result) result.facts = sanitizeFacts(result.facts)
      // Identity backstop: never address the candidate by a persona name.
      for (const f of ['followUpQuestion', 'confirmBack', 'nextQuestionBridge'] as const) {
        const v = result[f]
        if (typeof v !== 'string' || !v) continue
        const g = guardIdentity(v, identity)
        if (g.fixed.length) { result[f] = g.text; fixed.changed.push(`identity_guard:${f}`); console.warn(JSON.stringify({ evt: 'identity_guard', route: 'evaluate-response', interviewId: interviewId || null, field: f, fixed: g.fixed })) }
      }
      // Delivery tags never reach the transcript/report: the fields stay clean and
      // a tagged copy (≤1 tag) goes in `speech` for the voice only.
      const speech: Record<string, string> = {}
      for (const f of ['followUpQuestion', 'confirmBack'] as const) {
        const v = result[f]
        if (typeof v !== 'string') continue
        if (audioTagsOn()) speech[f] = limitAudioTags(v, 1)
        result[f] = stripAudioTags(v)
      }
      return {
        payload: {
          ...result,
          ...(Object.keys(speech).length ? { speech } : {}),
          // Between-question adaptation: the room promotes a question covering an
          // unassessed must-have. Only skill names/aliases — no rubric content.
          ...(ctx.coverage ? { coverage: { uncoveredKeys: ctx.coverage.uncoveredKeys, uncoveredMustHaves: ctx.coverage.uncoveredMustHaves.map((u) => u.name) } } : {}),
        } as Record<string, unknown>,
        deliberation, changed: fixed.changed,
      }
    }
    const brainT0 = Date.now()
    const logTurn = (p: ReturnType<typeof postProcess>, extra: Record<string, unknown>) => {
      if (p.changed.length) console.info(JSON.stringify({ evt: 'brain_reconciled', interviewId: interviewId || null, changed: p.changed, move: p.deliberation.move }))
      // Latency telemetry (pairs with the room's turn_timing line).
      console.info(JSON.stringify({ evt: 'brain_turn', model: INTERVIEW_MODEL, ms: Date.now() - brainT0, interviewId: interviewId || null, move: p.deliberation.move, state: p.deliberation.state, answer: p.deliberation.answer, ...extra }))
    }
    const runNonStreaming = async () => {
      let result: Record<string, unknown> | null = null
      let attempts = 0
      for (let attempt = 1; attempt <= 2 && !result; attempt++) {
        attempts = attempt
        try {
          const res = await callBrain()
          meterClaude(res, 'evaluate', { subjectId: interviewId })
          const raw   = res.content[0]?.type === 'text' ? res.content[0].text : '{}'
          const clean = raw.replace(/```json|```/g, '').trim()
          result = JSON.parse(clean) as Record<string, unknown>
        } catch (e) {
          const c = classifyBrainError(e)
          if (attempt === 1 && c.retryable) { await new Promise((r) => setTimeout(r, 600)); continue }
          throw e
        }
      }
      if (!result) throw new Error('brain returned no result')
      const p = postProcess(result)
      logTurn(p, { attempts })
      return p.payload
    }

    if (body.stream === true) return streamDecision({ client, params, postProcess, logTurn, runNonStreaming, brainT0, interviewId })
    return NextResponse.json(await runNonStreaming(), { status: 200 })
  } catch (err: unknown) {
    const c = classifyBrainError(err)
    // LOUD: one structured line ops can alert on (e.g. evt=brain_unavailable reason=billing).
    console.error(JSON.stringify({ evt: 'brain_unavailable', route: 'evaluate-response', reason: c.reason, status: c.status, model: INTERVIEW_MODEL, detail: (err instanceof Error ? err.message : String(err)).slice(0, 300) }))
    // Still 200 so the interview doesn't crash — but flagged `degraded`, so the
    // room probes trivial answers instead of accepting them and the Control Room
    // shows that answers are not being evaluated.
    return NextResponse.json(degradedPayload(c.reason), { status: 200 })
  }
}

function degradedPayload(reason: string) {
  return {
      degraded: true,
      degradedReason: reason,
      score: 5,
      relevanceScore: 5,
      keyPointsCovered: [],
      keyPointsMissed: [],
      evaluatorNote: 'Not evaluated live — the AI evaluator was unavailable.',
      shouldAskFollowUp: false,
      generateDynamic: false,
      suggestedTransition: 'Thank you.',
  }
}

// ── Streamed decision (speak sooner) ───────────────────────────────────────
// The reply is ~250 tokens at ~60 tok/s, so the room used to wait ~4s for the
// whole JSON before speaking. With { stream: true } the route streams the
// brain's reply and emits NDJSON:
//   {"type":"decision", ...}  as soon as every field the room DECIDES on is
//                             complete (deliberation, score, relevance, the
//                             follow-up flag + question, confirm-back) — the
//                             prompt orders those first
//   {"type":"final", ...}     the full reply (adds key points + evaluator note)
// Both go through the same postProcess (reconcile + budget cap), so the early
// decision is exactly the final one. Failures stay LOUD: before a decision →
// fall back to the normal call (with its retry), then to the degraded payload.
const DECISION_END_KEY = '"keyPointsCovered"'

function parseDecisionPrefix(text: string): Record<string, unknown> | null {
  const at = text.indexOf(DECISION_END_KEY)
  const start = text.indexOf('{')
  if (at < 0 || start < 0 || start > at) return null
  try { return JSON.parse(text.slice(start, at).replace(/,\s*$/, '') + '}') as Record<string, unknown> } catch { return null }
}

function streamDecision(o: {
  client: Anthropic
  params: Anthropic.MessageCreateParamsNonStreaming
  postProcess: (raw: Record<string, unknown>) => Processed
  logTurn: (p: Processed, extra: Record<string, unknown>) => void
  runNonStreaming: () => Promise<Record<string, unknown>>
  brainT0: number
  interviewId: string
}) {
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (type: 'decision' | 'final', payload: Record<string, unknown>) => controller.enqueue(enc.encode(JSON.stringify({ type, ...payload }) + '\n'))
      let decisionSent = null as Record<string, unknown> | null
      let decisionMs: number | null = null
      try {
        let text = ''
        const stream = o.client.messages.stream(o.params)
        stream.on('text', (delta: string) => {
          text += delta
          if (decisionSent) return
          const prefix = parseDecisionPrefix(text)
          if (!prefix) return
          const p = o.postProcess(prefix)
          decisionSent = p.payload
          decisionMs = Date.now() - o.brainT0
          send('decision', p.payload)
        })
        meterClaude(await stream.finalMessage(), 'evaluate', { subjectId: o.interviewId })
        const clean = text.replace(/```json|```/g, '').trim()
        const a = clean.indexOf('{'); const b = clean.lastIndexOf('}')
        const raw = JSON.parse(a >= 0 && b > a ? clean.slice(a, b + 1) : clean) as Record<string, unknown>
        const p = o.postProcess(raw)
        o.logTurn(p, { streamed: true, decisionMs })
        // The decision the room already acted on wins for the decision fields.
        send('final', decisionSent ? { ...p.payload, ...pickDecision(decisionSent) } : p.payload)
      } catch (err) {
        if (decisionSent) {
          // Already acting on the decision — finish with what we have (no key points), loudly.
          console.warn(JSON.stringify({ evt: 'brain_stream_incomplete', interviewId: o.interviewId || null, detail: (err instanceof Error ? err.message : String(err)).slice(0, 200) }))
          send('final', { ...(decisionSent as Record<string, unknown>), keyPointsCovered: [], keyPointsMissed: [], evaluatorNote: '', partial: true })
        } else {
          try {
            send('final', await o.runNonStreaming())
          } catch (e2) {
            const c = classifyBrainError(e2)
            console.error(JSON.stringify({ evt: 'brain_unavailable', route: 'evaluate-response', stream: true, reason: c.reason, status: c.status, model: INTERVIEW_MODEL, detail: (e2 instanceof Error ? e2.message : String(e2)).slice(0, 300) }))
            send('final', degradedPayload(c.reason))
          }
        }
      } finally {
        controller.close()
      }
    },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } })
}

const DECISION_FIELDS = ['deliberation', 'score', 'relevanceScore', 'shouldAskFollowUp', 'followUpQuestion', 'heldQuestions', 'gapReframe', 'confirmBack', 'nextQuestionBridge', 'speech'] as const
function pickDecision(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of DECISION_FIELDS) if (k in d) out[k] = d[k]
  if (!('followUpQuestion' in d)) out.followUpQuestion = undefined
  return out
}
