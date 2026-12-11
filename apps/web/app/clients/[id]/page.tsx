'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Building2, Plus } from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import { Alert, Badge, Button, Card, EmptyState, LoadingBlock, Page, PageHeader, Table, Tabs, type Column, type Tone } from '@/components/screen/ui'

// One client (agency sub-org): the agency's view of one of its customers —
// roles, candidates, interviews and usage. Data: /api/clients/[id], scoped to
// the caller's agency (a client id from another agency → 404).

interface Detail {
  client: { id: string; name: string; industry: string | null; website: string | null; status: string; contactName: string | null; contactEmail: string | null; contactPhone: string | null; managerEmail: string | null; l2Threshold: number; createdAt: string }
  positions: { id: string; title: string; status: string; createdAt: string; candidates: number; interviews: number }[]
  candidates: { id: string; name: string; status: string; score: number | null; recommendation: string | null; uploadedAt: string; positionId: string; positionTitle: string; interviewId: string | null }[]
  interviews: { id: string; status: string; reportStatus: string | null; scheduledAt: string | null; createdAt: string; completedAt: string | null; candidate: string; positionId: string; positionTitle: string }[]
  usage: Record<'thisMonth' | 'allTime', { screenSent: number; screenCompleted: number; solveSent: number; solveSubmitted: number }>
  truncated: boolean
}
type Tab = 'positions' | 'candidates' | 'interviews'

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const posTone = (s: string): Tone => (s === 'active' || s === 'won' ? 'success' : s === 'lost' || s === 'closed' ? 'danger' : s === 'pending_approval' ? 'warning' : 'neutral')
const ivTone = (s: string): Tone => (s === 'completed' ? 'success' : s === 'in_progress' ? 'info' : s === 'expired' || s === 'cancelled' ? 'warning' : 'neutral')

function Stat({ label: l, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div style={{ padding: '14px 16px', border: '1px solid var(--lv-border)', borderRadius: 8, background: 'var(--lv-surface)' }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--lv-text-muted)' }}>{l}</div>
      <div style={{ fontSize: 24, fontWeight: 600, color: 'var(--lv-text)', fontFamily: 'var(--lv-font-display)', marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 2 }}>{hint}</div>}
    </div>
  )
}
const grid: React.CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }
const link: React.CSSProperties = { color: 'var(--lv-text)', fontWeight: 600 }

