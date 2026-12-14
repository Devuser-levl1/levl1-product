// ── Integrity episodes (isomorphic, pure) ─────────────────────────────────
// The browser reports an ongoing condition every few seconds ("no face" ×20 =
// one person leaning out of view). People should be told once, and the review
// status should count it once, so repeats of one type close together are merged.

const GAP_MS = 45_000
export interface RawEvent { id?: string; type: string; occurredAt: Date | string; confidence: number; durationMs?: number | null }

export function episodes<T extends RawEvent>(events: T[]): (T & { ids: string[]; count: number; until: Date })[] {
  const out: (T & { ids: string[]; count: number; until: Date })[] = []
  const open = new Map<string, T & { ids: string[]; count: number; until: Date }>()
  for (const e of [...events].sort((a, b) => +new Date(a.occurredAt) - +new Date(b.occurredAt))) {
    const at = new Date(e.occurredAt), last = open.get(e.type)
    if (last && +at - +last.until <= GAP_MS) {
      last.count++; last.until = at; if (e.id) last.ids.push(e.id)
      last.confidence = Math.max(last.confidence, e.confidence)
      continue
    }
    const x = { ...e, ids: e.id ? [e.id] : [], count: 1, until: at }
    open.set(e.type, x); out.push(x)
  }
  return out
}
