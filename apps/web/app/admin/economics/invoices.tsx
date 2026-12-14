'use client'

import { useState } from 'react'
import { Card, Empty, Pill, SectionTitle, Table, Td } from '../ui'
import { Alert, Button, Field, Input, Select } from '@/components/screen/ui'
import { isMetric, METRICS, PROVIDERS } from '@/lib/costs/metrics'
import { ConfirmButton, formatMoney, formGrid, metricLabel, monthLabel, muted, pct, strong, useEconomics } from './shared'

const LARGE = 0.15   // gap that deserves a look
const gap = (f: number) => `${f >= 1 ? '+' : '−'}${pct(Math.abs(f - 1), 1)}`

export function Invoices() {
  const { d, post, busy, money } = useEconomics()
  const [month, setMonth] = useState(d.months[d.months.length - 1].month)
  const [edit, setEdit] = useState<{ kind: 'variable' | 'fixed'; ref: string; name: string } | null>(null)
  const [v, setV] = useState({ amount: '', excludedAmount: '', currency: 'USD', note: '' })
  const m = d.months.find((x) => x.month === month) ?? d.months[d.months.length - 1]
  const open = (kind: 'variable' | 'fixed', ref: string, name: string, cur?: { amount: number; excluded?: number; currency: string; note: string | null } | null) => {
    setEdit({ kind, ref, name }); setV({ amount: cur ? String(cur.amount) : '', excludedAmount: cur?.excluded ? String(cur.excluded) : '', currency: cur?.currency ?? 'USD', note: cur?.note ?? '' })
  }
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value })
  const shown = m.vendors.filter((x) => x.quantities.length || x.invoice || x.provider === 'elevenlabs' || x.provider === 'anthropic')

  return (
    <>
      <p style={{ ...muted, fontSize: 13, margin: '0 0 12px' }}>Once a month, enter what each vendor actually charged. The portal compares it with what your rates predicted and works out your true rate. Estimates are kept next to the real figures, never replaced.</p>
      <div className="adm-filters">
        <select aria-label="Month" value={m.month} onChange={(e) => { setMonth(e.target.value); setEdit(null) }}>{[...d.months].reverse().map((x) => <option key={x.month} value={x.month}>{monthLabel(x.month)}</option>)}</select>
        <Pill tone={m.state === 'reconciled' ? 'success' : m.state === 'partly' ? 'info' : 'neutral'}>{m.state === 'reconciled' ? 'Fully from invoices' : m.state === 'partly' ? 'Some invoices entered' : 'Still estimated'}</Pill>
        <span style={{ ...muted, fontSize: 12 }}>Months follow UTC, like vendor billing.</span>
      </div>
      {m.partial && <Alert tone="info" style={{ marginBottom: 12 }}>{m.partial} You can still enter bills; they won&apos;t change the estimates or your rates.</Alert>}

      {edit && (
        <Card pad>
          <form onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'save_invoice', month: m.month, kind: edit.kind, ref: edit.ref, ...v })) setEdit(null) }}>
            <p style={{ margin: '0 0 12px', fontSize: 13 }}><strong style={strong}>{edit.name}</strong> · {monthLabel(m.month)}</p>
            <div style={formGrid}>
              <Field label="Amount charged, before tax"><Input autoFocus required inputMode="decimal" value={v.amount} onChange={set('amount')} /></Field>
              <Field label="Currency"><Select value={v.currency} onChange={set('currency')}><option value="USD">US$</option><option value="INR">₹</option></Select></Field>
              {edit.kind === 'variable' && <Field label="Of which not Screen or Solve" hint={edit.ref === 'anthropic' ? 'e.g. Hire\'s AI use' : 'Optional'}><Input inputMode="decimal" value={v.excludedAmount} onChange={set('excludedAmount')} placeholder="0" /></Field>}
              <Field label="Note (optional)"><Input value={v.note} onChange={set('note')} placeholder="Invoice number" /></Field>
              <div style={{ display: 'flex', gap: 8 }}><Button type="submit" loading={busy} disabled={v.amount === ''}>Save bill</Button><Button type="button" variant="tertiary" onClick={() => setEdit(null)}>Cancel</Button></div>
            </div>
          </form>
        </Card>
      )}

      <SectionTitle>Usage-based vendors</SectionTitle>
      <Card><Table head={['Vendor', { num: 'Your rates predicted' }, { num: 'Actually charged' }, 'Difference', '']}>
        {shown.map((x) => (
          <tr key={x.provider}>
            <Td><span style={strong}>{PROVIDERS[x.provider].name}</span>{x.missingRates.length > 0 && <div style={{ marginTop: 4 }}><Pill tone="danger" title={x.missingRates.join(', ')}>{x.missingRates.length} rate{x.missingRates.length === 1 ? '' : 's'} not set</Pill></div>}</Td>
            <Td numeric>{money(x.estimated)}</Td>
            <Td numeric>{x.invoice ? <>{money(x.invoice.usd)}{x.invoice.excluded > 0 && <div style={{ ...muted, fontSize: 12 }}>after {formatMoney(x.invoice.excluded, x.invoice.currency === 'INR' ? 'INR' : 'USD')} excluded</div>}</> : <span style={muted}>Not entered</span>}</Td>
            <Td>{x.factor !== null && !m.partial ? <><Pill tone={Math.abs(x.factor - 1) > LARGE ? 'warning' : 'success'}>{gap(x.factor)}</Pill>{Math.abs(x.factor - 1) > LARGE && <div style={{ ...muted, fontSize: 12, marginTop: 4, maxWidth: 220 }}>Your rates are off, or the bill covers something else.</div>}</> : '—'}</Td>
            <Td><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}><Button size="sm" variant="secondary" onClick={() => open('variable', x.provider, PROVIDERS[x.provider].name, x.invoice)}>{x.invoice ? 'Edit' : 'Enter bill'}</Button>{x.invoice && <ConfirmButton label="Remove" confirm="Remove bill?" disabled={busy} onConfirm={() => void post({ action: 'delete_invoice', id: x.invoice!.id })} />}</div></Td>
          </tr>
        ))}
      </Table></Card>

      {shown.filter((x) => x.invoice && x.quantities.length).map((x) => (
        <div key={x.provider}>
          <SectionTitle actions={<ConfirmButton disabled={busy || !!x.adoptBlocked} label="Use these rates from now on" confirm={`Replace ${x.effective.length} rate${x.effective.length === 1 ? '' : 's'}?`} onConfirm={() => void post({ action: 'adopt', month: m.month, provider: x.provider })} />}>True rates from the {PROVIDERS[x.provider].name} bill</SectionTitle>
          {x.adoptBlocked ? <Alert tone="info">{x.adoptBlocked}</Alert> : <>
            <Card><Table head={['What', { num: 'Your rate' }, { num: 'True rate' }, 'Per']}>
              {x.effective.map((e) => <tr key={`${e.metric}${e.model}`}><Td><span style={strong}>{metricLabel(e.metric)}</span>{e.model && <div style={{ ...muted, fontSize: 12 }}>{e.model}</div>}</Td><Td numeric>{e.configured === null ? 'Not set' : formatMoney(e.configured, 'USD')}</Td><Td numeric><strong style={strong}>{formatMoney(e.derived, 'USD')}</strong></Td><Td>{isMetric(e.metric) ? METRICS[e.metric].unit : e.per}</Td></tr>)}
            </Table></Card>
            <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>{x.effective.length === 1 ? 'Amount charged ÷ quantity used.' : 'One bill covers all of these, so each rate moves by the same percentage.'} Using them affects future interviews only.</p>
          </>}
        </div>
      ))}

      <SectionTitle>Fixed costs</SectionTitle>
      <Card><Table head={['Cost', { num: 'Estimate' }, { num: 'Actually charged' }, 'Difference', '']}>
        {m.fixed.map((x) => (
          <tr key={x.id}>
            <Td><span style={strong}>{x.name}</span></Td><Td numeric>{money(x.estimated)}</Td><Td numeric>{x.invoice ? money(x.actual) : <span style={muted}>Using the estimate</span>}</Td>
            <Td>{x.actual !== null && x.estimated ? gap(x.actual / x.estimated) : '—'}</Td>
            <Td><div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}><Button size="sm" variant="secondary" onClick={() => open('fixed', x.id, x.name, x.invoice)}>{x.invoice ? 'Edit' : 'Enter bill'}</Button>{x.invoice && <ConfirmButton label="Remove" confirm="Remove bill?" disabled={busy} onConfirm={() => void post({ action: 'delete_invoice', id: x.invoice!.id })} />}</div></Td>
          </tr>
        ))}
        {!m.fixed.length && <tr><Td colSpan={5}><Empty>No fixed costs run in this month. Add them under Fixed costs.</Empty></Td></tr>}
      </Table></Card>
    </>
  )
}
