import { prisma } from '@/lib/prisma'
import { COST_KIND } from '@/lib/costs/meter'
import { METRICS, PROVIDERS, isMetric, isProvider, type Driver, type Provider } from '@/lib/costs/metrics'
import { rateAt, unitPrice, type Rate } from '@/lib/costs/rates'
import { LIVE_INTERVIEW_MODEL, SCORING_MODEL, SCREEN_UTILITY_MODEL } from '@/lib/screen/interview/model'
import { CLAUDE_MODEL } from '@/lib/ai/model'
import { ttsModel, sttLiveModel, sttBatchModel } from '@/lib/screen/interview/voice-config'
import { PLANS } from '@/lib/plans'
import { addMonths, histogram, invoiceFactor, monthOf, monthStart, monthsBetween, stats } from './calc'

// ── Internal economics (admin console OWNERS only, server) ─────────────────
// Cost = raw quantity × the rate in force when it was used, computed on read,
// so correcting a rate re-prices everything it applies to. "actual" figures
// scale a month's estimate by that month's invoice; both are always returned.
// Nothing here is importable from a customer-facing route by design — keep it so.

export const STALE_DAYS = Math.max(1, Number(process.env.COST_RATE_STALE_DAYS) || 30)
const DAY = 86400_000

interface Group { month: string; stage: string; isDemo: boolean; provider: string; model: string | null; metric: string; purpose: string | null; subjectId: string | null; agencyId: string; clientId: string | null; quantity: number; events: number; est: number | null }

type RateRow = Rate & { id: string; reviewedAt: Date; source: string; note: string | null; createdBy: string; createdAt: Date }

/** Ledger totals for a month, split wherever a rate changed so each part gets its own rate. */
async function monthGroups(month: string, rates: Rate[]): Promise<Group[]> {
  const start = monthStart(month), end = monthStart(addMonths(month, 1))
  const cuts = Array.from(new Set([+start, ...rates.filter((r) => r.provider !== 'fx').map((r) => +r.effectiveFrom).filter((t) => t > +start && t < +end), +end])).sort((a, b) => a - b)
  const parts = await Promise.all(cuts.slice(0, -1).map(async (t, i) => {
    const rows = await prisma.stageUsageEvent.groupBy({
      by: ['stage', 'isDemo', 'provider', 'model', 'costMetric', 'purpose', 'subjectId', 'agencyId', 'clientId'],
      where: { kind: COST_KIND, createdAt: { gte: new Date(t), lt: new Date(cuts[i + 1]) } },
      _sum: { quantity: true }, _count: { _all: true },
    })
    return rows.map((r): Group => {
      const quantity = r._sum.quantity ?? 0
      const rate = rateAt(rates, r.provider ?? '', r.model, r.costMetric ?? '', new Date(t))
      return { month, stage: r.stage, isDemo: r.isDemo, provider: r.provider ?? '', model: r.model, metric: r.costMetric ?? '', purpose: r.purpose, subjectId: r.subjectId, agencyId: r.agencyId, clientId: r.clientId, quantity, events: r._count._all, est: rate ? quantity * unitPrice(rate) : null }
    })
  }))
  return parts.flat()
}

const loadRates = () => prisma.costRate.findMany({ orderBy: { effectiveFrom: 'desc' } }) as Promise<RateRow[]>
const fxAt = (rates: Rate[], at: Date) => { const r = rateAt(rates, 'fx', null, 'usd_inr', at); return r ? unitPrice(r) : null }
/** To USD at the month's exchange rate; null when INR and no rate is set. */
const toUsd = (amount: number, currency: string, fx: number | null) => (currency === 'INR' ? (fx ? amount / fx : null) : amount)

export interface VendorMonth {
  provider: Provider; estimated: number; missingRates: string[]; quantities: { metric: string; model: string | null; quantity: number; estimated: number | null }[]
  invoice: { id: string; amount: number; excluded: number; currency: string; note: string | null; usd: number | null } | null
  factor: number | null     // actual ÷ estimated
  effective: { metric: string; model: string | null; per: number; unit: string; configured: number | null; derived: number }[]
  adoptBlocked: string | null
}