export default function ClientDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState<{ status: number; msg: string } | null>(null)
  const [tab, setTab] = useState<Tab>('positions')

  const load = useCallback(() => {
    setErr(null)
    fetch(`/api/clients/${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 401) { window.location.assign('/interviews/login?expired=1'); return }
        const j = await r.json().catch(() => ({}))
        if (!r.ok) { setErr({ status: r.status, msg: j.error || 'Couldn\'t load this client.' }); return }
        setD(j)
      })
      .catch(() => setErr({ status: 0, msg: 'Couldn\'t load this client. Check your connection.' }))
  }, [id])
  useEffect(() => { load() }, [load])

  // Back into the dashboard app on a given section (client-side store survives navigation).
  const goSection = (section: 'clients' | 'positions', opts?: { filter?: boolean; newPosition?: boolean }) => {
    const st = useAppStore.getState()
    if (opts?.filter) st.setClientFilter(id)
    if (opts?.newPosition) { st.setNewPositionClientId(id); st.setShowNewPositionFlow(true) }
    st.setActiveSection(section)
    router.push('/dashboard')
  }

  const back = (
    <button type="button" onClick={() => goSection('clients')} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--lv-text-muted)', marginBottom: 12, background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}>
      <ArrowLeft size={14} /> Clients
    </button>
  )

  if (err) return (
    <Page>{back}
      {err.status === 404
        ? <EmptyState icon={<Building2 size={22} />} title="Client not found" description="It may have been removed, or it belongs to another workspace." />
        : <Alert tone="danger" title="Couldn't load this client" action={<Button variant="secondary" size="sm" onClick={load}>Retry</Button>}>{err.msg}</Alert>}
    </Page>
  )
  if (!d) return <Page>{back}<LoadingBlock label="Loading client…" /></Page>

  const { client: c, usage: u } = d
  const posCols: Column<Detail['positions'][number]>[] = [
    { key: 't', header: 'Role', render: (p) => <Link href={`/positions/${p.id}`} style={link}>{p.title}</Link> },
    { key: 's', header: 'Status', render: (p) => <Badge tone={posTone(p.status)}>{label(p.status)}</Badge> },
    { key: 'c', header: 'Candidates', numeric: true, render: (p) => p.candidates },
    { key: 'i', header: 'Interviews', numeric: true, render: (p) => p.interviews },
    { key: 'd', header: 'Created', render: (p) => fmtDate(p.createdAt) },
  ]
  const candCols: Column<Detail['candidates'][number]>[] = [
    { key: 'n', header: 'Candidate', render: (x) => <span style={{ fontWeight: 600 }}>{x.name}</span> },
    { key: 'p', header: 'Role', render: (x) => <Link href={`/positions/${x.positionId}`} style={{ color: 'var(--lv-text-body)' }}>{x.positionTitle}</Link> },
    { key: 's', header: 'Stage', render: (x) => label(x.status) },
    { key: 'sc', header: 'Score', numeric: true, render: (x) => x.score ?? '—' },
    { key: 'r', header: 'Report', render: (x) => x.interviewId && x.status === 'completed' ? <Link href={`/report/${x.interviewId}`} style={link}>Open</Link> : '—' },
    { key: 'u', header: 'Added', render: (x) => fmtDate(x.uploadedAt) },
  ]
  const ivCols: Column<Detail['interviews'][number]>[] = [
    { key: 'n', header: 'Candidate', render: (i) => i.status === 'completed' ? <Link href={`/report/${i.id}`} style={link}>{i.candidate}</Link> : <span style={{ fontWeight: 600 }}>{i.candidate}</span> },
    { key: 'p', header: 'Role', render: (i) => i.positionTitle },
    { key: 's', header: 'Status', render: (i) => <Badge tone={ivTone(i.status)}>{label(i.status)}</Badge> },
    { key: 'w', header: 'Scheduled', render: (i) => fmtDate(i.scheduledAt) },
    { key: 'f', header: 'Finished', render: (i) => fmtDate(i.completedAt) },
  ]

  return (
    <Page style={{ maxWidth: 1280 }}>
      {back}
      <PageHeader title={c.name}
        description={[c.industry, `Client since ${new Date(c.createdAt).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}`].filter(Boolean).join(' · ')}
        actions={<>
          <Button variant="secondary" onClick={() => goSection('positions', { filter: true })}>View in Positions</Button>
          <Button leftIcon={<Plus size={16} />} onClick={() => goSection('positions', { newPosition: true })}>New position</Button>
        </>} />

      <div style={{ display: 'grid', gap: 20 }}>
        <Card title="Usage" subtitle="Interviews run for this client. Your plan allowance is shared across all clients — this is a breakdown, not a separate limit.">
          <div style={grid}>
            <Stat label="Screen sent · this month" value={u.thisMonth.screenSent} hint={`${u.allTime.screenSent} all time`} />
            <Stat label="Screen completed · this month" value={u.thisMonth.screenCompleted} hint={`${u.allTime.screenCompleted} all time`} />
            <Stat label="Solve sent · this month" value={u.thisMonth.solveSent} hint={`${u.allTime.solveSent} all time`} />
            <Stat label="Solve submitted · this month" value={u.thisMonth.solveSubmitted} hint={`${u.allTime.solveSubmitted} all time`} />
          </div>
        </Card>

        <Card title="Contacts">
          <div style={{ display: 'flex', gap: '8px 28px', flexWrap: 'wrap', fontSize: 13, color: 'var(--lv-text-body)' }}>
            <span>Primary contact: <strong style={{ color: 'var(--lv-text)' }}>{c.contactName || '—'}</strong></span>
            {c.contactEmail && <span>Email: <a href={`mailto:${c.contactEmail}`} style={{ color: 'var(--lv-brand-text)' }}>{c.contactEmail}</a></span>}
            {c.contactPhone && <span>Phone: {c.contactPhone}</span>}
            <span>Approvals go to: <strong style={{ color: 'var(--lv-text)' }}>{c.managerEmail || '—'}</strong></span>
            <span>L2 threshold: <strong style={{ color: 'var(--lv-text)' }}>{c.l2Threshold}</strong></span>
            <Badge tone={c.status === 'active' ? 'success' : 'neutral'}>{label(c.status)}</Badge>
          </div>
        </Card>

        <div>
          <div style={{ marginBottom: 12 }}>
            <Tabs label="Client records" value={tab} onChange={setTab} items={[
              { key: 'positions', label: 'Positions', count: d.positions.length },
              { key: 'candidates', label: 'Candidates', count: d.candidates.length },
              { key: 'interviews', label: 'Interviews', count: d.interviews.length },
            ]} />
          </div>
          {tab === 'positions' && <Table caption={`${c.name} positions`} columns={posCols} rows={d.positions} rowKey={(p) => p.id}
            empty={<EmptyState title="No positions for this client yet" action={<Button size="sm" leftIcon={<Plus size={14} />} onClick={() => goSection('positions', { newPosition: true })}>New position</Button>} />} />}
          {tab === 'candidates' && <Table caption={`${c.name} candidates`} columns={candCols} rows={d.candidates} rowKey={(x) => x.id}
            empty={<EmptyState title="No candidates for this client yet" />} />}
          {tab === 'interviews' && <Table caption={`${c.name} interviews`} columns={ivCols} rows={d.interviews} rowKey={(i) => i.id}
            empty={<EmptyState title="No interviews for this client yet" />} />}
          {d.truncated && <p style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 8 }}>Showing the latest 500.</p>}
        </div>
      </div>
    </Page>
  )
}
