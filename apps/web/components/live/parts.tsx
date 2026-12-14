'use client'

import { useState } from 'react'
import { Check, CircleDashed, Circle } from 'lucide-react'
import { Badge, type Tone } from '@/components/screen/ui'
import { TIER_INFO } from '@/lib/screen/rubrics/types'
import { REC_LABEL, type BriefQuestion, type Competency, type Coverage, type LiveRecommendation } from '@/lib/screen/live/types'

// Small pieces shared by the prep screen, the live panel, the scorecard and the review.

export const REC_TONE: Record<LiveRecommendation, Tone> = { strong_yes: 'success', yes: 'brand', maybe: 'warning', no: 'danger' }
export const RecBadge = ({ rec }: { rec: string | null | undefined }) => (rec && rec in REC_LABEL ? <Badge tone={REC_TONE[rec as LiveRecommendation]}>{REC_LABEL[rec as LiveRecommendation]}</Badge> : null)

export const BASIS: Record<BriefQuestion['basis'], string> = { claim: 'From their résumé', gap: 'Role needs this, résumé doesn\'t show it', earlier_stage: 'Left open earlier' }

/** One résumé-based question with the reason behind it. */
export function BriefCard({ q, name, onUsed, dense }: { q: BriefQuestion; name?: string; onUsed?: (used: boolean) => void; dense?: boolean }) {
  const [more, setMore] = useState(!dense)
  return (
    <li style={{ listStyle: 'none', padding: '12px 0', borderBottom: '1px solid var(--lv-border)', opacity: q.used ? 0.55 : 1 }}>
      <p style={{ margin: 0, fontSize: dense ? 14 : 15, lineHeight: 1.5, color: 'var(--lv-text)', fontWeight: 500 }}>{q.question}</p>
      <p style={{ margin: '5px 0 0', fontSize: 12, lineHeight: 1.5, color: 'var(--lv-text-muted)' }}>{BASIS[q.basis]}{name ? ` · ${name}` : ''}{q.why ? `. ${q.why}` : ''}</p>
      {more && q.quote && <p style={{ margin: '6px 0 0', fontSize: 12, fontFamily: 'var(--lv-font-mono)', color: 'var(--lv-text-body)', lineHeight: 1.5 }}>“{q.quote}”</p>}
      {more && q.listenFor && <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--lv-text-body)', lineHeight: 1.5 }}><strong style={{ fontWeight: 600 }}>Listen for:</strong> {q.listenFor}</p>}
      <div style={{ display: 'flex', gap: 4, marginTop: 6, marginLeft: -8 }}>
        {dense && <button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => setMore((m) => !m)}>{more ? 'Less' : 'What to listen for'}</button>}
        {onUsed && <button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => onUsed(!q.used)}>{q.used ? 'Not asked yet' : 'Asked'}</button>}
      </div>
    </li>
  )
}

/** Which competencies have real evidence so far. The interviewer can correct it. */
export function CoverageList({ items, coverage, onToggle, onSuggest, busy }: { items: Competency[]; coverage: Coverage; onToggle?: (id: string, covered: boolean) => void; onSuggest?: (id: string) => void; busy?: string | null }) {
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {items.map((c) => {
        const e = coverage[c.rubricId], done = e?.depth === 'evidenced'
        const Icon = done ? Check : e ? CircleDashed : Circle
        const label = done ? 'covered' : e ? 'touched on, no evidence yet' : 'not covered'
        return (
          <li key={c.rubricId} title={c.statement} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 36, fontSize: 13 }}>
            <button type="button" disabled={!onToggle} aria-pressed={done} aria-label={`${c.name}: ${label}. ${onToggle ? (done ? 'Mark as not covered' : 'Mark as covered') : ''}`} onClick={() => onToggle?.(c.rubricId, !done)}
              style={{ width: 24, height: 24, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', borderRadius: 4, padding: 0, cursor: onToggle ? 'pointer' : 'default', background: done ? 'var(--lv-success-soft)' : 'transparent', color: done ? 'var(--lv-success)' : e ? 'var(--lv-warning)' : 'var(--lv-text-muted)' }}>
              <Icon size={15} aria-hidden="true" />
            </button>
            <span style={{ flex: 1, minWidth: 0, color: done ? 'var(--lv-text-muted)' : 'var(--lv-text)' }}>{c.name}{c.tier !== 'good' && <span style={{ color: 'var(--lv-text-muted)' }}> · {TIER_INFO[c.tier].short}</span>}</span>
            {!done && onSuggest && <button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" aria-label={`Suggest a question on ${c.name}`} disabled={!!busy} aria-busy={busy === c.rubricId || undefined} onClick={() => onSuggest(c.rubricId)}>{busy === c.rubricId ? 'Thinking…' : 'Suggest'}</button>}
          </li>
        )
      })}
    </ul>
  )
}

export const clockOf = (iso: string, from: string | null) => {
  const s = Math.max(0, Math.round((Date.parse(iso) - (from ? Date.parse(from) : Date.parse(iso))) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
export const h3: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: 'var(--lv-text)', margin: 0 }
export const muted: React.CSSProperties = { fontSize: 13, color: 'var(--lv-text-muted)', lineHeight: 1.55, margin: 0 }