function vendorMonth(provider: Provider, groups: Group[], invoice: { id: string; amount: number; excludedAmount: number; currency: string; note: string | null } | null, fx: number | null, partial: string | null): VendorMonth {
  const by = new Map<string, { metric: string; model: string | null; quantity: number; estimated: number | null }>()
  for (const g of groups.filter((x) => x.provider === provider)) {
    const k = `${g.metric}|${g.model ?? ''}`
    const e = by.get(k) ?? { metric: g.metric, model: g.model, quantity: 0, estimated: 0 }
    e.quantity += g.quantity
    e.estimated = e.estimated === null || g.est === null ? null : e.estimated + g.est
    by.set(k, e)
  }
  const quantities = Array.from(by.values()).sort((a, b) => (b.estimated ?? 0) - (a.estimated ?? 0))
  const missing = quantities.filter((q) => q.estimated === null)
  const estimated = quantities.reduce((a, q) => a + (q.estimated ?? 0), 0)
  const billed = invoice ? toUsd(invoice.amount, invoice.currency, fx) : null
  const excluded = invoice ? toUsd(invoice.excludedAmount, invoice.currency, fx) : null
  const factor = billed !== null && excluded !== null && !missing.length ? invoiceFactor(estimated, billed, excluded) : null
  // With a single metered quantity the true rate is simply net bill ÷ quantity,
  // even if no rate was ever configured. With several, the one bill can't be
  // split by line, so every configured rate moves by the same factor.
  const single = quantities.length === 1 && quantities[0].quantity > 0 && billed !== null && excluded !== null ? (billed - excluded) / quantities[0].quantity : null
  const effective = quantities.flatMap((q) => {
    const m = isMetric(q.metric) ? METRICS[q.metric] : null
    const unit = single ?? (factor !== null && q.estimated !== null && q.quantity > 0 ? (q.estimated / q.quantity) * factor : null)
    return m && unit !== null && unit >= 0 ? [{ metric: q.metric, model: q.model, per: m.per, unit: m.unit, configured: q.estimated !== null && q.quantity > 0 ? (q.estimated / q.quantity) * m.per : null, derived: unit * m.per }] : []
  })
  const adoptBlocked = !invoice ? 'Enter the invoice first.'
    : billed === null ? 'Set the USD→INR rate first.'
    : billed - (excluded ?? 0) <= 0 ? 'Nothing on this bill is left after the excluded amount.'
    : partial ?? (!quantities.length ? 'No usage was captured for this vendor this month.'
    : !effective.length ? (missing.length ? 'Set a starting rate for every quantity first.' : 'Not enough usage to work out a rate.') : null)
  return {
    provider, estimated, missingRates: missing.map((q) => `${q.model ?? 'any model'} · ${isMetric(q.metric) ? METRICS[q.metric].label : q.metric}`), quantities,
    invoice: invoice ? { id: invoice.id, amount: invoice.amount, excluded: invoice.excludedAmount, currency: invoice.currency, note: invoice.note, usd: billed !== null && excluded !== null ? billed - excluded : null } : null,
    factor, effective, adoptBlocked,
  }
}

/** Why a month's bill can't be compared with captured usage yet (null = comparable). */
function partialReason(month: string, meteringStart: Date | null, now: Date): string | null {
  if (now < monthStart(addMonths(month, 1))) return 'This month isn\'t over yet.'
  if (!meteringStart || meteringStart > monthStart(month)) return 'Usage was only captured for part of this month, so the bill can\'t be compared with it.'
  return null
}

const meteringSince = async () => (await prisma.stageUsageEvent.findFirst({ where: { kind: COST_KIND }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }))?.createdAt ?? null

/** One vendor-month, recomputed from source (used by "adopt"). */
export async function reconcileVendor(month: string, provider: Provider): Promise<VendorMonth> {
  const rates = await loadRates()
  const [groups, invoice, since] = await Promise.all([
    monthGroups(month, rates),
    prisma.vendorInvoice.findUnique({ where: { month_kind_ref: { month, kind: 'variable', ref: provider } } }),
    meteringSince(),
  ])
  return vendorMonth(provider, groups, invoice, fxAt(rates, new Date(+monthStart(addMonths(month, 1)) - 1)), partialReason(month, since, new Date()))
}

