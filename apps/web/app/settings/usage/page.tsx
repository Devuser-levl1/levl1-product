'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Alert, Badge, Card, EmptyState, LoadingBlock, Page, PageHeader, Table, Tabs, type Column, type Tone } from '@/components/screen/ui'

// Workspace usage (admins). Data: /api/agency/usage — scoped to this workspace,
// demo/sandbox runs excluded, usage only (no prices or costs).

type Period = 'month' | '30d' | '90d'
interface Recent { id: string; product: 'Screen' | 'Solve'; candidate: string; candidateId: string | null; role: string; by: string | null; at: string; completedAt: string | null; status: string; stage: string | null; recommendation: string | null }
interface ClientRow { clientId: string | null; client: string; screenSent: number; screenCompleted: number; solveSent: number; solveSubmitted: number }
interface Usage {
  periodLabel: string
  allowance: { plan: string; used: number; limit: number | null; remaining: number | null; renewsAt: string | null; basis: string }
  screen: { sent: number; completed: number; incomplete: number; open: number; reportsReady: number }
  solve: { sent: number; submitted: number; expired: number; open: number }
  ledger: { stage: string; kind: string; label: string; events: number; units: number }[]
  trend: { day: string; screen: number; solve: number }[]
  byRole: { role: string; screenSent: number; screenCompleted: number; solveSent: number; solveSubmitted: number }[]
  byMember: { member: string; solveSent: number; solveSubmitted: number }[]
  byClient: ClientRow[] | null   // null = company account (no clients)
  recent: Recent[]
}

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—')
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const tone = (s: string): Tone => (s.startsWith('Completed · report ready') || s === 'Submitted' ? 'success' : s.startsWith('Incomplete') || s.startsWith('Expired') || s.includes('failed') ? 'warning' : s === 'In progress' ? 'info' : 'neutral')

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div style={{ padding: '14px 16px', border: '1px solid var(--lv-border)', borderRadius: 8, background: 'var(--lv-surface)' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--lv-text-muted)' }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 600, color: 'var(--lv-text)', fontFamily: 'var(--lv-font-display)', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}
const grid: React.CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }

