'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Alert, Badge, LoadingBlock, Select, Table } from '@/components/screen/ui'
import { TIER_INFO, type RubricTier } from '@/lib/screen/rubrics/types'
import { STAGE_NAME } from '@/lib/screen/funnel/config'
import type { LiveInsights } from '@/lib/screen/live/insights'
import { h3, muted } from './parts'

// ── How interviews are being run, and calibration ──────────────────────────
// Leads with what's weak, in sentences. Small samples say so instead of
// producing a confident-looking number.

const pct = (x: number | null) => (x === null ? 'Not enough data' : `${Math.round(x * 100)}%`)
const sec: React.CSSProperties = { display: 'grid', gap: 10 }

export function InsightsPanel({ clientId }: { clientId: string }) {
  const [days, setDays] = useState(90)
  const [d, setD] = useState<LiveInsights | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let off = false
    setError(false)
    fetch(`/api/live/insights?days=${days}${clientId ? `&clientId=${clientId}` : ''}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())).then((x) => { if (!off) setD(x) }).catch(() => { if (!off) setError(true) })
    return () => { off = true }
  }, [days, clientId])
  if (error) return <Alert tone="danger">We couldn&apos;t load insights. Refresh to try again.</Alert>
  if (!d) return <LoadingBlock />
  const r = d.run, c = d.calibration
  const facts: [string, string][] = [
    ['Interviews completed', `${d.volume.completed} of ${d.volume.booked} booked`],
    ['Must-haves actually assessed', pct(r.mustCoverage)],
    ['Interviewer share of talking', pct(r.talkShare)],
    ['Typical length', r.medianMinutes === null ? 'Not enough data' : `${Math.round(r.medianMinutes)} min, planned ${Math.round(r.plannedMinutes ?? 0)}`],
    ['Scorecards in', r.scorecardsExpected ? `${r.scorecardsIn} of ${r.scorecardsExpected}${r.medianHoursToScore !== null ? `, typically after ${r.medianHoursToScore < 1 ? 'under an hour' : `${Math.round(r.medianHoursToScore)} h`}` : ''}` : 'None due'],
    ['No-shows', String(d.volume.noShow)],
  ]
  return (
    <div style={{ display: 'grid', gap: 32 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option></Select></div>
      <section style={sec}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>What needs attention</h2>
        {d.attention.length ? <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8, fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text-body)', maxWidth: '75ch' }}>{d.attention.map((a) => <li key={a.text}>{a.text}</li>)}</ul>
          : <p style={muted}>{d.volume.completed < 3 ? `${d.volume.completed} interview${d.volume.completed === 1 ? '' : 's'} completed in this period. Patterns show up here after three.` : 'Nothing stands out. Interviews are covering the rubric and scorecards are coming in on time.'}</p>}
      </section>
      <section style={sec}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>How interviews run</h2>
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', columnGap: 32 }}>
          {facts.map(([k, v]) => <div key={k} style={{ padding: '10px 0', borderBottom: '1px solid var(--lv-border)' }}><dt style={{ fontSize: 13, color: 'var(--lv-text-muted)' }}>{k}</dt><dd style={{ margin: '2px 0 0', fontSize: 15, fontWeight: 600, color: 'var(--lv-text)' }}>{v}</dd></div>)}
        </dl>
      </section>
      {d.competencies.length > 0 && <section style={sec}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>Rubric coverage, least covered first</h2>
        <Table caption="Rubric coverage" rows={d.competencies} rowKey={(x) => x.name + x.tier} columns={[
          { key: 'n', header: 'Competency', render: (x) => <span style={{ color: 'var(--lv-text)' }}>{x.name}</span> },
          { key: 't', header: 'Tier', render: (x) => TIER_INFO[x.tier as RubricTier]?.label ?? x.tier },
          { key: 's', header: 'Assessed in', numeric: true, render: (x) => `${x.assessed} of ${x.asked}` },
        ]} />
      </section>}
      <section style={sec}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>Through the funnel</h2>
        <Table caption="Candidates by stage" rows={d.stages} rowKey={(x) => x.key} columns={[
          { key: 'n', header: 'Stage', render: (x) => <span style={{ color: 'var(--lv-text)' }}>{STAGE_NAME[x.key]}</span> },
          { key: 's', header: 'Started', numeric: true, render: (x) => x.started }, { key: 'f', header: 'Finished', numeric: true, render: (x) => x.finished },
          { key: 'a', header: 'Moved on', numeric: true, render: (x) => `${x.advanced}${x.byGate ? ` (${x.byGate} by score)` : ''}` }, { key: 'x', header: 'Stopped', numeric: true, render: (x) => x.stopped },
        ]} />
        <p style={{ ...muted, fontSize: 12 }}>Moved on and Stopped count moves recorded on a position&apos;s Funnel tab.</p>
      </section>
      <section style={sec}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>Scoring consistency</h2>
        <p style={{ ...muted, maxWidth: '75ch' }}>Compares people on the same rubric. Interviewers see different candidates, so a lean is a reason to compare notes, not proof of bias. A shared rubric reduces bias; it can&apos;t remove it.</p>
        {c.interviewers && (c.interviewers.length ? <Table caption="Interviewer calibration" rows={c.interviewers} rowKey={(x) => x.name} columns={[
          { key: 'n', header: 'Interviewer', render: (x) => <span style={{ color: 'var(--lv-text)' }}>{x.name}</span> },
          { key: 'i', header: 'Interviews scored', numeric: true, render: (x) => x.interviews },
          { key: 'l', header: 'Against peers', render: (x) => x.direction === 'not_enough' ? <span style={{ color: 'var(--lv-text-muted)' }}>Not enough yet ({x.comparable} of {c.summary.minInterviews} comparable)</span>
            : x.direction === 'in_line' ? 'In line' : <Badge tone="warning">Scores {Math.abs(x.lean!)} points {x.direction === 'harder' ? 'lower' : 'higher'}</Badge> },
        ]} /> : <p style={muted}>No scorecards in this period.</p>)}
        {!c.interviewers && <p style={muted}>{c.summary.compared ? `${c.summary.harder + c.summary.softer} of ${c.summary.compared} interviewers score noticeably differently from peers. Workspace admins can see who.` : 'Not enough scorecards yet to compare interviewers.'}</p>}
        {c.divergent.length > 0 && <>
          <h3 style={h3}>Panels to discuss</h3>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{c.divergent.slice(0, 10).map((p) => <li key={p.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 14, lineHeight: 1.55 }}><Link href={`/live/review/${p.id}`} style={{ color: 'var(--lv-brand-text)', fontWeight: 600, textDecoration: 'none' }}>{p.candidate}</Link><span style={{ color: 'var(--lv-text-muted)' }}>, {p.position}. </span>{p.split ? 'Opposite recommendations. ' : ''}{p.gaps.map((g) => `${g.name}: ${g.min} and ${g.max}`).join('; ')}</li>)}</ul>
        </>}
      </section>
    </div>
  )
}