interface Pair { est: number; act: number }
const pair = (): Pair => ({ est: 0, act: 0 })
const add = (p: Pair, g: Pair) => { p.est += g.est; p.act += g.act }
const DRIVERS: Driver[] = ['voice', 'stt', 'llm', 'other']
const safe = (f: () => string) => { try { return f() } catch { return null } }

export async function economics(from: string, to: string) {
  const now = new Date()
  const months = monthsBetween(from, to)
  const start = monthStart(months[0]), end = monthStart(addMonths(months[months.length - 1], 1))
  const [rates, fixedItems, invoices, meteringStart, completed, lowerBound] = await Promise.all([
    loadRates(),
    prisma.fixedCostItem.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.vendorInvoice.findMany({ where: { month: { in: months } } }),
    meteringSince(),
    prisma.interview.findMany({ where: { status: 'completed', isDemo: false, completedAt: { gte: start, lt: end } }, select: { id: true, completedAt: true } }),
    prisma.stageUsageEvent.count({ where: { kind: COST_KIND, quality: 'lower_bound', createdAt: { gte: start, lt: end } } }),
  ])
  const perMonth = await Promise.all(months.map((m) => monthGroups(m, rates)))
  const doneIds = new Set(completed.map((i) => i.id))

  // ── Months: variable (estimate vs invoice) + fixed (estimate vs actual)
  const factors = new Map<string, number>()     // month|provider → actual ÷ estimated
  const monthRows = months.map((month, i) => {
    const groups = perMonth[i]
    const fx = fxAt(rates, new Date(Math.min(+monthStart(addMonths(month, 1)) - 1, +now)))
    const partial = partialReason(month, meteringStart, now)
    const vendors = (Object.keys(PROVIDERS) as Provider[])
      .map((p) => vendorMonth(p, groups, invoices.find((v) => v.month === month && v.kind === 'variable' && v.ref === p) ?? null, fx, partial))
    // A bill only replaces the estimate once the whole month is captured.
    if (!partial) for (const v of vendors) if (v.factor !== null) factors.set(`${month}|${v.provider}`, v.factor)
    const fixed = fixedItems.filter((f) => f.startMonth <= month && (!f.endMonth || f.endMonth >= month)).map((f) => {
      const inv = invoices.find((v) => v.month === month && v.kind === 'fixed' && v.ref === f.id) ?? null
      const actual = inv ? toUsd(inv.amount, inv.currency, fx) : null
      return { id: f.id, name: f.name, estimated: toUsd(f.amount, f.currency, fx), actual, invoice: inv ? { id: inv.id, amount: inv.amount, currency: inv.currency, note: inv.note } : null }
    })
    const fixedEst = fixed.reduce((a, f) => a + (f.estimated ?? 0), 0)
    const fixedAct = fixed.reduce((a, f) => a + (f.actual ?? f.estimated ?? 0), 0)
    const used = vendors.filter((v) => v.quantities.length)
    const done = completed.filter((c) => monthOf(c.completedAt!) === month).length
    const variable = pair()
    for (const g of groups) add(variable, { est: g.est ?? 0, act: (g.est ?? 0) * (factors.get(`${month}|${g.provider}`) ?? 1) })
    const billedLines = used.filter((v) => !partial && v.factor !== null).length + fixed.filter((f) => f.actual !== null).length
    const lines = used.length + fixed.length
    return {
      month, fx, partial, completed: done, vendors, fixed, variable, fixedTotal: { est: fixedEst, act: fixedAct },
      state: lines > 0 && billedLines === lines ? 'reconciled' as const : billedLines > 0 ? 'partly' as const : 'estimated' as const,
      fxMissing: fx === null && (fixed.some((f) => f.estimated === null || (f.invoice && f.actual === null)) || vendors.some((v) => v.invoice && v.invoice.usd === null)),
    }
  })

  // ── Where the money went
  const groups = perMonth.flat()
  const cost = (g: Group): Pair => ({ est: g.est ?? 0, act: (g.est ?? 0) * (factors.get(`${g.month}|${g.provider}`) ?? 1) })
  const driverOf = (g: Group): Driver => (isMetric(g.metric) ? METRICS[g.metric].driver : 'other')
  const buckets = { direct: pair(), incomplete: pair(), setup: pair(), internal: pair(), solve: pair(), interview: pair(), other: pair() }
  const bucketOf = (g: Group): keyof typeof buckets =>
    g.stage === 'other' ? 'other' : g.isDemo ? 'internal' : g.stage === 'solve' ? 'solve' : g.stage === 'interview' ? 'interview' : g.stage === 'screen' ? (g.subjectId && doneIds.has(g.subjectId) ? 'direct' : 'incomplete') : 'setup'
  const drivers = new Map<Driver, Pair>(DRIVERS.map((d) => [d, pair()]))
  const byModel = new Map<string, Pair & { provider: string; model: string }>()
  const byPurpose = new Map<string, Pair & { events: number }>()
  const perInterview = new Map<string, { id: string; agencyId: string; clientId: string | null; total: Pair; drivers: Record<Driver, Pair>; hasVoice: boolean; hasStt: boolean }>()
  const agencies = new Map<string, { total: Pair; interviews: Set<string> }>()
  const clients = new Map<string, { agencyId: string; clientId: string | null; total: Pair; interviews: Set<string> }>()
  for (const g of groups) {
    const c = cost(g), b = bucketOf(g)
    add(buckets[b], c)
    if (b === 'other') continue
    add(drivers.get(driverOf(g))!, c)
    const mk = `${g.provider}|${g.model ?? ''}`
    const m = byModel.get(mk) ?? byModel.set(mk, { ...pair(), provider: g.provider, model: g.model ?? '' }).get(mk)!; add(m, c)
    const pk = g.purpose ?? 'unknown'
    const p = byPurpose.get(pk) ?? byPurpose.set(pk, { ...pair(), events: 0 }).get(pk)!; add(p, c); p.events += g.events
    if (b === 'direct') {
      const id = g.subjectId!
      const iv = perInterview.get(id) ?? perInterview.set(id, { id, agencyId: g.agencyId, clientId: g.clientId, total: pair(), drivers: { voice: pair(), stt: pair(), llm: pair(), other: pair() }, hasVoice: false, hasStt: false }).get(id)!
      add(iv.total, c); add(iv.drivers[driverOf(g)], c)
      if (g.metric === 'tts_chars') iv.hasVoice = true
      if (g.metric === 'stt_live_seconds') iv.hasStt = true
    }
    if (b !== 'internal') {   // customers: everything run for them, finished or not
      const a = agencies.get(g.agencyId) ?? agencies.set(g.agencyId, { total: pair(), interviews: new Set() }).get(g.agencyId)!
      const ck = `${g.agencyId}|${g.clientId ?? ''}`
      const cl = clients.get(ck) ?? clients.set(ck, { agencyId: g.agencyId, clientId: g.clientId, total: pair(), interviews: new Set() }).get(ck)!
      add(a.total, c); add(cl.total, c)
      if (b === 'direct') { a.interviews.add(g.subjectId!); cl.interviews.add(g.subjectId!) }
    }
  }
  const [agencyNames, clientNames] = await Promise.all([
    prisma.agency.findMany({ where: { id: { in: Array.from(agencies.keys()) } }, select: { id: true, name: true } }),
    prisma.client.findMany({ where: { id: { in: Array.from(clients.values()).flatMap((c) => c.clientId ?? []) } }, select: { id: true, name: true } }),
  ])
  const aName = new Map(agencyNames.map((a) => [a.id, a.name])), cName = new Map(clientNames.map((c) => [c.id, c.name]))

  // ── Per interview (completed real interviews that were metered)
  const ivs = Array.from(perInterview.values())
  const n = ivs.length
  const avg = (p: Pair): Pair => (n ? { est: p.est / n, act: p.act / n } : pair())
  const shared = pair(); for (const k of ['incomplete', 'setup', 'internal'] as const) add(shared, buckets[k])
  const fixedTotal = pair(); monthRows.forEach((m) => add(fixedTotal, m.fixedTotal))
  const perDriver = Object.fromEntries(DRIVERS.map((d) => { const p = pair(); ivs.forEach((i) => add(p, i.drivers[d])); return [d, avg(p)] })) as Record<Driver, Pair>

  // ── Rates: every quantity in use or expected, with its current rate
  const want = new Map<string, { provider: string; model: string; metric: string }>()
  const need = (provider: string, model: string | null, metric: string) => want.set(`${provider}|${model ?? ''}|${metric}`, { provider, model: model ?? '', metric })
  for (const m of Array.from(new Set([LIVE_INTERVIEW_MODEL, SCORING_MODEL, SCREEN_UTILITY_MODEL, CLAUDE_MODEL]))) { need('anthropic', m, 'llm_input_tokens'); need('anthropic', m, 'llm_output_tokens') }
  need('elevenlabs', safe(ttsModel), 'tts_chars'); need('elevenlabs', safe(sttLiveModel), 'stt_live_seconds'); need('elevenlabs', safe(sttBatchModel), 'stt_batch_seconds')
  need('judge0', null, 'code_runs'); need('twilio', null, 'whatsapp_messages')
  const inUse = new Set<string>()
  for (const g of groups) { need(g.provider, g.model, g.metric); inUse.add(`${g.provider}|${g.model ?? ''}|${g.metric}`) }
  for (const r of rates) if (r.provider !== 'fx') need(r.provider, r.model, r.metric)
  const age = (d: Date) => Math.floor((+now - +d) / DAY)
  const rateView = (r: RateRow | null) => r && { id: r.id, priceUsd: r.priceUsd, per: r.per, effectiveFrom: r.effectiveFrom.toISOString(), reviewedAt: r.reviewedAt.toISOString(), reviewedDaysAgo: age(r.reviewedAt), stale: age(r.reviewedAt) >= STALE_DAYS, source: r.source, note: r.note, createdBy: r.createdBy }
  const rateRows = Array.from(want.entries()).filter(([, w]) => isProvider(w.provider) && isMetric(w.metric)).map(([k, w]) => {
    const exact = rates.filter((r) => r.provider === w.provider && r.model === w.model && r.metric === w.metric)
    return { ...w, inUse: inUse.has(k), current: rateView(rateAt(rates, w.provider, w.model || null, w.metric, now)), history: exact.map((r) => rateView(r)!) }
  }).sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model) || a.metric.localeCompare(b.metric))
  const fxRows = rates.filter((r) => r.provider === 'fx' && r.metric === 'usd_inr')

  // ── Known blind spots, stated rather than estimated
  const metered = completed.filter((c) => perInterview.has(c.id)).length
  const gaps: { level: 'warning' | 'info'; text: string }[] = []
  const unpriced = rateRows.filter((r) => r.inUse && !r.current)
  if (unpriced.length) gaps.push({ level: 'warning', text: `${unpriced.length} quantit${unpriced.length === 1 ? 'y was' : 'ies were'} used but ${unpriced.length === 1 ? 'has' : 'have'} no rate, so ${unpriced.length === 1 ? 'it counts' : 'they count'} as zero and every total below is too low. Set ${unpriced.length === 1 ? 'it' : 'them'} under Rates.` })
  if (completed.length > metered) gaps.push({ level: 'warning', text: `${completed.length - metered} of ${completed.length} completed interviews have no captured usage${meteringStart ? ` (capture began ${meteringStart.toISOString().slice(0, 10)})` : ''}. They are left out of the averages, not estimated.` })
  const noStt = ivs.filter((i) => !i.hasStt).length, noVoice = ivs.filter((i) => !i.hasVoice).length
  if (noStt) gaps.push({ level: 'warning', text: `${noStt} interview${noStt === 1 ? '' : 's'} reported no live transcription audio. Either the browser's own speech recognition was used (free) or the browser closed before reporting.` })
  if (noVoice) gaps.push({ level: 'warning', text: `${noVoice} interview${noVoice === 1 ? '' : 's'} recorded no interviewer speech.` })
  if (lowerBound) gaps.push({ level: 'info', text: `${lowerBound} second-voice check${lowerBound === 1 ? '' : 's'} didn't return an audio length, so the last spoken word was used. The real figure is slightly higher.` })
  if (monthRows.some((m) => m.fxMissing)) gaps.push({ level: 'warning', text: 'Some amounts are in rupees but no USD→INR rate is set, so they are left out of the totals.' })
  gaps.push(
    { level: 'info', text: 'Live transcription seconds are reported by the candidate\'s browser, because the audio goes straight from there to ElevenLabs. Everything else is read on our server.' },
    { level: 'info', text: 'Not captured: Levl1 Hire\'s own AI use, including its résumé reading. It is on the same Anthropic account, so enter its share as "not Screen or Solve" when you add that invoice.' },
    { level: 'info', text: 'Not captured: model calls that fail partway, voice health checks, and re-tries inside a vendor\'s own service.' },
  )

  // One input-token row per call, so rows = résumés.
  const calls = (purpose: string) => groups.filter((g) => g.purpose === purpose && g.metric === 'llm_input_tokens').reduce((a, g) => a + g.events, 0)

  return {
    resumes: { parsed: calls('resume_parse'), ocr: calls('resume_ocr') },
    from: months[0], to: months[months.length - 1], meteringStart: meteringStart?.toISOString() ?? null, staleDays: STALE_DAYS,
    fx: rateView(rateAt(rates, 'fx', null, 'usd_inr', now) as RateRow | null), fxHistory: fxRows.map((r) => rateView(r)!),
    months: monthRows,
    buckets, drivers: DRIVERS.map((d) => ({ driver: d, ...drivers.get(d)! })),
    models: Array.from(byModel.values()).sort((a, b) => b.est - a.est),
    purposes: Array.from(byPurpose.entries()).map(([purpose, v]) => ({ purpose, ...v })).sort((a, b) => b.est - a.est),
    perInterview: {
      completed: completed.length, metered: n,
      direct: avg(buckets.direct), drivers: perDriver, shared: avg(shared),
      fixed: completed.length ? { est: fixedTotal.est / completed.length, act: fixedTotal.act / completed.length } : null,
      stats: { est: stats(ivs.map((i) => i.total.est)), act: stats(ivs.map((i) => i.total.act)) },
      histogram: { est: histogram(ivs.map((i) => i.total.est)), act: histogram(ivs.map((i) => i.total.act)) },
      top: [...ivs].sort((a, b) => b.total.est - a.total.est).slice(0, 10).map((i) => ({ id: i.id, agency: aName.get(i.agencyId) ?? '—', client: i.clientId ? cName.get(i.clientId) ?? null : null, total: i.total, drivers: i.drivers })),
    },
    fixedTotal,
    agencies: Array.from(agencies.entries()).map(([id, a]) => ({ id, name: aName.get(id) ?? 'Not linked to an account', total: a.total, interviews: a.interviews.size })).sort((a, b) => b.total.est - a.total.est),
    clients: Array.from(clients.values()).map((c) => ({ id: c.clientId, name: c.clientId ? cName.get(c.clientId) ?? 'Deleted client' : 'No client', agency: aName.get(c.agencyId) ?? 'Not linked to an account', total: c.total, interviews: c.interviews.size })).sort((a, b) => b.total.est - a.total.est),
    rates: rateRows,
    fixedItems: fixedItems.map((f) => ({ id: f.id, name: f.name, amount: f.amount, currency: f.currency, startMonth: f.startMonth, endMonth: f.endMonth, note: f.note })),
    plans: Object.values(PLANS).map((p) => ({ name: p.name, priceInr: p.price / 100, interviews: p.interviewsPerMonth })),
    gaps,
  }
}
export type Economics = Awaited<ReturnType<typeof economics>>
