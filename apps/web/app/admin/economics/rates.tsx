'use client'

import { useState } from 'react'
import { Card, Empty, Pill, SectionTitle, Table, Td } from '../ui'
import { Alert, Button, Field, Input, Select } from '@/components/screen/ui'
import { isMetric, isProvider, METRICS, PROVIDERS } from '@/lib/costs/metrics'
import { ConfirmButton, dateLabel, formatMoney, formGrid, monthLabel, muted, providerName, strong, useEconomics } from './shared'
import type { Economics } from '@/lib/admin/economics/data'

type Row = Economics['rates'][number]
const keyOf = (r: Row) => `${r.provider}|${r.model}|${r.metric}`

function Reviewed({ r, staleDays }: { r: NonNullable<Row['current']>; staleDays: number }) {
  return <><span>{r.reviewedDaysAgo === 0 ? 'Today' : r.reviewedDaysAgo === 1 ? 'Yesterday' : `${r.reviewedDaysAgo} days ago`}</span>{r.stale && <div style={{ marginTop: 4 }}><Pill tone="warning" title={`Not checked in ${staleDays} days or more`}>May be out of date</Pill></div>}</>
}

export function Rates() {
  const { d, post, busy } = useEconomics()
  const [editing, setEditing] = useState<string | null>(null)
  const [price, setPrice] = useState(''); const [from, setFrom] = useState(''); const [note, setNote] = useState('')
  const [fx, setFx] = useState(''); const [fxFrom, setFxFrom] = useState('')
  const open = (r: Row) => { setEditing(keyOf(r)); setPrice(r.current ? String(r.current.priceUsd) : ''); setFrom(''); setNote('') }
  const stale = d.rates.filter((r) => r.current?.stale).length + (d.fx?.stale ? 1 : 0)
  const row = d.rates.find((r) => keyOf(r) === editing)

  return (
    <>
      {stale > 0 && <Alert tone="warning" style={{ marginBottom: 12 }}>{stale} rate{stale === 1 ? '' : 's'} {stale === 1 ? 'hasn\'t' : 'haven\'t'} been checked in {d.staleDays} days or more. Open the vendor&apos;s pricing page, then mark {stale === 1 ? 'it' : 'each'} as checked or update it.</Alert>}
      <p style={{ ...muted, fontSize: 13, margin: '0 0 12px' }}>Enter what each vendor charges you, in US dollars. Prices are never fetched automatically. A new rate applies from its start date, so earlier interviews keep the old one.</p>

      {row && isMetric(row.metric) && (
        <Card pad>
          <form onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'set_rate', provider: row.provider, model: row.model, metric: row.metric, priceUsd: price, effectiveFrom: from || undefined, note })) setEditing(null) }}>
            <p style={{ margin: '0 0 12px', fontSize: 13 }}><strong style={strong}>{row.model || providerName(row.provider)}</strong> · {METRICS[row.metric].label}</p>
            <div style={formGrid}>
              <Field label={`US$ per ${METRICS[row.metric].unit}`}><Input autoFocus inputMode="decimal" required value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
              <Field label="Applies from" hint={row.current ? 'Blank = now' : 'Blank = all usage so far'}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Plan, contract, source" /></Field>
              <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy} disabled={price === ''}>Save rate</Button><Button type="button" variant="tertiary" onClick={() => setEditing(null)}>Cancel</Button></div>
            </div>
          </form>
        </Card>
      )}

      {(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).map((prov) => {
        const rows = d.rates.filter((r) => r.provider === prov)
        if (!rows.length) return null
        return (
          <div key={prov}>
            <SectionTitle actions={<a href={PROVIDERS[prov].url} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: 'var(--lv-brand-text)' }}>Check pricing page ↗</a>}>{PROVIDERS[prov].name}</SectionTitle>
            <Card><Table head={['What', 'Your rate', 'Applies from', 'Last checked', '']}>
              {rows.map((r) => (
                <tr key={keyOf(r)}>
                  <Td><span style={strong}>{isMetric(r.metric) ? METRICS[r.metric].label : r.metric}</span>{r.model && <div style={{ ...muted, fontSize: 12 }}>{r.model}</div>}</Td>
                  <Td>{r.current ? <><strong style={strong}>{formatMoney(r.current.priceUsd, 'USD')}</strong> <span style={muted}>per {isProvider(r.provider) && isMetric(r.metric) ? METRICS[r.metric].unit : r.current.per}</span>{r.current.source === 'reconciled' && <div style={{ marginTop: 4 }}><Pill tone="success" title={r.current.note ?? undefined}>From invoice</Pill></div>}</>
                    : <Pill tone={r.inUse ? 'danger' : 'neutral'}>{r.inUse ? 'Not set, in use' : 'Not set'}</Pill>}</Td>
                  <Td>{r.current ? dateLabel(r.current.effectiveFrom) : '—'}{r.history.length > 0 && <details style={{ fontSize: 12, ...muted }}><summary style={{ cursor: 'pointer' }}>{r.history.length === 1 ? 'History' : `${r.history.length} versions`}</summary>{r.history.map((h) => <div key={h.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{dateLabel(h.effectiveFrom)}: {formatMoney(h.priceUsd, 'USD')} <ConfirmButton label="Delete" confirm="Delete?" disabled={busy} onConfirm={() => void post({ action: 'delete_rate', id: h.id })} /></div>)}</details>}</Td>
                  <Td>{r.current ? <Reviewed r={r.current} staleDays={d.staleDays} /> : '—'}</Td>
                  <Td><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {r.current && <Button size="sm" variant="tertiary" disabled={busy} onClick={() => void post({ action: 'review_rate', id: r.current!.id })}>Still correct</Button>}
                    <Button size="sm" variant="secondary" onClick={() => open(r)}>{r.current ? 'Change' : 'Set rate'}</Button>
                  </div></Td>
                </tr>
              ))}
            </Table></Card>
          </div>
        )
      })}

      <SectionTitle>Exchange rate</SectionTitle>
      <Card pad>
        <form onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'set_fx', value: fx, effectiveFrom: fxFrom || undefined })) { setFx(''); setFxFrom('') } }}>
          <div style={{ fontSize: 13, marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>{d.fx ? <><span>US$1 = <strong style={strong}>₹{d.fx.priceUsd}</strong> since {dateLabel(d.fx.effectiveFrom)}</span><Reviewed r={d.fx} staleDays={d.staleDays} /><Button type="button" size="sm" variant="tertiary" disabled={busy} onClick={() => void post({ action: 'review_rate', id: d.fx!.id })}>Still correct</Button></> : <span>Not set. Needed to show rupees and to add up rupee costs.</span>}</div>
          <div style={formGrid}>
            <Field label="₹ per US$1"><Input inputMode="decimal" required value={fx} onChange={(e) => setFx(e.target.value)} /></Field>
            <Field label="Applies from" hint="Blank = now"><Input type="date" value={fxFrom} onChange={(e) => setFxFrom(e.target.value)} /></Field>
            <div><Button type="submit" variant="secondary" loading={busy} disabled={fx === ''}>Save</Button></div>
          </div>
        </form>
      </Card>
    </>
  )
}

