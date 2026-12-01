'use client'

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

// ── Admin charts (single series each → no legend; the title names it) ──────
// Series colour = var(--adm-series): #4F46E5 light / #7378F2 dark, both run
// through the dataviz palette validator. Text stays in text tokens.

export interface Step { key: string; label: string; count: number }

/** Funnel as labelled horizontal bars: count + conversion from the previous step. */
export function FunnelBars({ steps, emptyNote }: { steps: Step[]; emptyNote?: string }) {
  const max = Math.max(1, ...steps.map((s) => s.count))
  if (!steps.some((s) => s.count > 0)) return <div className="adm-empty">{emptyNote ?? 'No activity in this period.'}</div>
  return (
    <div role="list" style={{ display: 'grid', gap: 10, padding: 16 }}>
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].count : null
        const conv = prev ? Math.round((s.count / prev) * 100) : null
        const pct = (s.count / max) * 100
        return (
          <div role="listitem" key={s.key} title={`${s.label}: ${s.count}${conv !== null ? ` (${conv}% of ${steps[i - 1].label.toLowerCase()})` : ''}`}
            style={{ display: 'grid', gridTemplateColumns: '108px 1fr 92px', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span style={{ color: 'var(--lv-text-body)' }}>{s.label}</span>
            <span style={{ height: 14, background: 'var(--lv-surface-sunken)', borderRadius: 4, overflow: 'hidden' }}>
              <span style={{ display: 'block', height: '100%', width: `${Math.max(pct, s.count ? 1.5 : 0)}%`, background: 'var(--adm-series)', borderRadius: '0 4px 4px 0' }} />
            </span>
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--lv-text)' }}>
              <strong style={{ fontWeight: 600 }}>{s.count}</strong>
              {conv !== null && <span style={{ color: 'var(--lv-text-muted)', marginLeft: 6 }}>{conv}%</span>}
            </span>
          </div>
        )
      })}
    </div>
  )
}

const fmtDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

/** Completed per day: discrete daily counts → thin bars (4px rounded tops), hover tooltip, table fallback. */
export function TrendBars({ data, label }: { data: { day: string; completed: number }[]; label: string }) {
  const total = data.reduce((a, d) => a + d.completed, 0)
  return (
    <div style={{ padding: '12px 12px 4px' }}>
      <div style={{ height: 200 }} aria-label={`${label}: ${total} in the period`} role="img">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }} barCategoryGap={2}>
            <CartesianGrid vertical={false} stroke="var(--adm-grid)" strokeDasharray="0" />
            <XAxis dataKey="day" tickFormatter={fmtDay} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--adm-grid)' }} minTickGap={28} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={false} width={40} />
            <Tooltip
              cursor={{ fill: 'var(--lv-surface-sunken)' }}
              contentStyle={{ background: 'var(--lv-surface)', border: '1px solid var(--lv-border)', borderRadius: 6, fontSize: 12, color: 'var(--lv-text)' }}
              labelFormatter={(d) => fmtDay(String(d))}
              formatter={(v) => [String(v), label]}
            />
            <Bar dataKey="completed" fill="var(--adm-series)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details style={{ fontSize: 12, color: 'var(--lv-text-muted)', padding: '6px 4px 8px' }}>
        <summary style={{ cursor: 'pointer' }}>View as table</summary>
        <table className="adm-table" style={{ marginTop: 8 }}>
          <thead><tr><th>Day</th><th className="adm-num">{label}</th></tr></thead>
          <tbody>{data.filter((d) => d.completed > 0).map((d) => <tr key={d.day}><td>{fmtDay(d.day)}</td><td className="adm-num">{d.completed}</td></tr>)}</tbody>
        </table>
      </details>
    </div>
  )
}
