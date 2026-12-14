import type { SelectedRubric, RubricTier } from '@/lib/screen/rubrics/types'
import type { Confidence } from '@/lib/screen/session/confidence'

// ── Interview (Stage 3): shared shapes (Screen-scoped, isomorphic) ─────────
// A person interviews; the AI assists the INTERVIEWER only. Nothing typed here
// as copilot output may ever be sent to the candidate's browser — the candidate
// view is built separately (lib/screen/live/view.ts).

export const LIVE_STATUSES = ['scheduled', 'live', 'completed', 'cancelled', 'no_show'] as const
export type LiveStatus = (typeof LIVE_STATUSES)[number]
export const LIVE_STATUS_LABEL: Record<string, string> = {
  scheduled: 'Scheduled', live: 'In progress', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show',
}

/** Mesh video: everyone connects to everyone, so the room stays small. */
export const MAX_INTERVIEWERS = 4
export const DURATIONS = [30, 45, 60, 75, 90] as const
/** A participant is "here" while their browser has checked in this recently. */
export const PRESENT_MS = 9_000

export type Surface = 'none' | 'code' | 'board'
export const isSurface = (v: unknown): v is Surface => v === 'none' || v === 'code' || v === 'board'

export type IdentityVerdict = 'confirmed' | 'unsure' | 'different'
export const isIdentityVerdict = (v: unknown): v is IdentityVerdict => v === 'confirmed' || v === 'unsure' || v === 'different'

/** A competency as the interviewer sees it. */
export interface Competency { rubricId: string; tier: RubricTier; name: string; area: string; statement: string; strong: string; weak: string }
export const toCompetency = (r: SelectedRubric): Competency => ({ rubricId: r.rubricId, tier: r.tier, name: r.subSkill, area: r.area, statement: r.statement, strong: r.strong, weak: r.weak })

// touched = it came up; evidenced = the candidate gave something you could score
export type Depth = 'touched' | 'evidenced'
export interface CoverageEntry { depth: Depth; refs: number[]; manual?: boolean }
export type Coverage = Record<string, CoverageEntry>

export interface BriefQuestion {
  id: string
  question: string
  why: string
  basis: 'claim' | 'gap' | 'earlier_stage'   // résumé claim · role requirement not evidenced · something from Screen / Solve
  quote: string | null                        // verbatim from the résumé (checked), else null
  rubricId: string | null
  listenFor: string
  used?: boolean
}
export interface LiveBrief { summary: string; questions: BriefQuestion[]; generatedAt: string }

export interface DraftRating {
  rubricId: string
  score: number | null          // 0-10; null = insufficient evidence (never a guess)
  confidence: Confidence | null
  demonstrated: string          // what the candidate DID show (first, always)
  gap: string
  refs: number[]                // utterance numbers (U#) behind it
}
export interface LiveDraft { ratings: DraftRating[]; summary: string; strengths: string[]; concerns: string[]; caveats: string[]; generatedAt: string }

export interface Rating { rubricId: string; score: number | null; note: string; refs: number[] }
export type LiveRecommendation = 'strong_yes' | 'yes' | 'maybe' | 'no'
export const RECOMMENDATIONS: LiveRecommendation[] = ['strong_yes', 'yes', 'maybe', 'no']
export const REC_LABEL: Record<LiveRecommendation, string> = { strong_yes: 'Strong yes', yes: 'Yes', maybe: 'Maybe', no: 'No' }
export const isRec = (v: unknown): v is LiveRecommendation => typeof v === 'string' && (RECOMMENDATIONS as string[]).includes(v)

/** Same words as the AI scorers' scale (lib/screen/session/fair-scoring.ts). */
export const SCALE: { from: number; to: number; label: string }[] = [
  { from: 0, to: 0, label: 'No answer' }, { from: 1, to: 2, label: 'Incorrect or no valid point' }, { from: 3, to: 3, label: 'A fragment of a valid point' },
  { from: 4, to: 5, label: 'Correct but shallow' }, { from: 6, to: 7, label: 'Solid' }, { from: 8, to: 9, label: 'Strong' }, { from: 10, to: 10, label: 'Exceptional' },
]
export const scaleLabel = (n: number) => SCALE.find((s) => n >= s.from && n <= s.to)?.label ?? ''
