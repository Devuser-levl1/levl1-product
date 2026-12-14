// ── Pricing maths for the internal margin calculator (pure, isomorphic) ────
// All amounts in one currency, before GST.
//   loaded cost  = (variable + shared + fixed ÷ volume) × (1 + buffer)
//   net revenue  = price × (1 − discount) × (1 − payment fee)
//   margin       = (net revenue − loaded cost) ÷ discounted price
// ⇒ price for margin m = loaded ÷ ((1 − discount) × (1 − fee − m))

export interface PriceInputs {
  variable: number      // direct variable cost per interview
  shared: number        // setup, unfinished and internal runs, per completed interview
  fixedMonthly: number
  volume: number        // interviews per month
  buffer: number        // 0.1 = 10 % on cost
  discount: number      // average discount off the list price
  fee: number           // payment-gateway fee on what is charged
}

export interface Loaded { variable: number; shared: number; fixed: number; buffer: number; total: number }

export function loadedCost(i: PriceInputs): Loaded | null {
  if (!(i.volume > 0)) return null
  const fixed = i.fixedMonthly / i.volume
  const base = i.variable + i.shared + fixed
  return { variable: i.variable, shared: i.shared, fixed, buffer: base * i.buffer, total: base * (1 + i.buffer) }
}

/** List price that leaves `margin` after discount and payment fee. null = impossible (margin + fee ≥ 100 %). */
export function priceFor(i: PriceInputs, margin: number): number | null {
  const c = loadedCost(i)
  const keep = (1 - i.discount) * (1 - i.fee - margin)
  return c && keep > 0 ? c.total / keep : null
}
export const breakEven = (i: PriceInputs) => priceFor(i, 0)

/** Net margin at a given list price (share of what the customer pays). */
export function marginAt(i: PriceInputs, price: number): { margin: number; profit: number } | null {
  const c = loadedCost(i)
  const paid = price * (1 - i.discount)
  if (!c || !(paid > 0)) return null
  const profit = paid * (1 - i.fee) - c.total
  return { margin: profit / paid, profit }
}

// ── Months (UTC, like vendor billing) ──────────────────────────────────────
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
export const monthOf = (d: Date) => d.toISOString().slice(0, 7)
export const monthStart = (m: string) => new Date(`${m}-01T00:00:00.000Z`)
export function addMonths(m: string, n: number): string {
  const d = monthStart(m); d.setUTCMonth(d.getUTCMonth() + n); return monthOf(d)
}
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let m = from; m <= to && out.length < 24; m = addMonths(m, 1)) out.push(m)
  return out
}

// ── Invoice reconciliation ─────────────────────────────────────────────────
/** Actual ÷ estimated. One bill covers many metrics, so the gap scales every rate by the same factor. */
export function invoiceFactor(estimated: number, billed: number, excluded: number): number | null {
  const net = billed - excluded
  return estimated > 0 && net >= 0 ? net / estimated : null
}

export function stats(xs: number[]) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const q = (p: number) => { const i = (s.length - 1) * p; const lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo) }
  return { n: s.length, avg: s.reduce((a, b) => a + b, 0) / s.length, min: s[0], p50: q(0.5), p90: q(0.9), max: s[s.length - 1] }
}

export function histogram(xs: number[], bins = 10): { from: number; to: number; count: number }[] {
  if (!xs.length) return []
  const min = Math.min(...xs), max = Math.max(...xs)
  if (max === min) return [{ from: min, to: max, count: xs.length }]
  const n = Math.min(bins, Math.max(3, Math.ceil(Math.sqrt(xs.length)) + 1)), w = (max - min) / n
  const out = Array.from({ length: n }, (_, i) => ({ from: min + i * w, to: min + (i + 1) * w, count: 0 }))
  for (const x of xs) out[Math.min(n - 1, Math.floor((x - min) / w))].count++
  return out
}