const BLANK = { id: '', name: '', amount: '', currency: 'USD', startMonth: '', endMonth: '', note: '' }
export function FixedCosts() {
  const { d, post, busy, money, basis } = useEconomics()
  const [f, setF] = useState(BLANK)
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  return (
    <>
      <p style={{ ...muted, fontSize: 13, margin: '0 0 12px' }}>Monthly bills that don&apos;t depend on how many interviews run: hosting, database, email, domains. They are divided across the interviews completed in the month.</p>
      <Card pad>
        <form onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'save_fixed', ...f, startMonth: f.startMonth || d.to })) setF(BLANK) }} style={formGrid}>
          <Field label="Name"><Input required value={f.name} onChange={set('name')} placeholder="Render web service" /></Field>
          <Field label="Per month"><Input required inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
          <Field label="Currency"><Select value={f.currency} onChange={set('currency')}><option value="USD">US$</option><option value="INR">₹</option></Select></Field>
          <Field label="From month"><Input type="month" value={f.startMonth || d.to} onChange={set('startMonth')} /></Field>
          <Field label="Until (optional)"><Input type="month" value={f.endMonth} onChange={set('endMonth')} /></Field>
          <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy}>{f.id ? 'Save changes' : 'Add cost'}</Button>{f.id && <Button type="button" variant="tertiary" onClick={() => setF(BLANK)}>Cancel</Button>}</div>
        </form>
      </Card>
      <SectionTitle>Fixed costs</SectionTitle>
      <Card><Table head={['Cost', 'Per month', 'Runs', '']}>
        {d.fixedItems.map((x) => (
          <tr key={x.id}>
            <Td><span style={strong}>{x.name}</span></Td><Td>{formatMoney(x.amount, x.currency === 'INR' ? 'INR' : 'USD')}</Td><Td>{monthLabel(x.startMonth)} – {x.endMonth ? monthLabel(x.endMonth) : 'ongoing'}</Td>
            <Td><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}><Button size="sm" variant="secondary" onClick={() => setF({ id: x.id, name: x.name, amount: String(x.amount), currency: x.currency, startMonth: x.startMonth, endMonth: x.endMonth ?? '', note: x.note ?? '' })}>Edit</Button><ConfirmButton label="Delete" confirm="Delete, with its bills?" disabled={busy} onConfirm={() => void post({ action: 'delete_fixed', id: x.id })} /></div></Td>
          </tr>
        ))}
        {!d.fixedItems.length && <tr><Td colSpan={4}><Empty>No fixed costs yet. Until you add them, loaded cost covers variable cost only.</Empty></Td></tr>}
      </Table></Card>
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>If a price changes, end the old line and add a new one so past months stay right. Editing a line changes every month it covers.</p>
      <SectionTitle>Share per interview</SectionTitle>
      <Card><Table head={['Month', { num: 'Fixed cost' }, { num: 'Interviews completed' }, { num: 'Per interview' }]}>
        {d.months.map((m) => <tr key={m.month}><Td>{monthLabel(m.month)}</Td><Td numeric>{money(m.fixedTotal[basis])}</Td><Td numeric>{m.completed}</Td><Td numeric><strong style={strong}>{m.completed ? money(m.fixedTotal[basis] / m.completed) : '—'}</strong></Td></tr>)}
      </Table></Card>
    </>
  )
}
