import { PRODUCTS } from '@/config/site'

// ── Hiring funnel per role (Screen-scoped, isomorphic) ─────────────────────
// A role's funnel is an ordered subset of the three stages, e.g. Screen only,
// Screen → Interview, Screen → Solve → Interview, or Interview on its own.
// Solve is never required. Each stage has a gate on the way OUT of it:
//   manual  a person moves the candidate on (default)
//   score   at or above minScore the candidate moves on automatically; below it
//           they WAIT for a person. Nobody is ever rejected by a gate, and a
//           score that needs review (low confidence, integrity flags, a split
//           panel) always waits for a person too.

export const STAGE_KEYS = ['screen', 'solve', 'interview'] as const
export type StageKey = (typeof STAGE_KEYS)[number]
export const isStage = (v: unknown): v is StageKey => typeof v === 'string' && (STAGE_KEYS as readonly string[]).includes(v)
export const STAGE_NAME: Record<StageKey | 'done', string> = { screen: PRODUCTS.screen.name, solve: PRODUCTS.takeHome.name, interview: PRODUCTS.liveInterview.name, done: 'Decision' }

export interface Gate { mode: 'manual' | 'score'; minScore: number }
export interface FunnelStage { key: StageKey; gate: Gate }
export interface FunnelConfig { stages: FunnelStage[] }
export const DEFAULT_GATE: Gate = { mode: 'manual', minScore: 70 }

/** Stages keep their natural order; unknown / repeated ones are dropped. null when nothing usable. */
export function sanitizeFunnel(raw: unknown): FunnelConfig | null {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { stages?: unknown }).stages) ? (raw as { stages: unknown[] }).stages : null
  if (!list) return null
  const stages = STAGE_KEYS.flatMap((key) => {
    const s = list.find((x) => x && typeof x === 'object' && (x as { key?: unknown }).key === key) as { gate?: { mode?: unknown; minScore?: unknown } } | undefined
    if (!s) return []
    const n = Math.round(Number(s.gate?.minScore))
    return [{ key, gate: { mode: s.gate?.mode === 'score' ? 'score' as const : 'manual' as const, minScore: Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : DEFAULT_GATE.minScore } }]
  })
  return stages.length ? { stages } : null
}

/** A role nobody has configured yet: infer it from what the role already uses. */
export const inferFunnel = (p: { solveEnabled: boolean; hasInterview: boolean }): FunnelConfig =>
  ({ stages: (['screen', ...(p.solveEnabled ? ['solve'] : []), ...(p.hasInterview ? ['interview'] : [])] as StageKey[]).map((key) => ({ key, gate: { ...DEFAULT_GATE } })) })

export const nextStage = (c: FunnelConfig, from: StageKey): StageKey | 'done' => c.stages[c.stages.findIndex((s) => s.key === from) + 1]?.key ?? 'done'

// ── One candidate at one stage ─────────────────────────────────────────────
export interface StageResult {
  state: 'not_started' | 'invited' | 'in_progress' | 'finished' | 'stopped'   // stopped = expired / cancelled / no-show / withdrawn
  label: string
  score: number | null
  recommendation: string | null
  review: string[]          // why a person must look before anything moves
  href: string | null
  at: string | null
}
export type GateOutcome = 'waiting' | 'manual' | 'met' | 'below' | 'review'

export function gateOutcome(r: StageResult | undefined, gate: Gate): GateOutcome {
  if (!r || r.state !== 'finished') return 'waiting'
  if (gate.mode === 'manual') return 'manual'
  if (r.score === null || r.review.length) return 'review'
  return r.score >= gate.minScore ? 'met' : 'below'
}

/** One recorded move: who, when, and why. */
export interface FunnelMove { at: string; from: string; to: string; by: string; how: 'manual' | 'score'; note?: string }
