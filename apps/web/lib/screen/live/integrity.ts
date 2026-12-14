import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { HIGH_CONFIDENCE_TYPES, sanitizeEvent, type IntegrityEventInput, type IntegrityEventType } from '@/lib/screen/integrity/events'
import { summarizeIntegrity } from '@/lib/screen/integrity/summary'
import { analyzeAiAssist } from '@/lib/screen/integrity/ai-assist'
import { analyzeCadence } from '@/lib/screen/integrity/cadence'
import { diarizeAudio } from '@/lib/screen/integrity/diarize-batch'
import { encryptString } from '@/lib/screen/privacy/crypto'
import { revealEvents } from '@/lib/screen/privacy/fields'
import { withCost } from '@/lib/costs/meter'
import { turnsOf } from './copilot'
import { episodes } from './episodes'
import { bumpPanel, type LoadedLive } from './session'

// ── Live integrity for the human-led interview (server-only) ───────────────
// The SAME engine as Screen: same event vocabulary, browser camera checks,
// answer / cadence analysis, second-voice diarization and summary weights.
// What differs is delivery: events reach the interviewer within seconds as a
// nudge with its evidence. A nudge is information. It never scores, never ends
// the call, never rejects, and the candidate isn't accused of anything on screen.

const MAX_EVENTS = 600   // per interview: a noisy browser can't flood the table

export async function storeEvents(live: { id: string }, events: IntegrityEventInput[]): Promise<number> {
  if (!events.length) return 0
  const have = await prisma.liveInterviewIntegrityEvent.count({ where: { liveInterviewId: live.id } })
  const rows = events.slice(0, Math.max(0, MAX_EVENTS - have))
  if (!rows.length) return 0
  await prisma.liveInterviewIntegrityEvent.createMany({
    data: rows.map((e) => ({ liveInterviewId: live.id, type: e.type, occurredAt: new Date(e.occurredAt), durationMs: e.durationMs ?? null, confidence: e.confidence ?? 1, detail: e.detail ?? null, meta: (e.meta ?? undefined) as Prisma.InputJsonValue | undefined })),
  })
  await bumpPanel(live.id)
  return rows.length
}
/** Events a candidate's browser may report. Server-side analyses can't be forged or drowned from there. */
const FROM_BROWSER = new Set<IntegrityEventType>(['gaze_away', 'no_face', 'multiple_faces', 'object_in_frame', 'tab_switch', 'window_blur', 'reading_gaze', 'paste_anomaly'])
export const fromBrowser = (raw: unknown): IntegrityEventInput[] =>
  (Array.isArray(raw) ? raw : []).map(sanitizeEvent).filter((e): e is IntegrityEventInput => !!e && FROM_BROWSER.has(e.type)).slice(0, 50)

/** What the interviewer should do with it — a question to ask or a thing to look at, never a verdict. */
const ADVICE: Partial<Record<string, string>> = {
  multiple_faces: 'Ask who else is with them. It may be a housemate passing by.',
  no_face: 'Ask them to sit back in view of the camera.',
  second_voice: 'Ask if someone is with them. It can also be a TV or a nearby conversation.',
  tab_switch: 'They left this tab. Ask what they opened if it matters for the question.',
  window_blur: 'Another window took focus. Notifications do this too.',
  ai_assisted_answer: 'Ask them to explain one part in their own words, or change a detail of the problem.',
  read_aloud_cadence: 'The delivery was unusually even. Ask an unscripted follow-up on a detail.',
  reading_gaze: 'Their eyes moved as if reading. Ask an unscripted follow-up.',
  paste_anomaly: 'A large block was pasted. Ask them to walk through it line by line.',
  object_in_frame: 'Something like a phone is in view.',
  gaze_away: 'They looked away for a while. Many people do when thinking.',
}
const NUDGE_EXTRA = new Set(['no_face', 'second_voice', 'read_aloud_cadence'])

export async function integrityView(liveId: string) {
  const raw = await prisma.liveInterviewIntegrityEvent.findMany({ where: { liveInterviewId: liveId }, orderBy: { occurredAt: 'asc' } })
  const rows = episodes(revealEvents(raw))
  // An episode counts as seen only when every part of it is.
  const unseen = new Set(raw.filter((e) => !e.reviewedBy).map((e) => e.id))
  const s = summarizeIntegrity(rows)
  return {
    reviewStatus: s.reviewStatus, totalFlags: s.totalFlags, combined: s.combined, counts: s.countsByType,
    events: rows.slice(-120).map((e) => {
      const n = s.events.find((x) => x.type === e.type)
      return {
        id: e.id, ids: e.ids, count: e.count, type: e.type, label: n?.label ?? e.type, at: e.occurredAt.toISOString(), durationMs: e.durationMs, confidence: e.confidence, detail: e.detail, advice: ADVICE[e.type] ?? null, reviewedBy: e.ids.some((x) => unseen.has(x)) ? null : e.reviewedBy,
        nudge: e.confidence >= 0.6 && (HIGH_CONFIDENCE_TYPES.has(e.type as IntegrityEventType) || NUDGE_EXTRA.has(e.type)),
      }
    }),
  }
}
export type LiveIntegrityView = Awaited<ReturnType<typeof integrityView>>

