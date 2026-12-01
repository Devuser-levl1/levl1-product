'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Shell, Card, Table, Td, PlanBadge, Empty, ago } from '../ui'
import { PRODUCTS } from '@/config/site'

interface Account {
  id: string; name: string; plan: string; trialExpiresAt: string | null; createdAt: string; users: number; positions: number; lastActive: string | null
  usage: { screenCompleted30: number; screenCompleted: number; solveSubmitted: number; interviewsUsed: number; interviewsLimit: number }
}

export default function AdminAccounts() {
  const [rows, setRows] = useState<Account[] | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { fetch('/api/admin/agencies', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { accounts: [] })).then((d) => setRows(d.accounts ?? [])).catch(() => setRows([])) }, [])
  const shown = (rows ?? []).filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()))
  return (
    <Shell title="Accounts" subtitle="Customer workspaces (internal demo and sandbox accounts excluded) and how far each uses the funnel.">
      <div className="adm-filters">
        <input aria-label="Search accounts" placeholder="Search accounts" value={q} onChange={(e) => setQ(e.target.value)} />
        <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--lv-text-muted)' }}>{rows ? `${shown.length} accounts` : 'Loading…'}</span>
      </div>
      <Card>
        <Table head={['Account', 'Plan', `${PRODUCTS.screen.name} (30 d / all)`, `${PRODUCTS.takeHome.name} submitted`, 'Usage / limit', 'Team', 'Roles', 'Last active', 'Joined']}>
          {shown.map((a) => (
            <tr key={a.id}>
              <Td><Link href={`/admin/agencies/${a.id}`}>{a.name}</Link></Td>
              <Td><PlanBadge plan={a.plan} />{a.plan === 'trial' && a.trialExpiresAt && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 2 }}>ends {new Date(a.trialExpiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>}</Td>
              <Td numeric>{a.usage.screenCompleted30} / {a.usage.screenCompleted}</Td>
              <Td numeric>{a.usage.solveSubmitted}</Td>
              <Td numeric>{a.usage.interviewsUsed} / {a.usage.interviewsLimit}</Td>
              <Td numeric>{a.users}</Td>
              <Td numeric>{a.positions}</Td>
              <Td>{ago(a.lastActive)}</Td>
              <Td>{ago(a.createdAt)}</Td>
            </tr>
          ))}
          {rows && shown.length === 0 && <tr><Td colSpan={9}><Empty>No accounts.</Empty></Td></tr>}
        </Table>
      </Card>
      <p style={{ fontSize: 12, color: 'var(--lv-text-subtle)', marginTop: 8 }}>&ldquo;Usage / limit&rdquo; is the plan counter the interview room increments; the {PRODUCTS.screen.name} columns count completed sessions from the database.</p>
    </Shell>
  )
}
