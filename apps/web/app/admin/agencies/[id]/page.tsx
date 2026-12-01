'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Shell, SectionTitle, Card, Table, Td, PlanBadge, StatusBadge, Empty, Metric, ago } from '../../ui'
import { Alert, Button } from '@/components/screen/ui'

interface Detail {
  id: string; name: string; email: string; website: string | null; plan: string
  gstNumber: string | null; legalName: string | null
  subscriptionStatus: string | null; currentPeriodEnd: string | null; trialExpiresAt: string | null
  interviewsUsed: number; interviewsLimit: number; createdAt: string
  users: { name: string; email: string; role: string; lastLoginAt: string | null }[]
  positions: { id: string; title: string; company: string; status: string; candidateCount: number; createdAt: string }[]
  interviews: { id: string; candidateName: string; position: string; score: number | null; status: string; at: string }[]
}
const PLAN_OPTIONS = ['trial', 'starter', 'professional', 'enterprise', 'expired']
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')

export default function AccountDetail() {
  const { id } = useParams<{ id: string }>()
  const [d, setD] = useState<Detail | null>(null)
  const [busy, setBusy] = useState<'trial' | 'plan' | null>(null)
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const load = useCallback(() => fetch(`/api/admin/agencies/${id}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => setD(null)), [id])
  useEffect(() => { void load() }, [load])

  async function extendTrial() {
    setBusy('trial'); setMsg(null)
    const r = await fetch(`/api/admin/agencies/${id}/extend-trial`, { method: 'POST' }).catch(() => null)
    setMsg(r?.ok ? { tone: 'success', text: 'Trial extended 14 days and usage reset.' } : { tone: 'danger', text: 'Couldn\'t extend the trial.' })
    setBusy(null); void load()
  }
  async function changePlan(plan: string) {
    if (!plan || plan === d?.plan) return
    setBusy('plan'); setMsg(null)
    const r = await fetch(`/api/admin/agencies/${id}/change-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plan }) }).catch(() => null)
    setMsg(r?.ok ? { tone: 'success', text: `Plan changed to ${plan}.` } : { tone: 'danger', text: 'Couldn\'t change the plan.' })
    setBusy(null); void load()
  }

  return (
    <Shell title={d?.name ?? 'Account'} subtitle={<><Link href="/admin/agencies" style={{ color: 'var(--lv-brand-text)' }}>Accounts</Link>{d ? ` · joined ${day(d.createdAt)}` : ''}</>}
      actions={d && <>
        <Button variant="secondary" size="sm" onClick={extendTrial} loading={busy === 'trial'}>Extend trial 14 days</Button>
        <select aria-label="Change plan" defaultValue="" disabled={busy === 'plan'} onChange={(e) => { void changePlan(e.target.value); e.target.value = '' }}
          style={{ height: 32, border: '1px solid var(--lv-border-control)', borderRadius: 6, background: 'var(--lv-surface)', color: 'var(--lv-text-body)', fontSize: 13, padding: '0 8px' }}>
          <option value="" disabled>Change plan…</option>
          {PLAN_OPTIONS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </>}>
      {msg && <Alert tone={msg.tone} style={{ marginBottom: 12 }}>{msg.text}</Alert>}
      {!d ? <Card><Empty>Loading…</Empty></Card> : (
        <>
          <div className="adm-grid">
            <Metric label="Plan" value={<PlanBadge plan={d.plan} />} hint={d.plan === 'trial' ? `Trial ends ${day(d.trialExpiresAt)}` : d.subscriptionStatus ? `${d.subscriptionStatus} · renews ${day(d.currentPeriodEnd)}` : undefined} />
            <Metric label="Interview usage" value={`${d.interviewsUsed} / ${d.interviewsLimit}`} />
            <Metric label="Team" value={d.users.length} />
            <Metric label="Roles" value={d.positions.length} />
          </div>
          <Card pad>
            <div style={{ display: 'grid', gap: 6, fontSize: 13, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              <div><span style={{ color: 'var(--lv-text-muted)' }}>Billing email</span><br />{d.email || '—'}</div>
              <div><span style={{ color: 'var(--lv-text-muted)' }}>Website</span><br />{d.website || '—'}</div>
              <div><span style={{ color: 'var(--lv-text-muted)' }}>Legal name</span><br />{d.legalName || '—'}</div>
              <div><span style={{ color: 'var(--lv-text-muted)' }}>GST</span><br />{d.gstNumber || '—'}</div>
            </div>
          </Card>

          <SectionTitle>Team</SectionTitle>
          <Card>
            <Table head={['Name', 'Email', 'Role', 'Last login']}>
              {d.users.map((u) => <tr key={u.email}><Td>{u.name}</Td><Td>{u.email}</Td><Td>{u.role}</Td><Td>{ago(u.lastLoginAt)}</Td></tr>)}
              {d.users.length === 0 && <tr><Td colSpan={4}><Empty>No users.</Empty></Td></tr>}
            </Table>
          </Card>

          <SectionTitle>Roles</SectionTitle>
          <Card>
            <Table head={['Title', 'Company', 'Status', 'Candidates', 'Created']}>
              {d.positions.map((p) => <tr key={p.id}><Td>{p.title}</Td><Td>{p.company}</Td><Td><StatusBadge status={p.status} /></Td><Td numeric>{p.candidateCount}</Td><Td>{ago(p.createdAt)}</Td></tr>)}
              {d.positions.length === 0 && <tr><Td colSpan={5}><Empty>No roles yet.</Empty></Td></tr>}
            </Table>
          </Card>

          <SectionTitle>Recent sessions</SectionTitle>
          <Card>
            <Table head={['Candidate', 'Role', 'Report score', 'Status', 'When']}>
              {d.interviews.map((i) => <tr key={i.id}><Td>{i.candidateName}</Td><Td>{i.position}</Td><Td numeric>{i.score ?? '—'}</Td><Td><StatusBadge status={i.status} /></Td><Td>{ago(i.at)}</Td></tr>)}
              {d.interviews.length === 0 && <tr><Td colSpan={5}><Empty>No sessions yet.</Empty></Td></tr>}
            </Table>
          </Card>
        </>
      )}
    </Shell>
  )
}
