'use client'

import { useEffect, useState } from 'react'
import { Shell, Card, Table, Td, StatusBadge, Pill, Empty, ago } from '../ui'
import { PRODUCTS } from '@/config/site'

interface Row { id: string; candidate: string; role: string; account: string; status: string; invitedAt: string; startedAt: string | null; submittedAt: string | null; autoSubmitted: boolean; quality: string | null; aiPrompts: number; defense: string; score: number | null; recommendation: string | null; reportStatus: string | null; reportError: string | null }
const REC: Record<string, string> = { strong_yes: 'Strong yes', yes: 'Yes', maybe: 'Maybe', no: 'No' }
const STATUSES = ['all', 'invited', 'started', 'submitted', 'completed', 'expired']

export default function AdminSolve() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [status, setStatus] = useState('all')
  useEffect(() => { fetch('/api/admin/solve', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { submissions: [] })).then((d) => setRows(d.submissions ?? [])).catch(() => setRows([])) }, [])
  const shown = (rows ?? []).filter((r) => status === 'all' || r.status === status)
  return (
    <Shell title={`${PRODUCTS.takeHome.name} take-homes`} subtitle={`Stage ${PRODUCTS.takeHome.stage} · ${PRODUCTS.takeHome.tagline}. Every real take-home across all accounts (latest 400).`}>
      <div className="adm-filters">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s === 'all' ? 'All statuses' : s}</option>)}</select>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--lv-text-muted)' }}>{rows ? `${shown.length} of ${rows.length}` : 'Loading…'}</span>
      </div>
      <Card>
        <Table head={['Candidate', 'Role', 'Account', 'Status', 'Submission', 'AI prompts', 'Defense', 'Report', 'Invited']}>
          {shown.map((r) => (
            <tr key={r.id}>
              <Td>{r.candidate}</Td>
              <Td>{r.role}</Td>
              <Td>{r.account}</Td>
              <Td><StatusBadge status={r.status} /></Td>
              <Td>{r.submittedAt ? <>{ago(r.submittedAt)}{r.autoSubmitted ? ' (time up)' : ''}{r.quality && r.quality !== 'ok' && <div><Pill tone="warning">{r.quality}</Pill></div>}</> : '—'}</Td>
              <Td numeric>{r.aiPrompts || '—'}</Td>
              <Td>{r.defense === 'not_required' ? <span style={{ color: 'var(--lv-text-subtle)' }}>not required</span> : <StatusBadge status={r.defense} />}</Td>
              <Td>{r.score != null ? <span><strong style={{ color: 'var(--lv-text)' }}>{r.score}</strong>{r.recommendation && <> <Pill tone={r.recommendation === 'no' ? 'danger' : r.recommendation === 'maybe' ? 'warning' : 'success'}>{REC[r.recommendation] ?? r.recommendation}</Pill></>}</span>
                : r.submittedAt ? <span title={r.reportError ?? undefined}><StatusBadge status={r.reportStatus ?? 'pending'} /></span> : '—'}</Td>
              <Td>{ago(r.invitedAt)}</Td>
            </tr>
          ))}
          {rows && shown.length === 0 && <tr><Td colSpan={9}><Empty>No take-homes yet.</Empty></Td></tr>}
        </Table>
      </Card>
    </Shell>
  )
}
