// ── Effective-dated unit rates (pure) ──────────────────────────────────────
export interface Rate { provider: string; model: string; metric: string; priceUsd: number; per: number; effectiveFrom: Date }

/**
 * The rate in force at a moment: an exact-model rate beats an any-model ('')
 * one; newest effectiveFrom <= at wins. Usage older than the first rate is
 * priced at that first rate (it was simply entered late). null = never set.
 */
export function rateAt<T extends Rate>(rates: T[], provider: string, model: string | null, metric: string, at: Date): T | null {
  const of = (m: string) => rates.filter((r) => r.provider === provider && r.metric === metric && r.model === m).sort((a, b) => +b.effectiveFrom - +a.effectiveFrom)
  for (const list of model ? [of(model), of('')] : [of('')]) {
    if (list.length) return list.find((r) => +r.effectiveFrom <= +at) ?? list[list.length - 1]
  }
  return null
}

export const unitPrice = (r: Rate) => r.priceUsd / (r.per || 1)
