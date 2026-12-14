'use client'

import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, Empty, Metric, Pill, SectionTitle, Table, Td } from '../ui'
import { Alert, Tabs } from '@/components/screen/ui'
import { DRIVER_LABEL, PURPOSE_LABEL } from '@/lib/costs/metrics'
import { formatMoney, metricLabel, monthLabel, muted, pct, providerName, qty, rawUnit, ShareBars, strong, useEconomics } from './shared'

const STATE = { reconciled: { tone: 'success', label: 'From invoices' }, partly: { tone: 'info', label: 'Partly from invoices' }, estimated: { tone: 'neutral', label: 'Estimated' } } as const

export function Overview() {
  const { d, basis, money, cur, fx } = useEconomics()
  const [split, setSplit] = useState<'driver' | 'model' | 'purpose'>('driver')
  const p = d.perInterview
  const variable = p.direct[basis] + p.shared[basis]
  const loaded = p.metered && p.fixed ? variable + p.fixed[basis] : null
  const b = d.buckets
  const totalVariable = b.direct[basis] + b.incomplete[basis] + b.setup[basis] + b.internal[basis] + b.solve[basis] + b.interview[basis]
  const s = p.stats[basis]
  const conv = (v: number) => (cur === 'INR' && fx ? v * fx : v)
  const hist = p.histogram[basis].map((h) => ({ label: `${formatMoney(conv(h.from), cur)} – ${formatMoney(conv(h.to), cur)}`, count: h.count }))
  const voiceShare = p.direct[basis] ? p.drivers.voice[basis] / p.direct[basis] : 0
  const usage = new Map<string, number>()
  d.months.forEach((m) => m.vendors.forEach((v) => v.quantities.forEach((q) => { const k = `${v.provider}|${q.model ?? ''}|${q.metric}`; usage.set(k, (usage.get(k) ?? 0) + q.quantity) })))

  return (
    <>
      {d.gaps.filter((g) => g.level === 'warning').map((g) => <Alert key={g.text} tone="warning" style={{ marginBottom: 10 }}>{g.text}</Alert>)}

      <SectionTitle>Cost of one completed interview</SectionTitle>
      <div className="adm-grid">
        <Metric label="Fully loaded cost" value={money(loaded)} hint={loaded === null ? 'Needs completed interviews with captured usage' : 'Everything below, added up'} />
        <Metric label="The interview itself" value={p.metered ? money(p.direct[basis]) : '—'} hint={`Voice, transcription, AI · average of ${p.metered}`} />
        <Metric label="Shared running cost" value={p.metered ? money(p.shared[basis]) : '—'} hint="Setup, unfinished and internal runs, spread out" />
        <Metric label="Fixed cost share" value={p.fixed ? money(p.fixed[basis]) : '—'} hint={p.completed ? `${money(d.fixedTotal[basis])} ÷ ${p.completed} interviews. Falls as volume grows` : 'No completed interviews to divide by'} />
      </div>

      {p.metered > 0 && (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', marginTop: 12 }}>
          <Card>
            <div style={{ padding: '14px 16px 0', fontSize: 13 }}><strong style={strong}>What makes up the interview itself</strong><div style={muted}>{voiceShare >= 0.5 ? `The interviewer's voice is ${pct(voiceShare)} of it.` : 'Average per completed interview.'}</div></div>
            <ShareBars total={p.direct[basis]} rows={(['voice', 'stt', 'llm', 'other'] as const).map((k) => ({ key: k, label: DRIVER_LABEL[k], value: p.drivers[k][basis] }))} />
          </Card>
          <Card>
            <div style={{ padding: '14px 16px 0', fontSize: 13 }}><strong style={strong}>How much it varies</strong><div style={muted}>{s && `Half cost under ${money(s.p50)}, nine in ten under ${money(s.p90)}. Range ${money(s.min)} to ${money(s.max)}.`}</div></div>
            <div style={{ height: 180, padding: '8px 12px' }} role="img" aria-label="Interviews by cost">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hist} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap={2}>
                  <CartesianGrid vertical={false} stroke="var(--adm-grid)" />
                  <XAxis dataKey="label" tickFormatter={(v: string) => v.split(' – ')[0]} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--adm-grid)' }} minTickGap={16} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={false} width={40} />
                  <Tooltip cursor={{ fill: 'var(--lv-surface-sunken)' }} itemStyle={{ color: 'var(--lv-text)' }} contentStyle={{ background: 'var(--lv-surface)', border: '1px solid var(--lv-border)', borderRadius: 6, fontSize: 12, color: 'var(--lv-text)' }} formatter={(v) => [String(v), 'Interviews']} />
                  <Bar dataKey="count" fill="var(--adm-series)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}

      <SectionTitle>Total spend</SectionTitle>
      <Card>
        <Table head={['Month', { num: 'Interviews' }, { num: 'Variable' }, { num: 'Fixed' }, { num: 'Total' }, 'Based on']}>
          {d.months.map((m) => (
            <tr key={m.month}>
              <Td><span style={strong}>{monthLabel(m.month)}</span></Td><Td numeric>{m.completed}</Td><Td numeric>{money(m.variable[basis])}</Td><Td numeric>{money(m.fixedTotal[basis])}</Td>
              <Td numeric><strong style={strong}>{money(m.variable[basis] + m.fixedTotal[basis])}</strong></Td>
              <Td><Pill tone={basis === 'est' ? 'neutral' : STATE[m.state].tone}>{basis === 'est' ? 'Estimated' : STATE[m.state].label}</Pill></Td>
            </tr>
          ))}
          <tr>
            <Td><strong style={strong}>Total</strong></Td><Td numeric>{p.completed}</Td><Td numeric>{money(totalVariable + b.other[basis])}</Td><Td numeric>{money(d.fixedTotal[basis])}</Td>
            <Td numeric><strong style={strong}>{money(totalVariable + b.other[basis] + d.fixedTotal[basis])}</strong></Td><Td>{' '}</Td>
          </tr>
        </Table>
      </Card>

      <SectionTitle>Where variable cost goes</SectionTitle>
      <div style={{ marginBottom: 10 }}><Tabs label="Break down by" idPrefix="eco-split" value={split} onChange={setSplit} items={[{ key: 'driver', label: 'Type' }, { key: 'model', label: 'Model' }, { key: 'purpose', label: 'Task' }]} /></div>
      <Card>
        {totalVariable === 0 ? <Empty>No priced usage in this period.</Empty>
          : split === 'driver' ? <ShareBars total={totalVariable} rows={d.drivers.map((x) => ({ key: x.driver, label: DRIVER_LABEL[x.driver], value: x[basis] }))} />
          : split === 'model' ? <ShareBars total={totalVariable} rows={d.models.map((x) => ({ key: x.provider + x.model, label: x.model || providerName(x.provider), value: x[basis] }))} />
          : <ShareBars total={totalVariable} rows={d.purposes.map((x) => ({ key: x.purpose, label: PURPOSE_LABEL[x.purpose] ?? x.purpose, value: x[basis] }))} />}
      </Card>
      <div className="adm-grid" style={{ marginTop: 12 }}>
        <Metric label="Completed interviews" value={money(b.direct[basis])} />
        <Metric label="Unfinished interviews" value={money(b.incomplete[basis])} hint="Started, not completed (yet)" />
        <Metric label="Setting up roles" value={money(b.setup[basis])} hint={d.resumes.parsed ? `Questions, rubrics, résumés. ${d.resumes.ocr} of ${d.resumes.parsed} résumés needed OCR` : 'Questions, rubrics, résumés'} />
        <Metric label="Demos and testing" value={money(b.internal[basis])} hint="Public demo, sandbox, harness" />
        <Metric label="Solve take-homes" value={money(b.solve[basis])} hint="Not part of interview cost" />
        <Metric label="Human-led interviews" value={money(b.interview[basis])} hint="Stage 3. Not part of AI interview cost" />
        {b.other[basis] > 0 && <Metric label="Outside Screen and Solve" value={money(b.other[basis])} hint="WhatsApp sent by Hire" />}
      </div>

      <SectionTitle>Cost to serve</SectionTitle>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))' }}>
        <Card><Table head={['Account', { num: 'Interviews' }, { num: 'Variable cost' }, { num: 'Per interview' }]}>
          {d.agencies.map((a) => <tr key={a.id}><Td><span style={strong}>{a.name}</span></Td><Td numeric>{a.interviews}</Td><Td numeric>{money(a.total[basis])}</Td><Td numeric>{a.interviews ? money(a.total[basis] / a.interviews) : '—'}</Td></tr>)}
          {!d.agencies.length && <tr><Td colSpan={4}><Empty>No customer usage captured yet.</Empty></Td></tr>}
        </Table></Card>
        <Card><Table head={['Client', { num: 'Interviews' }, { num: 'Variable cost' }, { num: 'Per interview' }]}>
          {d.clients.map((c) => <tr key={`${c.agency}${c.id}`}><Td><span style={strong}>{c.name}</span><div style={{ ...muted, fontSize: 12 }}>{c.agency}</div></Td><Td numeric>{c.interviews}</Td><Td numeric>{money(c.total[basis])}</Td><Td numeric>{c.interviews ? money(c.total[basis] / c.interviews) : '—'}</Td></tr>)}
          {!d.clients.length && <tr><Td colSpan={4}><Empty>No customer usage captured yet.</Empty></Td></tr>}
        </Table></Card>
      </div>
      <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>Includes setup, unfinished interviews and Solve for that customer. Fixed costs aren&apos;t split by customer.</p>

      {p.top.length > 0 && <>
        <SectionTitle>Most expensive interviews</SectionTitle>
        <Card><Table head={['Interview', { num: 'Voice' }, { num: 'Transcription' }, { num: 'AI model' }, { num: 'Other' }, { num: 'Total' }]}>
          {p.top.map((i) => <tr key={i.id}><Td><span style={strong} title={i.id}>…{i.id.slice(-6)}</span><div style={{ ...muted, fontSize: 12 }}>{[i.agency, i.client].filter(Boolean).join(' · ')}</div></Td>{(['voice', 'stt', 'llm', 'other'] as const).map((k) => <Td key={k} numeric>{money(i.drivers[k][basis])}</Td>)}<Td numeric><strong style={strong}>{money(i.total[basis])}</strong></Td></tr>)}
        </Table></Card>
      </>}

      <SectionTitle>Raw usage behind these numbers</SectionTitle>
      <Card><Table head={['Vendor', 'Model', 'Quantity', { num: 'Used' }]}>
        {Array.from(usage.entries()).map(([k, v]) => { const [prov, model, metric] = k.split('|'); return <tr key={k}><Td>{providerName(prov)}</Td><Td>{model || '—'}</Td><Td>{metricLabel(metric)}</Td><Td numeric>{qty(v)} {rawUnit(metric)}</Td></tr> })}
        {!usage.size && <tr><Td colSpan={4}><Empty>Nothing captured in this period{d.meteringStart ? '' : ' yet. Capture starts with the next interview after this ships'}.</Empty></Td></tr>}
      </Table></Card>

      <SectionTitle>What isn&apos;t captured</SectionTitle>
      <Card pad><ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, fontSize: 13 }}>{d.gaps.filter((g) => g.level === 'info').map((g) => <li key={g.text}>{g.text}</li>)}</ul></Card>
    </>
  )
}
