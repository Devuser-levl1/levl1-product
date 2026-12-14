'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Shell } from '../ui'
import { Alert, LoadingBlock, Tabs } from '@/components/screen/ui'
import { addMonths, monthOf } from '@/lib/admin/economics/calc'
import type { Economics } from '@/lib/admin/economics/data'
import { EconomicsProvider, formatMoney, type Basis, type Cur } from './shared'
import { Overview } from './overview'
import { FixedCosts, Rates } from './rates'
import { Invoices } from './invoices'
import { Calculator } from './calculator'

// Internal cost & margin portal — admin console owners only (the API enforces
// it). Never link to it, embed it or export from it on a customer surface.

type Tab = 'overview' | 'calculator' | 'rates' | 'fixed' | 'invoices'

export default function EconomicsPage() {
  const now = monthOf(new Date())
  const [tab, setTab] = useState<Tab>('overview')
  const [from, setFrom] = useState(now)
  const [to, setTo] = useState(now)
  const [basis, setBasis] = useState<Basis>('est')
  const [cur, setCur] = useState<Cur | null>(null)
  const [d, setD] = useState<Economics | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setErr(null)
    const r = await fetch(`/api/admin/economics?from=${from}&to=${to}`, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setD(null); setErr(j.error ?? 'Couldn\'t load costs.'); return }
    setD(j)
  }, [from, to])
  useEffect(() => { void load().catch(() => setErr('Couldn\'t load costs.')) }, [load])

  const post = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/admin/economics', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ tone: 'danger', text: j.error ?? 'Couldn\'t save that.' }); return false }
      await load()
      setMsg({ tone: 'success', text: body.action === 'adopt' ? `Updated ${j.adopted} rate${j.adopted === 1 ? '' : 's'} from the invoice.` : 'Saved.' })
      return true
    } catch { setMsg({ tone: 'danger', text: 'Couldn\'t save that.' }); return false } finally { setBusy(false) }
  }, [load])

  const fx = d?.fx?.priceUsd ?? null
  const shown: Cur = fx ? cur ?? 'INR' : 'USD'
  const ctx = useMemo(() => d && { d, basis, cur: shown, fx, busy, post, money: (usd: number | null | undefined) => formatMoney(usd === null || usd === undefined ? usd : shown === 'INR' && fx ? usd * fx : usd, shown) }, [d, basis, shown, fx, busy, post])

  return (
    <Shell title="Costs & margins" subtitle="What each interview really costs, and what to charge for it. Visible to console owners only."
      actions={<div className="adm-filters" style={{ margin: 0 }}>
        <select aria-label="Quick period" value="" onChange={(e) => { const k = Number(e.target.value); setTo(k === -1 ? addMonths(now, -1) : now); setFrom(addMonths(now, k)) }}><option value="" disabled>Period…</option><option value={0}>This month</option><option value={-1}>Last month</option><option value={-2}>Last 3 months</option><option value={-11}>Last 12 months</option></select>
        <input type="month" aria-label="From month" max={to} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <input type="month" aria-label="To month" min={from} max={now} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        <select aria-label="Cost basis" value={basis} onChange={(e) => setBasis(e.target.value as Basis)}><option value="est">Estimated from rates</option><option value="act">Invoices where entered</option></select>
        <select aria-label="Currency" value={shown} disabled={!fx} title={fx ? undefined : 'Set an exchange rate under Rates to see rupees'} onChange={(e) => setCur(e.target.value as Cur)}><option value="INR">₹ INR</option><option value="USD">$ USD</option></select>
      </div>}>
      <div style={{ marginBottom: 18 }}>
        <Tabs<Tab> label="Costs and margins" idPrefix="eco" value={tab} onChange={(t) => { setTab(t); setMsg(null) }} items={[
          { key: 'overview', label: 'Overview' }, { key: 'calculator', label: 'Price calculator' }, { key: 'rates', label: 'Rates' }, { key: 'fixed', label: 'Fixed costs' }, { key: 'invoices', label: 'Invoices' },
        ]} />
      </div>
      {msg && <Alert tone={msg.tone} style={{ marginBottom: 12 }}>{msg.text}</Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
      {!d && !err && <LoadingBlock label="Adding up costs…" />}
      {ctx && (
        <EconomicsProvider value={ctx}>
          {tab === 'overview' && <Overview />}
          {tab === 'calculator' && <Calculator key={`${d!.from}${d!.to}${basis}${shown}`} />}
          {tab === 'rates' && <Rates />}
          {tab === 'fixed' && <FixedCosts />}
          {tab === 'invoices' && <Invoices key={`${d!.from}${d!.to}`} />}
        </EconomicsProvider>
      )}
    </Shell>
  )
}
