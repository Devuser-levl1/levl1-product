import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import type { CostMetric, Provider } from './metrics'
import { rateAt, unitPrice, type Rate } from './rates'

// ── Cost metering (server-only, PASSIVE) ───────────────────────────────────
// Records the REAL quantity each provider call consumed into the existing usage
// ledger (StageUsageEvent, kind 'cost'). Fire-and-forget by design: callers
// never await it, it never throws, and a failure is logged loudly
// (evt cost_not_recorded) — metering must not slow or break an interview.
//
// Attribution: pass a scope, or wrap the work in withCost() so calls deep
// inside (code execution, scoring helpers) inherit it. Usage with no scope is
// still recorded, so a vendor's monthly total is complete.
//
// INTERNAL ONLY: nothing customer-facing may read these rows.

export const COST_KIND = 'cost'

export interface CostScope {
  subjectId?: string | null    // Interview, SolveSubmission or LiveInterview id (resolved below)
  positionId?: string | null
  agencyId?: string | null
  isDemo?: boolean             // force internal (test harness)
  stage?: 'screen' | 'solve' | 'interview' | 'setup' | 'other'
}
export interface CostRow { provider: Provider; model?: string | null; metric: CostMetric; quantity: number; quality?: 'measured' | 'client_reported' | 'lower_bound' }

const als = new AsyncLocalStorage<CostScope>()
/** Attribute every metered call inside fn to this scope. */
export const withCost = <T>(scope: CostScope, fn: () => T): T => als.run({ ...als.getStore(), ...scope }, fn)

export const hasCostScope = () => als.getStore() !== undefined

interface Resolved { agencyId: string; positionId: string | null; clientId: string | null; subjectId: string | null; stage: string; isDemo: boolean }
const CACHE_MS = 10 * 60_000
const cache = new Map<string, { at: number; v: Resolved | null }>()

async function cached(key: string, load: () => Promise<Resolved | null>): Promise<Resolved | null> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.v
  const v = await load()
  if (cache.size > 2000) cache.clear()
  cache.set(key, { at: Date.now(), v })
  return v
}

async function resolve(raw: CostScope): Promise<Resolved> {
  // Solve voice tokens are bound to 'solve:<submission id>'.
  const s = { ...raw, subjectId: raw.subjectId?.replace(/^solve:/, '') ?? null }
  const pos = { select: { id: true, agencyId: true, clientId: true } } as const
  const found =
    (s.subjectId ? await cached(`s:${s.subjectId}`, async () => {
      const iv = await prisma.interview.findUnique({ where: { id: s.subjectId! }, select: { id: true, isDemo: true, position: pos } })
      if (iv) return { agencyId: iv.position.agencyId ?? 'none', positionId: iv.position.id, clientId: iv.position.clientId, subjectId: iv.id, stage: 'screen', isDemo: iv.isDemo }
      const sv = await prisma.solveSubmission.findUnique({ where: { id: s.subjectId! }, select: { id: true, isDemo: true, agencyId: true, position: pos } })
      if (sv) return { agencyId: sv.agencyId, positionId: sv.position.id, clientId: sv.position.clientId, subjectId: sv.id, stage: 'solve', isDemo: sv.isDemo }
      const lv = await prisma.liveInterview.findUnique({ where: { id: s.subjectId! }, select: { id: true, isDemo: true, agencyId: true, position: pos } })
      return lv ? { agencyId: lv.agencyId, positionId: lv.position.id, clientId: lv.position.clientId, subjectId: lv.id, stage: 'interview', isDemo: lv.isDemo } : null
    }) : null) ??
    (s.positionId ? await cached(`p:${s.positionId}`, async () => {
      const p = await prisma.position.findUnique({ where: { id: s.positionId! }, select: { id: true, agencyId: true, clientId: true, isDemo: true } })
      return p ? { agencyId: p.agencyId ?? 'none', positionId: p.id, clientId: p.clientId, subjectId: null, stage: 'setup', isDemo: p.isDemo } : null
    }) : null)
  const base = found ?? { agencyId: s.agencyId ?? 'none', positionId: null, clientId: null, subjectId: null, stage: s.stage ?? 'setup', isDemo: false }
  return { ...base, isDemo: base.isDemo || !!s.isDemo }
}

let rateCache: { at: number; rates: Rate[] } | null = null
async function currentRates(): Promise<Rate[]> {
  if (rateCache && Date.now() - rateCache.at < 60_000) return rateCache.rates
  const rates = await prisma.costRate.findMany({ select: { provider: true, model: true, metric: true, priceUsd: true, per: true, effectiveFrom: true } })
  rateCache = { at: Date.now(), rates }
  return rates
}

/** Record raw usage. Returns immediately; never throws. */
export function recordCost(purpose: string, rows: CostRow[], scope?: CostScope): void {
  const used = rows.filter((r) => Number.isFinite(r.quantity) && r.quantity > 0)
  if (!used.length) return
  const s = { ...als.getStore(), ...scope }
  const at = new Date()
  void (async () => {
    const [who, rates] = await Promise.all([resolve(s), currentRates().catch(() => [] as Rate[])])
    await prisma.stageUsageEvent.createMany({
      data: used.map((r) => {
        const rate = rateAt(rates, r.provider, r.model ?? null, r.metric, at)
        return {
          kind: COST_KIND, refId: randomUUID(), createdAt: at, units: 1,
          agencyId: who.agencyId, stage: who.stage, isDemo: who.isDemo, subjectId: who.subjectId, positionId: who.positionId, clientId: who.clientId,
          provider: r.provider, model: r.model ?? null, costMetric: r.metric, quantity: r.quantity,
          costUsd: rate ? r.quantity * unitPrice(rate) : null, quality: r.quality ?? 'measured', purpose,
        }
      }),
    })
  })().catch((e) => console.error(JSON.stringify({ evt: 'cost_not_recorded', purpose, rows: used.length, detail: (e instanceof Error ? e.message : String(e)).slice(0, 200) })))
}

/** Interview id from a request body. Only attributes cost when that interview exists. */
export const costSubject = (body: unknown): string | null => {
  const id = (body as { interviewId?: unknown } | null)?.interviewId
  return typeof id === 'string' && id ? id.slice(0, 64) : null
}

interface ClaudeUsage { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }

/** Meter a finished Claude message from the usage Anthropic returned. Passes the message through. */
export function meterClaude<T extends { model: string; usage: ClaudeUsage }>(res: T, purpose: string, scope?: CostScope): T {
  try {
    const u = res.usage
    const model = res.model.replace(/-\d{8}$/, '')   // dated snapshots bill as their model
    recordCost(purpose, [
      { provider: 'anthropic', model, metric: 'llm_input_tokens', quantity: u.input_tokens },
      { provider: 'anthropic', model, metric: 'llm_output_tokens', quantity: u.output_tokens },
      { provider: 'anthropic', model, metric: 'llm_cache_write_tokens', quantity: u.cache_creation_input_tokens ?? 0 },
      { provider: 'anthropic', model, metric: 'llm_cache_read_tokens', quantity: u.cache_read_input_tokens ?? 0 },
    ], scope)
  } catch (e) { console.error(JSON.stringify({ evt: 'cost_not_recorded', purpose, detail: e instanceof Error ? e.message : String(e) })) }
  return res
}
