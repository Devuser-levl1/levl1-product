// ── Interviewer test harness: persona model (Screen-scoped, isomorphic) ─────
// A persona is DATA (lib/screen/harness/personas/*.json): add a file to turn a
// real-world case into a permanent regression test. Everything random about a
// run (pauses, clarifying, interrupting) is decided by a seeded PRNG, so a run
// is reproducible from its seed.

export type Knowledge = 'strong' | 'shallow' | 'absent' | 'admitted_gap'

export interface Persona {
  id: string
  name: string
  summary: string
  profile: { name: string; seniority: string; background: string; location?: string; yearsExperience?: number; noticePeriod?: string }
  /** length 'demo' runs the public demo gallery's exact interview (default 'short'). */
  role: { preset: string; logistics?: Record<string, unknown>; length?: 'short' | 'demo' }
  knowledge: { default: Knowledge; topics?: Record<string, Knowledge> }
  traits: {
    style?: string
    pauses?: { probability: number; minMs: number; maxMs: number; style: 'mid' | 'sentence' | 'both' }
    clarify?: { probability: number }
    interrupt?: { probability: number }
    noise?: { probability: number }
    contradict?: { field: string; earlyValue: string; laterValue: string; note: string }
    admitGap?: { note: string }
    mentionLocationEarly?: boolean
    closingQuestion?: string
  }
  expect: { scoreBand: [number, number]; focus?: string[] }
}

export function sanitizePersona(raw: unknown): Persona | null {
  const o = raw as Persona
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || !o.profile?.name || !o.role?.preset || !Array.isArray(o.expect?.scoreBand)) return null
  return o
}

/** Deterministic PRNG (mulberry32) from a string seed. */
export function rng(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19) }
  let a = h >>> 0
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
/** One decision for (run seed, turn, purpose) — same inputs, same answer. */
export const roll = (seed: string, turn: number, purpose: string) => rng(`${seed}:${turn}:${purpose}`)()

export interface Chunk { text: string; pauseAfterMs: number }

const CONNECTIVES = /\b(and|but|so|because|which|then|like)\b/gi

/**
 * Split a spoken answer into chunks with the persona's pauses.
 *  'mid'      — pause right after a connective / comma (mid-thought)
 *  'sentence' — pause after a complete sentence, then carry on
 */
export function chunkAnswer(text: string, p: Persona, seed: string, turn: number): Chunk[] {
  const t = text.replace(/\s+/g, ' ').trim()
  const cfg = p.traits.pauses
  if (!cfg || t.split(' ').length < 14 || roll(seed, turn, 'pause') >= cfg.probability) return [{ text: t, pauseAfterMs: 0 }]
  let n = 0
  const pauseMs = () => Math.round(cfg.minMs + (cfg.maxMs - cfg.minMs) * roll(seed, turn, `ms${n++}`))
  const style = cfg.style === 'both' ? (roll(seed, turn, 'style') < 0.5 ? 'mid' : 'sentence') : cfg.style
  if (style === 'sentence') {
    const m = t.match(/^(.{25,}?[.!?])\s+(.+)$/)
    if (m) return [{ text: m[1], pauseAfterMs: pauseMs() }, { text: m[2], pauseAfterMs: 0 }]
  }
  // mid-thought: cut after a connective or comma near the middle
  const words = t.split(' ')
  const target = Math.floor(words.length * 0.45)
  let cut = -1
  for (let i = target; i < words.length - 4; i++) { const w = words[i].toLowerCase().replace(/[^a-z,]/g, ''); if (CONNECTIVES.test(w) || w.endsWith(',')) { cut = i; break } CONNECTIVES.lastIndex = 0 }
  if (cut < 0) cut = target
  return [{ text: words.slice(0, cut + 1).join(' '), pauseAfterMs: pauseMs() }, { text: words.slice(cut + 1).join(' '), pauseAfterMs: 0 }]
}
