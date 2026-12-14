import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { adminIdentity, type AdminContext } from '@/lib/adminAuth'
import { auditAdmin } from '@/lib/admin/team'
import { economics, reconcileVendor } from '@/lib/admin/economics/data'
import { MONTH_RE, monthOf, monthsBetween } from '@/lib/admin/economics/calc'
import { METRICS, PROVIDERS, isMetric, isProvider } from '@/lib/costs/metrics'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Internal cost & margin portal. OWNERS of the admin console only — stricter
// than the other admin pages because it shows costs and margins. Prices are
// typed in here by a person; nothing is ever fetched from a vendor.

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } }
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

async function owner(req: NextRequest): Promise<{ who: AdminContext } | { denied: NextResponse }> {
  const who = await adminIdentity(req)
  if (!who) return { denied: bad('Unauthorized', 401) }
  if (who.role !== 'owner') return { denied: bad('Only admin console owners can see costs and margins.', 403) }
  return { who }
}

export async function GET(req: NextRequest) {
  const g = await owner(req); if ('denied' in g) return g.denied
  const q = new URL(req.url).searchParams
  const this_ = monthOf(new Date())
  const to = MONTH_RE.test(q.get('to') ?? '') ? q.get('to')! : this_
  const from = MONTH_RE.test(q.get('from') ?? '') ? q.get('from')! : to
  if (from > to) return bad('The start month is after the end month.')
  if (monthsBetween(from, to).length > 12) return bad('Pick 12 months or fewer.')
  try { return NextResponse.json(await economics(from, to), NO_STORE) } catch (e) {
    console.error('[admin/economics]', e instanceof Error ? e.message : e)
    return bad('Couldn\'t load costs. Please try again.', 500)
  }
}

const num = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN)
const amountOk = (n: number) => Number.isFinite(n) && n >= 0 && n < 1e10
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const currency = (v: unknown) => (v === 'INR' ? 'INR' : 'USD')

