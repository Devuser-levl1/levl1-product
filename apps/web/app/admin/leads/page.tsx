'use client'

import { useEffect, useState } from 'react'
import { Shell, Card, Table, Td, Pill, Empty, ago } from '../ui'
import { Tabs } from '@/components/screen/ui'

interface Demo { id: string; name: string; email: string; product: string; role: string; marketingConsent: boolean; at: string }
interface Req { id: string; name: string; email: string; company: string | null; role: string | null; teamSize: string | null; message: string | null; at: string }

export default function AdminLeads() {
  const [tab, setTab] = useState<'demo' | 'requests'>('requests')
  const [d, setD] = useState<{ demo: Demo[]; requests: Req[] } | null>(null)
  useEffect(() => { fetch('/api/admin/leads', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { demo: [], requests: [] })).then(setD).catch(() => setD({ demo: [], requests: [] })) }, [])
  return (
    <Shell title="Leads" subtitle="People who asked to talk to us, and prospects who tried a live demo."
      actions={<a className="lv-btn lv-btn--secondary lv-btn--sm" href={`/api/admin/leads?format=csv&kind=${tab}`}>Export CSV</a>}>
      <div style={{ marginBottom: 12 }}>
        <Tabs label="Lead type" value={tab} onChange={(k) => setTab(k as 'demo' | 'requests')}
          items={[{ key: 'requests', label: 'Talk to us', count: d?.requests.length }, { key: 'demo', label: 'Tried a demo', count: d?.demo.length }]} />
      </div>
      {tab === 'requests' ? (
        <Card>
          <Table head={['Name', 'Email', 'Company', 'Role', 'Team', 'Message', 'Received']}>
            {(d?.requests ?? []).map((r) => (
              <tr key={r.id}>
                <Td>{r.name}</Td>
                <Td><a href={`mailto:${r.email}`}>{r.email}</a></Td>
                <Td>{r.company ?? '—'}</Td>
                <Td>{r.role ?? '—'}</Td>
                <Td>{r.teamSize ?? '—'}</Td>
                <Td><span style={{ display: 'block', maxWidth: 360, whiteSpace: 'pre-wrap' }}>{r.message ?? '—'}</span></Td>
                <Td>{ago(r.at)}</Td>
              </tr>
            ))}
            {d && d.requests.length === 0 && <tr><Td colSpan={7}><Empty>No requests yet. They come from the &ldquo;Talk to us&rdquo; and early-access forms.</Empty></Td></tr>}
          </Table>
        </Card>
      ) : (
        <Card>
          <Table head={['Name', 'Work email', 'Product', 'Role tried', 'Marketing consent', 'When']}>
            {(d?.demo ?? []).map((l) => (
              <tr key={l.id}>
                <Td>{l.name}</Td>
                <Td><a href={`mailto:${l.email}`}>{l.email}</a></Td>
                <Td><Pill tone="brand">{l.product}</Pill></Td>
                <Td>{l.role}</Td>
                <Td>{l.marketingConsent ? <Pill tone="success">Opted in</Pill> : <span style={{ color: 'var(--lv-text-subtle)' }}>No</span>}</Td>
                <Td>{ago(l.at)}</Td>
              </tr>
            ))}
            {d && d.demo.length === 0 && <tr><Td colSpan={6}><Empty>No demo leads yet.</Empty></Td></tr>}
          </Table>
        </Card>
      )}
    </Shell>
  )
}
