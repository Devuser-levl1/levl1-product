'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Shell, Metric, SectionTitle, Card, Table, Td, StatusBadge, Pill, Empty, ago } from './ui'
import { FunnelBars, TrendBars, type Step } from './charts'
import { PRODUCTS } from '@/config/site'

interface Overview {
  days: number
  kpis: { screenCompleted: number; completionRate: number | null; reportIssues: number; reportFailed: number; solveSubmitted: number; leads: number; demoLeads: number; requests: number; activeAccounts: number; totalAccounts: number }
  funnels: { screen: Step[]; solve: Step[] }
  trend: { day: string; completed: number }[]
  recent: { id: string; candidate: string; role: string; account: string; score: number | null; recommendation: string | null; reportStatus: string; ended: string | null; at: string }[]
}

const REC: Record<string, string> = { strong_yes: 'Strong yes', yes: 'Yes', maybe: 'Maybe', no: 'No' }

export default function AdminOverview() {
  const [days, setDays] = useState(30)
  const [d, setD] = useState<Overview | null>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    setD(null); setError(false)
    fetch(`/api/admin/overview?days=${days}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject())).then(setD).catch(() => setError(true))
  }, [days])
  const k = d?.kpis

  return (
    <Shell title="Overview" subtitle={`Real customer activity across the hiring funnel — demo and sandbox runs excluded. Last ${days} days.`}
      actions={
        <div className="adm-filters" style={{ margin: 0 }}>
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 30, 90].map((n) => <option key={n} value={n}>Last {n} days</option>)}
          </select>
        </div>
      }>
      {error && <Card><Empty>Couldn&apos;t load the overview. Refresh to try again.</Empty></Card>}
      <div className="adm-grid">
        <Metric label={`${PRODUCTS.screen.name} sessions completed`} value={k ? k.screenCompleted : '—'} hint={k?.completionRate != null ? `${k.completionRate}% of started sessions finished` : undefined} />
        <Metric label="Reports needing attention" value={k ? k.reportIssues : '—'} hint={k ? (k.reportIssues ? <Link href="/admin/ops" style={{ color: 'var(--lv-danger)' }}>{k.reportFailed} failed · open report health</Link> : 'All completed sessions have a report') : undefined} />
        <Metric label={`${PRODUCTS.takeHome.name} submissions`} value={k ? k.solveSubmitted : '—'} />
        <Metric label="New leads" value={k ? k.leads : '—'} hint={k ? `${k.demoLeads} tried a demo · ${k.requests} asked to talk` : undefined} />
        <Metric label="Active accounts" value={k ? k.activeAccounts : '—'} hint={k ? `of ${k.totalAccounts} customer accounts` : undefined} />
      </div>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', marginTop: 12 }}>
        <div>
          <SectionTitle actions={<Link href="/admin/screen" style={{ fontSize: 13, color: 'var(--lv-brand-text)' }}>All sessions</Link>}>Stage {PRODUCTS.screen.stage} · {PRODUCTS.screen.name} funnel</SectionTitle>
          <Card>{d ? <FunnelBars steps={d.funnels.screen} emptyNote={`No ${PRODUCTS.screen.name} invitations in this period.`} /> : <Empty>Loading…</Empty>}</Card>
        </div>
        <div>
          <SectionTitle actions={<Link href="/admin/solve" style={{ fontSize: 13, color: 'var(--lv-brand-text)' }}>All submissions</Link>}>Stage {PRODUCTS.takeHome.stage} · {PRODUCTS.takeHome.name} funnel</SectionTitle>
          <Card>{d ? <FunnelBars steps={d.funnels.solve} emptyNote={`No ${PRODUCTS.takeHome.name} take-homes sent in this period.`} /> : <Empty>Loading…</Empty>}</Card>
        </div>
      </div>
      <p style={{ fontSize: 12, color: 'var(--lv-text-subtle)', margin: '8px 2px 0' }}>
        Stage {PRODUCTS.liveInterview.stage} · {PRODUCTS.liveInterview.name} is {PRODUCTS.liveInterview.status === 'soon' ? 'not live yet' : 'live'}. Percentages are conversion from the previous step.
      </p>

      <SectionTitle>{PRODUCTS.screen.name} sessions completed per day</SectionTitle>
      <Card>{d ? <TrendBars data={d.trend} label="Completed" /> : <Empty>Loading…</Empty>}</Card>

      <SectionTitle actions={<Link href="/admin/screen" style={{ fontSize: 13, color: 'var(--lv-brand-text)' }}>View all</Link>}>Recently completed</SectionTitle>
      <Card>
        <Table head={['Candidate', 'Role', 'Account', 'Score', 'Recommendation', 'Report', 'Completed']}>
          {d?.recent.map((r) => (
            <tr key={r.id}>
              <Td>{r.candidate}{r.ended && r.ended !== 'COMPLETED' && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.ended.toLowerCase().replace(/_/g, ' ')}</div>}</Td>
              <Td>{r.role}</Td>
              <Td>{r.account}</Td>
              <Td numeric>{r.score ?? '—'}</Td>
              <Td>{r.recommendation ? <Pill tone={r.recommendation === 'no' ? 'danger' : r.recommendation === 'maybe' ? 'warning' : 'success'}>{REC[r.recommendation] ?? r.recommendation}</Pill> : '—'}</Td>
              <Td><StatusBadge status={r.reportStatus} /></Td>
              <Td>{ago(r.at)}</Td>
            </tr>
          ))}
          {d && d.recent.length === 0 && <tr><Td colSpan={7}><Empty>No completed sessions yet.</Empty></Td></tr>}
        </Table>
      </Card>
    </Shell>
  )
}
