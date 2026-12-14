'use client'

import { useState } from 'react'
import { Card, Metric, SectionTitle, Table, Td } from '../ui'
import { Alert, Button, Field, Input } from '@/components/screen/ui'
import { breakEven, loadedCost, marginAt, priceFor, type PriceInputs } from '@/lib/admin/economics/calc'
import { formatMoney, formGrid, muted, pct, strong, useEconomics } from './shared'

const n = (s: string) => { const v = Number(s); return Number.isFinite(v) && v >= 0 ? v : 0 }
const round = (v: number) => String(Number(v.toPrecision(4)))

/** Works in the display currency. Starts from measured cost; every input can be overridden. */
export function Calculator() {
  const { d, basis, cur, fx } = useEconomics()
  const conv = (usd: number) => (cur === 'INR' && fx ? usd * fx : usd)
  const show = (v: number | null | undefined) => formatMoney(v, cur)
  const p = d.perInterview
  const last = d.months[d.months.length - 1]
  const measured = { avg: p.direct[basis], p90: p.stats[basis]?.p90 ?? 0 }
  const [f, setF] = useState(() => ({
    variable: p.metered ? round(conv(measured.avg)) : '', shared: p.metered ? round(conv(p.shared[basis])) : '',
    fixed: round(conv(last.fixedTotal[basis])), volume: String(p.completed ? Math.max(1, Math.round(p.completed / d.months.length)) : 100),
    margin: '60', buffer: '10', discount: '0', fee: '0',
  }))
  const [own, setOwn] = useState<string[]>([''])
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const i: PriceInputs = { variable: n(f.variable), shared: n(f.shared), fixedMonthly: n(f.fixed), volume: n(f.volume), buffer: n(f.buffer) / 100, discount: Math.min(0.99, n(f.discount) / 100), fee: Math.min(0.99, n(f.fee) / 100) }
  const margin = n(f.margin) / 100
  const c = loadedCost(i), blank = !c || c.total === 0   // no costs yet: a price of 0 would mislead
  const even = blank ? null : breakEven(i), target = blank ? null : priceFor(i, margin)
  const vols = Array.from(new Set([0.25, 0.5, 1, 2, 5, 10].map((x) => Math.max(1, Math.round(i.volume * x)))))
  const margins = Array.from(new Set([margin, 0.3, 0.5, 0.6, 0.7, 0.8])).filter((m) => m < 1).sort((a, b) => a - b)
  const plans = d.plans.map((x) => ({ name: `${x.name} plan`, note: `₹${x.priceInr.toLocaleString('en-IN')} ÷ ${x.interviews}, if fully used`, price: cur === 'INR' ? x.priceInr / x.interviews : fx ? x.priceInr / x.interviews / fx : null }))

  return (
    <>
      {!p.metered && <Alert tone="info" style={{ marginBottom: 12 }}>No interview costs have been captured in this period yet. You can type your own figures to try the calculator.</Alert>}
      <SectionTitle>Assumptions</SectionTitle>
      <Card pad>
        <div style={{ ...formGrid, alignItems: 'start' }}>
          <Field label="Target net margin %"><Input inputMode="decimal" value={f.margin} onChange={set('margin')} /></Field>
          <Field label="Interviews per month"><Input inputMode="numeric" value={f.volume} onChange={set('volume')} /></Field>
          <Field label={`Interview cost (${cur})`} hint={p.metered ? 'Measured average' : undefined}><Input inputMode="decimal" value={f.variable} onChange={set('variable')} /></Field>
          <Field label={`Shared running cost (${cur})`} hint="Per interview"><Input inputMode="decimal" value={f.shared} onChange={set('shared')} /></Field>
          <Field label={`Fixed costs a month (${cur})`}><Input inputMode="decimal" value={f.fixed} onChange={set('fixed')} /></Field>
          <Field label="Safety buffer on cost %"><Input inputMode="decimal" value={f.buffer} onChange={set('buffer')} /></Field>
          <Field label="Average discount %"><Input inputMode="decimal" value={f.discount} onChange={set('discount')} /></Field>
          <Field label="Payment fee %" hint="Charged by the gateway"><Input inputMode="decimal" value={f.fee} onChange={set('fee')} /></Field>
        </div>
        <label style={{ display: 'block', marginTop: 16, fontSize: 13 }}>Target margin: <strong style={strong}>{pct(margin)}</strong><input type="range" min={0} max={90} value={Math.min(90, n(f.margin))} onChange={set('margin')} style={{ width: '100%', accentColor: 'var(--lv-brand)' }} /></label>
        {p.metered > 0 && <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" variant="tertiary" onClick={() => setF({ ...f, variable: round(conv(measured.avg)) })}>Use average cost</Button>
          <Button size="sm" variant="tertiary" onClick={() => setF({ ...f, variable: round(conv(measured.p90)) })}>Use a costly interview (9 in 10 cost less)</Button>
        </div>}
      </Card>

      <SectionTitle>Price per interview, before GST</SectionTitle>
      <div className="adm-grid">
        <Metric label={`Price for ${pct(margin)} margin`} value={show(target)} hint={target !== null ? 'List price' : !c ? 'Enter a monthly volume' : blank ? 'Enter your costs above' : 'Not possible: margin plus fees reach 100%'} />
        <Metric label="Break-even price" value={show(even)} hint="Covers every cost, no profit" />
        <Metric label="Fully loaded cost" value={blank ? '—' : show(c?.total)} hint={c ? `${show(c.variable + c.shared)} variable + ${show(c.fixed)} fixed + ${show(c.buffer)} buffer` : undefined} />
        <Metric label="Profit a month at that price" value={target !== null ? show((marginAt(i, target)?.profit ?? 0) * i.volume) : '—'} hint={`${i.volume.toLocaleString('en-IN')} interviews`} />
      </div>

      <SectionTitle>How the price moves</SectionTitle>
      <Card><Table head={['Interviews a month', ...margins.map((m) => ({ num: `${pct(m)} margin` }))]}>
        {vols.map((v) => <tr key={v}><Td><span style={v === i.volume ? strong : undefined}>{v.toLocaleString('en-IN')}</span></Td>{margins.map((m) => { const on = v === i.volume && m === margin; return <Td key={m} numeric><span style={on ? { ...strong, background: 'var(--lv-brand-soft)', padding: '2px 6px', borderRadius: 4 } : undefined}>{blank ? '—' : show(priceFor({ ...i, volume: v }, m))}</span></Td> })}</tr>)}
      </Table></Card>

      <SectionTitle actions={<Button size="sm" variant="secondary" onClick={() => setOwn([...own, ''])}>Add a price</Button>}>Margin at a given price</SectionTitle>
      <Card><Table head={['Price', { num: 'Per interview' }, { num: 'Profit per interview' }, { num: 'Net margin' }]}>
        {plans.map((x) => { const r = x.price && !blank ? marginAt(i, x.price) : null; return <tr key={x.name}><Td><span style={strong}>{x.name}</span><div style={{ ...muted, fontSize: 12 }}>{x.note}</div></Td><Td numeric>{x.price ? show(x.price) : 'Set an exchange rate'}</Td><Td numeric>{r ? show(r.profit) : '—'}</Td><Td numeric><strong style={{ ...strong, color: r && r.margin < 0 ? 'var(--lv-danger)' : strong.color }}>{r ? pct(r.margin, 1) : '—'}</strong></Td></tr> })}
        {own.map((x, k) => { const r = n(x) > 0 && !blank ? marginAt(i, n(x)) : null; return <tr key={k}><Td>Your price</Td><Td numeric><input className="lv-input" aria-label={`Price ${k + 1}`} inputMode="decimal" style={{ width: 120, textAlign: 'right' }} placeholder={cur === 'INR' ? '₹' : 'US$'} value={x} onChange={(e) => setOwn(own.map((o, j) => (j === k ? e.target.value : o)))} /></Td><Td numeric>{r ? show(r.profit) : '—'}</Td><Td numeric><strong style={{ ...strong, color: r && r.margin < 0 ? 'var(--lv-danger)' : strong.color }}>{r ? pct(r.margin, 1) : '—'}</strong></Td></tr> })}
      </Table></Card>
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>Price = loaded cost ÷ ((1 − discount) × (1 − payment fee − margin)). Covers interview, shared and fixed costs only; salaries, sales and tax aren&apos;t included unless you add them to fixed costs.</p>
    </>
  )
}
