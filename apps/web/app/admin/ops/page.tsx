'use client'

import { useCallback, useEffect, useState } from 'react'
import { Shell, SectionTitle, Card, Table, Td, StatusBadge, Empty, ago } from '../ui'
import { Alert, Button } from '@/components/screen/ui'
import { PRODUCTS } from '@/config/site'

interface ScreenRow { id: string; candidate: string; role: string; account: string; completedAt: string | null; ended: string | null; status: string; error: string | null; attempts: number; updatedAt: string | null }
interface SolveRow { id: string; candidate: string; role: string; submittedAt: string | null; status: string; error: string | null; attempts: number }

export default function AdminOps() {
  const [d, setD] = useState<{ screen: ScreenRow[]; solve: SolveRow[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => fetch('/api/admin/ops', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { screen: [], solve: [] })).then(setD).catch(() => setD({ screen: [], solve: [] })), [])
  useEffect(() => { void load() }, [load])
  async function sweep() {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/admin/ops', { method: 'POST' }).then((x) => x.json()).catch(() => null)
    setMsg(r?.skipped ? 'A sweep is already running. Check back in a minute.' : `Sweep ran for ${r?.attempted?.length ?? 0} session(s). Reports take about a minute each.`)
    setBusy(false); void load()
  }
  return (
    <Shell title="Report health" subtitle="Completed sessions without a report — failed, or overdue by more than 15 minutes. Reports retry automatically with backoff; a sweep runs every couple of minutes."
      actions={<Button size="sm" variant="secondary" onClick={sweep} loading={busy}>Run {PRODUCTS.screen.name} report sweep now</Button>}>
      {msg && <Alert tone="info" style={{ marginBottom: 12 }}>{msg}</Alert>}
      <SectionTitle>{PRODUCTS.screen.name}</SectionTitle>
      <Card>
        <Table head={['Candidate', 'Role', 'Account', 'Completed', 'Report', 'Attempts', 'Last error']}>
          {(d?.screen ?? []).map((r) => (
            <tr key={r.id}>
              <Td>{r.candidate}{r.ended && r.ended !== 'COMPLETED' && <div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.ended.toLowerCase().replace(/_/g, ' ')}</div>}</Td>
              <Td>{r.role}</Td><Td>{r.account}</Td><Td>{ago(r.completedAt)}</Td>
              <Td><StatusBadge status={r.status} /></Td>
              <Td numeric>{r.attempts}</Td>
              <Td><span style={{ display: 'block', maxWidth: 380, fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.error ?? '—'}</span></Td>
            </tr>
          ))}
          {d && d.screen.length === 0 && <tr><Td colSpan={7}><Empty>Every completed {PRODUCTS.screen.name} session has a report.</Empty></Td></tr>}
        </Table>
      </Card>
      <SectionTitle>{PRODUCTS.takeHome.name}</SectionTitle>
      <Card>
        <Table head={['Candidate', 'Role', 'Submitted', 'Report', 'Attempts', 'Last error']}>
          {(d?.solve ?? []).map((r) => (
            <tr key={r.id}>
              <Td>{r.candidate}</Td><Td>{r.role}</Td><Td>{ago(r.submittedAt)}</Td>
              <Td><StatusBadge status={r.status} /></Td><Td numeric>{r.attempts}</Td>
              <Td><span style={{ display: 'block', maxWidth: 380, fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.error ?? '—'}</span></Td>
            </tr>
          ))}
          {d && d.solve.length === 0 && <tr><Td colSpan={6}><Empty>Every submitted {PRODUCTS.takeHome.name} take-home has a report.</Empty></Td></tr>}
        </Table>
      </Card>
    </Shell>
  )
}