/**
 * The interviewer just spoke, so the candidate's previous answer is complete:
 * look at that answer as a whole (cadence always; AI-assistance when the
 * position has that check on). Runs once per answer.
 */
export async function analyzeLastAnswer(live: LoadedLive, interviewerSeq: number): Promise<void> {
  try {
    const turns = await turnsOf(live.id)
    const i = turns.findIndex((t) => t.seq === interviewerSeq)
    if (i < 1 || turns[i - 1].speaker !== 'candidate') return   // not the first words after an answer
    let a = i; while (a > 0 && turns[a - 1].speaker === 'candidate') a--
    const answer = turns.slice(a, i).map((t) => t.text).join(' ')
    if (answer.length < 160) return
    const question = [...turns.slice(0, a)].reverse().find((t) => t.speaker === 'interviewer')?.text
    const baseline = turns.slice(0, a).filter((t) => t.speaker === 'candidate').slice(0, 8).map((t) => t.text).join('\n')
    const at = turns[i - 1].startedAt.toISOString()
    const cadence = analyzeCadence({ answer, spoken: true })
    const ai = await withCost({ subjectId: live.id }, () => analyzeAiAssist({ answer, baseline, questionText: question, statedExperience: live.candidate.currentTitle }, { enabled: live.position.aiAssistCheck }))
    const ref = `U${turns[a].seq}${i - 1 > a ? `-U${turns[i - 1].seq}` : ''}`
    await storeEvents(live, [
      ...(cadence ? [{ type: cadence.type, occurredAt: at, confidence: cadence.confidence, detail: cadence.rationale, meta: { ...cadence.meta, ref } }] : []),
      ...(ai ? [{ type: ai.type, occurredAt: at, confidence: ai.confidence, detail: `${ai.rationale} "${ai.span}"`.slice(0, 300), meta: { ref } }] : []),
    ])
  } catch (e) { console.error(JSON.stringify({ evt: 'live_answer_check_failed', id: live.id, detail: (e instanceof Error ? e.message : String(e)).slice(0, 160) })) }
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2)
/** Is this "second voice" just the interviewer coming out of the candidate's speakers? */
export function isEcho(heard: string, interviewerText: string): boolean {
  const h = words(heard)
  if (!h.length) return true
  const said = new Set(words(interviewerText))
  return h.filter((w) => said.has(w)).length / h.length >= 0.6
}

/** Diarize one short segment of the candidate's own microphone as it arrives. */
export async function checkSecondVoice(live: { id: string }, buf: ArrayBuffer, mime: string, startedAt: Date, durationMs: number): Promise<void> {
  try {
    const r = await diarizeAudio(buf, mime, live.id)
    if (!r.ok || !r.segments.length) return
    const near = (await prisma.liveInterviewUtterance.findMany({
      where: { liveInterviewId: live.id, speaker: 'interviewer', endedAt: { gte: new Date(+startedAt - 20_000) }, startedAt: { lte: new Date(+startedAt + durationMs + 20_000) } }, select: { seq: true },
    })).map((x) => x.seq)
    const said = (await turnsOf(live.id)).filter((t) => near.includes(t.seq)).map((t) => t.text).join(' ')
    const real = r.segments.filter((s) => !isEcho(s.transcript, said))
    await storeEvents(live, real.map((s) => ({
      type: 'second_voice' as const, occurredAt: new Date(+startedAt + s.startSec * 1000).toISOString(), durationMs: Math.round((s.endSec - s.startSec) * 1000), confidence: s.confidence,
      detail: `Second voice for ${Math.max(1, Math.round(s.endSec - s.startSec))}s`, meta: { wordCount: s.wordCount, transcriptEnc: encryptString(s.transcript), source: 'live_segment' },
    })))
  } catch (e) { console.error(JSON.stringify({ evt: 'live_second_voice_failed', id: live.id, detail: (e instanceof Error ? e.message : String(e)).slice(0, 160) })) }
}
