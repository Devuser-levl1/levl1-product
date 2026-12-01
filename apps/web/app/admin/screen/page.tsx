'use client'

import { useEffect, useMemo, useState } from 'react'
import { Shell, Card, Table, Td, StatusBadge, Pill, Empty, ago } from '../ui'
import { PRODUCTS } from '@/config/site'

interface Row {
  id: string; candidate: string; stage: string; role: string; account: string; accountId: string | null
  status: string; state: string; ended: string | null; attempt: number
  report: { score: number; recommendation: string } | null; reportStatus: string | null; reportError: string | null
  integrityEvents: number; createdAt: string; startedAt: string | null; completedAt: string | null
}
const STATES: [string, string][] = [['all', 'All states'], ['not_started', 'Not started'], ['live', 'In progress'], ['interrupted', 'Interrupted'], ['completed', 'Completed'], ['terminated', 'Ended early'], ['withdrawn', 'Consent withdrawn'], ['cancelled', 'Cancelled / expired']]
const REPORTS: [string, string][] = [['all', 'Any report status'], ['ready', 'Report ready'], ['failed', 'Report failed'], ['pending', 'No report yet']]
const REC: Record<string, string> = { strong_yes: 'Strong yes', yes: 'Yes', maybe: 'Maybe', no: 'No' }

export default function AdminScreen() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [state, setState] = useState('all')
  const [report, setReport] = useState('all')
  const [account, setAccount] = useState('all')
  const [q, setQ] = useState('')
  useEffect(() => { fetch('/api/admin/screen', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { sessions: [] })).then((d) => setRows(d.sessions ?? [])).catch(() => setRows([])) }, [])
  const accounts = useMemo(() => Array.from(new Map((rows ?? []).filter((r) => r.accountId).map((r) => [r.accountId!, r.account])).entries()).sort((a, b) => a[1].localeCompare(b[1])), [rows])
  const shown = (rows ?? []).filter((r) =>
    (state === 'all' || r.state === state)
    && (account === 'all' || r.accountId === account)
    && (report === 'all' || (report === 'ready' ? !!r.report : report === 'failed' ? !r.report && r.reportStatus === 'failed' : !r.report && r.reportStatus !== 'failed'))
    && (!q || `${r.candidate} ${r.role}`.toLowerCase().includes(q.toLowerCase())))

  return (
    <Shell title={`${PRODUCTS.screen.name} sessions`} subtitle={`Stage ${PRODUCTS.screen.stage} · ${PRODUCTS.screen.tagline}. Every real session across all accounts (latest 400).`}>
      <div className="adm-filters">
        <input aria-label="Search candidate or role" placeholder="Search candidate or role" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)}>{STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Report" value={report} onChange={(e) => setReport(e.target.value)}>{REPORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)}><option value="all">All accounts</option>{accounts.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: 'var(--lv-text-muted)' }}>{rows ? `${shown.length} of ${rows.length}` : 'Loading…'}</span>
      </div>
      <Card>
        <Table head={['Candidate', 'Role', 'Account', 'State', 'Report', 'Integrity', 'Invited', 'Completed']}>
          {shown.map((r) => (
            <tr key={r.id}>
              <Td>{r.candidate}<div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>stage: {r.stage}{r.attempt > 1 ? ` · attempt ${r.attempt}` : ''}</div></Td>
              <Td>{r.role}</Td>
              <Td>{r.account}</Td>
              <Td><StatusBadge status={r.state} />{r.ended && r.ended !== 'COMPLETED' && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 2 }}>{r.ended.toLowerCase().replace(/_/g, ' ')}</div>}</Td>
              <Td>
                {r.report ? <span><strong style={{ color: 'var(--lv-text)' }}>{r.report.score}</strong> <Pill tone={r.report.recommendation === 'no' ? 'danger' : r.report.recommendation === 'maybe' ? 'warning' : 'success'}>{REC[r.report.recommendation] ?? r.report.recommendation}</Pill></span>
                  : r.status === 'completed' ? <span title={r.reportError ?? undefined}><StatusBadge status={r.reportStatus === 'failed' ? 'failed' : r.reportStatus ?? 'pending'} /></span> : <span style={{ color: 'var(--lv-text-subtle)' }}>—</span>}
              </Td>
              <Td numeric>{r.integrityEvents ? <span title="Integrity events on the current attempt (review only)">{r.integrityEvents}</span> : '—'}</Td>
              <Td>{ago(r.createdAt)}</Td>
              <Td>{r.completedAt ? ago(r.completedAt) : '—'}</Td>
            </tr>
          ))}
          {rows && shown.length === 0 && <tr><Td colSpan={8}><Empty>No sessions match these filters.</Empty></Td></tr>}
        </Table>
      </Card>
    </Shell>
  )
}