export default function UsagePage() {
  const [period, setPeriod] = useState<Period>('30d')
  const [u, setU] = useState<Usage | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'Screen' | 'Solve'>('all')

  useEffect(() => {
    let live = true
    setU(null); setErr(null)
    fetch(`/api/agency/usage?period=${period}`, { cache: 'no-store' })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Couldn\'t load usage.'); return d })
      .then((d) => live && setU(d)).catch((e) => live && setErr(e instanceof Error ? e.message : String(e)))
    return () => { live = false }
  }, [period])

  const recentCols: Column<Recent>[] = [
    { key: 'cand', header: 'Candidate', render: (r) => r.product === 'Screen' && r.status.startsWith('Completed') ? <Link href={`/report/${r.id}`} style={{ color: 'var(--lv-text)', fontWeight: 600 }}>{r.candidate}</Link> : <span style={{ fontWeight: 600 }}>{r.candidate}</span> },
    { key: 'role', header: 'Role', render: (r) => r.role },
    { key: 'prod', header: 'Product', render: (r) => r.product },
    { key: 'by', header: 'Sent by', render: (r) => r.by ?? <span style={{ color: 'var(--lv-text-muted)' }}>—</span> },
    { key: 'at', header: 'Sent', render: (r) => fmtDate(r.at) },
    { key: 'done', header: 'Finished', render: (r) => fmtDate(r.completedAt) },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={tone(r.status)}>{r.status}</Badge> },
    { key: 'stage', header: 'Stage / outcome', render: (r) => [r.stage, r.recommendation].filter(Boolean).join(' · ') || '—' },
  ]

  return (
    <Page>
      <Link href="/settings" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--lv-text-muted)', marginBottom: 12 }}><ArrowLeft size={14} /> Settings</Link>
      <PageHeader title="Usage" description="What your workspace has run, how much of your plan is used, and the latest interviews. Demo runs aren't counted." />
      <div style={{ marginBottom: 16 }}>
        <Tabs label="Period" value={period} onChange={setPeriod} items={[{ key: 'month', label: 'This month' }, { key: '30d', label: 'Last 30 days' }, { key: '90d', label: 'Last 90 days' }]} />
      </div>

      {err && <Alert tone="danger">{err}</Alert>}
      {!u && !err && <LoadingBlock />}
      {u && (
        <div style={{ display: 'grid', gap: 20 }}>
          <Card title="Plan allowance" subtitle={`Interviews counted against your ${u.allowance.plan === 'trial' ? 'trial' : `${u.allowance.plan} plan`} (${u.allowance.basis}).`}>
            <div style={grid}>
              <Stat label="Used" value={u.allowance.used} />
              <Stat label="Remaining" value={u.allowance.remaining ?? 'Unlimited'} hint={u.allowance.limit !== null ? `of ${u.allowance.limit}` : undefined} />
              {u.allowance.renewsAt && <Stat label={u.allowance.plan === 'trial' ? 'Trial ends' : 'Renews'} value={fmtDate(u.allowance.renewsAt)} />}
            </div>
            {u.allowance.limit !== null && (
              <div aria-hidden="true" style={{ marginTop: 14, height: 6, borderRadius: 99, background: 'var(--lv-surface-sunken)', overflow: 'hidden' }}>
                <div style={{ width: `${Math.min(100, (u.allowance.used / Math.max(1, u.allowance.limit)) * 100)}%`, height: '100%', background: u.allowance.remaining === 0 ? 'var(--lv-danger, #B42318)' : 'var(--lv-brand)' }} />
              </div>
            )}
          </Card>

          <Card title={`Screen interviews · ${u.periodLabel.toLowerCase()}`}>
            <div style={grid}>
              <Stat label="Sent" value={u.screen.sent} />
              <Stat label="Completed" value={u.screen.completed} hint={`${pct(u.screen.completed, u.screen.sent)} of sent`} />
              <Stat label="Reports ready" value={u.screen.reportsReady} hint={u.screen.completed > u.screen.reportsReady ? `${u.screen.completed - u.screen.reportsReady} still processing or failed` : undefined} />
              <Stat label="Incomplete" value={u.screen.incomplete} hint="Expired, cancelled or left early" />
              <Stat label="Not finished yet" value={u.screen.open} hint="Invited, scheduled or in progress" />
            </div>
          </Card>

          <Card title={`Solve take-homes · ${u.periodLabel.toLowerCase()}`}>
            <div style={grid}>
              <Stat label="Sent" value={u.solve.sent} />
              <Stat label="Submitted" value={u.solve.submitted} hint={`${pct(u.solve.submitted, u.solve.sent)} of sent`} />
              <Stat label="Expired" value={u.solve.expired} />
              <Stat label="Open" value={u.solve.open} />
            </div>
            {u.ledger.length > 0 && (
              <p style={{ fontSize: 12, color: 'var(--lv-text-muted)', margin: '12px 0 0' }}>
                Metered: {u.ledger.map((l) => `${l.label} ${l.units}`).join(' · ')}
              </p>
            )}
          </Card>

          <Card title="Finished per day" subtitle="Screen interviews completed and Solve take-homes submitted.">
            {u.trend.some((d) => d.screen || d.solve) ? (
              <div style={{ width: '100%', height: 220 }}>
                <ResponsiveContainer>
                  <BarChart data={u.trend} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--lv-border)" />
                    <XAxis dataKey="day" tickFormatter={(d: string) => fmtDate(d)} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--lv-text-muted)' }} tickLine={false} axisLine={false} />
                    <Tooltip labelFormatter={(d) => fmtDate(String(d))} cursor={{ fill: 'var(--lv-surface-sunken)' }} itemStyle={{ color: 'var(--lv-text)' }} contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid var(--lv-border)' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="screen" name="Screen completed" stackId="a" fill="var(--lv-brand)" />
                    <Bar dataKey="solve" name="Solve submitted" stackId="a" fill="color-mix(in srgb, var(--lv-brand) 45%, white)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <EmptyState title="Nothing finished in this period" />}
          </Card>

          {u.byClient && u.byClient.length > 0 && (
            <Card title="By client" subtitle="Usage per client for this period. Your plan allowance is shared across all clients — the agency total is what counts against it.">
              <Table<ClientRow> caption="Usage by client" rows={u.byClient} rowKey={(r) => r.clientId ?? 'none'}
                columns={[
                  { key: 'c', header: 'Client', render: (r) => r.clientId ? <Link href={`/clients/${r.clientId}`} style={{ color: 'var(--lv-text)', fontWeight: 600 }}>{r.client}</Link> : <span style={{ color: 'var(--lv-text-muted)' }}>{r.client}</span> },
                  { key: 'ss', header: 'Screen sent', numeric: true, render: (r) => r.screenSent },
                  { key: 'sc', header: 'Completed', numeric: true, render: (r) => r.screenCompleted },
                  { key: 'vs', header: 'Solve sent', numeric: true, render: (r) => r.solveSent },
                  { key: 'vd', header: 'Submitted', numeric: true, render: (r) => r.solveSubmitted },
                ]} />
              <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', justifyContent: 'flex-end', fontSize: 13, color: 'var(--lv-text-muted)', marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>
                <span>Agency total</span>
                <span>Screen sent <strong style={{ color: 'var(--lv-text)' }}>{u.screen.sent}</strong></span>
                <span>Completed <strong style={{ color: 'var(--lv-text)' }}>{u.screen.completed}</strong></span>
                <span>Solve sent <strong style={{ color: 'var(--lv-text)' }}>{u.solve.sent}</strong></span>
                <span>Submitted <strong style={{ color: 'var(--lv-text)' }}>{u.solve.submitted}</strong></span>
              </div>
            </Card>
          )}

          <Card title="By role">
            <Table caption="Usage by role" rows={u.byRole} rowKey={(r) => r.role}
              empty={<EmptyState title="No interviews sent in this period" />}
              columns={[
                { key: 'role', header: 'Role', render: (r) => r.role },
                { key: 'ss', header: 'Screen sent', numeric: true, render: (r) => r.screenSent },
                { key: 'sc', header: 'Completed', numeric: true, render: (r) => r.screenCompleted },
                { key: 'vs', header: 'Solve sent', numeric: true, render: (r) => r.solveSent },
                { key: 'vd', header: 'Submitted', numeric: true, render: (r) => r.solveSubmitted },
              ]} />
          </Card>

          <Card title="By team member" subtitle="Solve records who sent each take-home. Screen interviews don't record a sender yet, so they're not split by person.">
            <Table caption="Solve usage by team member" rows={u.byMember} rowKey={(r) => r.member}
              empty={<EmptyState title="No Solve take-homes sent in this period" />}
              columns={[
                { key: 'm', header: 'Team member', render: (r) => r.member },
                { key: 's', header: 'Solve sent', numeric: true, render: (r) => r.solveSent },
                { key: 'd', header: 'Submitted', numeric: true, render: (r) => r.solveSubmitted },
              ]} />
          </Card>

          <Card title="Recent interviews" actions={
            <select aria-label="Filter by product" className="lv-select" style={{ width: 'auto', height: 32, fontSize: 13 }} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
              <option value="all">All products</option><option value="Screen">Screen</option><option value="Solve">Solve</option>
            </select>}>
            <Table caption="Recent interviews" columns={recentCols} rowKey={(r) => `${r.product}-${r.id}`}
              rows={u.recent.filter((r) => filter === 'all' || r.product === filter)}
              empty={<EmptyState title="No interviews in this period" />} />
          </Card>
        </div>
      )}
    </Page>
  )
}
