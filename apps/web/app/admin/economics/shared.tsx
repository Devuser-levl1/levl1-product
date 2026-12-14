'use client'

import { createContext, useContext, useState } from 'react'
import type { Economics } from '@/lib/admin/economics/data'
import { isMetric, isProvider, METRICS, PROVIDERS } from '@/lib/costs/metrics'

export type Basis = 'est' | 'act'
export type Cur = 'USD' | 'INR'
export interface Ctx { d: Economics; basis: Basis; cur: Cur; fx: number | null; money: (usd: number | null | undefined) => string; post: (body: Record<string, unknown>) => Promise<boolean>; busy: boolean }

const C = createContext<Ctx | null>(null)
export const EconomicsProvider = C.Provider
export const useEconomics = () => { const v = useContext(C); if (!v) throw new Error('EconomicsProvider missing'); return v }

/** Small unit costs keep enough digits to be useful. */
export function formatMoney(v: number | null | undefined, cur: Cur): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  const digits = a === 0 || a >= 100 ? (cur === 'INR' ? 0 : 2) : a >= 1 ? 2 : a >= 0.01 ? 3 : 5
  return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur, minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits }).format(v)
}
export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`
export const qty = (v: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: v < 10 ? 2 : 0 }).format(v)
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
export const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const providerName = (p: string) => (isProvider(p) ? PROVIDERS[p].name : p)
export const metricLabel = (m: string) => (isMetric(m) ? METRICS[m].label : m)
export const rawUnit = (m: string) => (isMetric(m) ? METRICS[m].raw : '')

export const formGrid: React.CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', alignItems: 'end' }
export const muted: React.CSSProperties = { color: 'var(--lv-text-muted)' }
export const strong: React.CSSProperties = { color: 'var(--lv-text)', fontWeight: 600 }

/** Labelled share bars (one series; the value is always printed). */
export function ShareBars({ rows, total }: { rows: { key: string; label: React.ReactNode; value: number; note?: string }[]; total: number }) {
  const { money } = useEconomics()
  const max = Math.max(...rows.map((r) => r.value), 0)
  return (
    <div role="list" style={{ display: 'grid', gap: 10, padding: 16 }}>
      {rows.map((r) => (
        <div role="listitem" key={r.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 190px) 1fr minmax(110px, auto)', alignItems: 'center', gap: 12, fontSize: 13 }}>
          <span style={{ color: 'var(--lv-text-body)', overflowWrap: 'anywhere' }}>{r.label}</span>
          <span style={{ height: 14, background: 'var(--lv-surface-sunken)', borderRadius: 4, overflow: 'hidden' }}>
            <span style={{ display: 'block', height: '100%', width: `${max ? Math.max((r.value / max) * 100, r.value ? 1 : 0) : 0}%`, background: 'var(--adm-series)', borderRadius: '0 4px 4px 0' }} />
          </span>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}><strong style={strong}>{money(r.value)}</strong><span style={{ ...muted, marginLeft: 6 }}>{total ? pct(r.value / total) : '—'}</span></span>
        </div>
      ))}
    </div>
  )
}

/** Asks for a second click instead of a browser dialog. */
export function ConfirmButton({ label, confirm, onConfirm, disabled }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  const [armed, setArmed] = useState(false)
  return (
    <button type="button" disabled={disabled} onBlur={() => setArmed(false)} onClick={() => { if (armed) { setArmed(false); onConfirm() } else setArmed(true) }}
      className={`lv-btn lv-btn--sm ${armed ? 'lv-btn--destructive' : 'lv-btn--tertiary'}`}>{armed ? confirm : label}</button>
  )
}