/** Start date typed as YYYY-MM-DD (UTC); blank = now. */
function startDate(v: unknown): Date | null {
  if (!v) return new Date()
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00.000Z`)
  return Number.isNaN(+d) || +d > Date.now() + 366 * 86400_000 ? null : d
}

export async function POST(req: NextRequest) {
  const g = await owner(req); if ('denied' in g) return g.denied
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const by = g.who.method === 'token' ? 'break-glass' : g.who.email
  const log = (action: string, target: string, detail: Record<string, unknown>) => auditAdmin(by, `economics_${action}`, target, detail)
  const ok = () => NextResponse.json({ ok: true }, NO_STORE)
  try {
    switch (b.action) {
      case 'set_rate': {
        const price = num(b.priceUsd), from = startDate(b.effectiveFrom)
        if (!isProvider(b.provider) || !isMetric(b.metric)) return bad('Unknown rate.')
        if (!amountOk(price)) return bad('Enter a price of 0 or more.')
        if (!from) return bad('Enter a valid start date.')
        const model = text(b.model, 80) ?? ''
        await prisma.costRate.create({ data: { provider: b.provider, model, metric: b.metric, priceUsd: price, per: METRICS[b.metric].per, effectiveFrom: from, note: text(b.note, 300), createdBy: by } })
        await log('rate_set', `${b.provider} ${model} ${b.metric}`.trim(), { priceUsd: price, per: METRICS[b.metric].per, from: from.toISOString() })
        return ok()
      }
      case 'set_fx': {
        const v = num(b.value), from = startDate(b.effectiveFrom)
        if (!(v > 0) || v > 10_000) return bad('Enter how many rupees one US dollar costs.')
        if (!from) return bad('Enter a valid start date.')
        await prisma.costRate.create({ data: { provider: 'fx', metric: 'usd_inr', priceUsd: v, per: 1, effectiveFrom: from, createdBy: by } })
        await log('fx_set', 'USD to INR', { value: v, from: from.toISOString() })
        return ok()
      }
      case 'review_rate': {
        const r = await prisma.costRate.updateMany({ where: { id: String(b.id ?? '') }, data: { reviewedAt: new Date() } })
        return r.count ? ok() : bad('Rate not found.', 404)
      }
      case 'delete_rate': {
        const r = await prisma.costRate.findUnique({ where: { id: String(b.id ?? '') } })
        if (!r) return bad('Rate not found.', 404)
        await prisma.costRate.delete({ where: { id: r.id } })
        await log('rate_deleted', `${r.provider} ${r.model} ${r.metric}`.trim(), { priceUsd: r.priceUsd, per: r.per, from: r.effectiveFrom.toISOString() })
        return ok()
      }
      case 'save_fixed': {
        const name = text(b.name, 80), amount = num(b.amount), startMonth = String(b.startMonth ?? ''), endMonth = text(b.endMonth, 7)
        if (!name) return bad('Give the cost a name.')
        if (!amountOk(amount)) return bad('Enter a monthly amount of 0 or more.')
        if (!MONTH_RE.test(startMonth) || (endMonth && (!MONTH_RE.test(endMonth) || endMonth < startMonth))) return bad('Check the start and end months.')
        const data = { name, amount, currency: currency(b.currency), startMonth, endMonth, note: text(b.note, 300) }
        if (b.id) {
          const r = await prisma.fixedCostItem.updateMany({ where: { id: String(b.id) }, data })
          if (!r.count) return bad('Cost not found.', 404)
        } else await prisma.fixedCostItem.create({ data: { ...data, createdBy: by } })
        await log('fixed_saved', name, { amount, currency: data.currency, startMonth, endMonth })
        return ok()
      }
      case 'delete_fixed': {
        const id = String(b.id ?? '')
        const f = await prisma.fixedCostItem.findUnique({ where: { id } })
        if (!f) return bad('Cost not found.', 404)
        await prisma.$transaction([prisma.vendorInvoice.deleteMany({ where: { kind: 'fixed', ref: id } }), prisma.fixedCostItem.delete({ where: { id } })])
        await log('fixed_deleted', f.name, { amount: f.amount, currency: f.currency })
        return ok()
      }
      case 'save_invoice': {
        const month = String(b.month ?? ''), kind = b.kind === 'fixed' ? 'fixed' : 'variable', ref = String(b.ref ?? '')
        const amount = num(b.amount), excluded = kind === 'variable' && b.excludedAmount ? num(b.excludedAmount) : 0
        if (!MONTH_RE.test(month) || month > monthOf(new Date())) return bad('Pick a month that has started.')
        const label = kind === 'variable' ? (isProvider(ref) ? PROVIDERS[ref].name : null) : (await prisma.fixedCostItem.findUnique({ where: { id: ref }, select: { name: true } }))?.name ?? null
        if (!label) return bad('Unknown vendor or cost.')
        if (!amountOk(amount)) return bad('Enter the amount charged.')
        if (!amountOk(excluded) || excluded > amount) return bad('The excluded part can\'t be more than the bill.')
        const data = { amount, excludedAmount: excluded, currency: currency(b.currency), note: text(b.note, 300), enteredBy: by }
        await prisma.vendorInvoice.upsert({ where: { month_kind_ref: { month, kind, ref } }, update: data, create: { month, kind, ref, ...data } })
        await log('invoice_saved', `${label} ${month}`, { amount, excluded, currency: data.currency })
        return ok()
      }
      case 'delete_invoice': {
        const v = await prisma.vendorInvoice.findUnique({ where: { id: String(b.id ?? '') } })
        if (!v) return bad('Invoice not found.', 404)
        await prisma.vendorInvoice.delete({ where: { id: v.id } })
        await log('invoice_deleted', `${v.ref} ${v.month}`, { amount: v.amount, currency: v.currency })
        return ok()
      }
      case 'adopt': {
        // Recomputed here from the ledger + invoice; the client's numbers are never trusted.
        const month = String(b.month ?? '')
        if (!MONTH_RE.test(month) || !isProvider(b.provider)) return bad('Pick a vendor and month.')
        const v = await reconcileVendor(month, b.provider)
        if (v.adoptBlocked) return bad(v.adoptBlocked, 409)
        const now = new Date()
        await prisma.costRate.createMany({ data: v.effective.map((e) => ({
          provider: v.provider, model: e.model ?? '', metric: e.metric, priceUsd: e.derived, per: e.per, effectiveFrom: now,
          source: 'reconciled', note: `From the ${month} invoice`, createdBy: by,
        })) })
        await log('rate_adopted', `${PROVIDERS[v.provider].name} ${month}`, { factor: v.factor, rates: v.effective.map((e) => ({ metric: e.metric, model: e.model, from: e.configured, to: e.derived })) })
        return NextResponse.json({ ok: true, adopted: v.effective.length }, NO_STORE)
      }
      default: return bad('Unknown action.')
    }
  } catch (e) {
    console.error('[admin/economics]', b.action, e instanceof Error ? e.message : e)
    return bad('Couldn\'t save that. Please try again.', 500)
  }
}
