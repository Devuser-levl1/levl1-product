'use client'

import { useEffect, useState } from 'react'
import { Shell, Card, Table, Td, StatusBadge, Empty, ago } from '../ui'
import { Tabs } from '@/components/screen/ui'

interface Ticket { id: string; number: number; type: string; subject: string; description: string; email: string; status: string; at: string }
interface Fb { id: string; rating: number; comment: string | null; page: string; at: string }

export default function AdminSupport() {
  const [tab, setTab] = useState<'tickets' | 'feedback'>('tickets')
  const [d, setD] = useState<{ tickets: Ticket[]; feedback: Fb[] } | null>(null)
  useEffect(() => { fetch('/api/admin/support', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { tickets: [], feedback: [] })).then(setD).catch(() => setD({ tickets: [], feedback: [] })) }, [])
  return (
    <Shell title="Support inbox" subtitle="Support tickets and in-app feedback from customers (read-only).">
      <div style={{ marginBottom: 12 }}>
        <Tabs label="Inbox" value={tab} onChange={(k) => setTab(k as 'tickets' | 'feedback')}
          items={[{ key: 'tickets', label: 'Tickets', count: d?.tickets.length }, { key: 'feedback', label: 'Feedback', count: d?.feedback.length }]} />
      </div>
      {tab === 'tickets' ? (
        <Card>
          <Table head={['#', 'Subject', 'Type', 'From', 'Status', 'Received']}>
            {(d?.tickets ?? []).map((t) => (
              <tr key={t.id}>
                <Td numeric>{t.number}</Td>
                <Td><strong style={{ color: 'var(--lv-text)', fontWeight: 600 }}>{t.subject}</strong><div style={{ fontSize: 12, color: 'var(--lv-text-muted)', maxWidth: 480, whiteSpace: 'pre-wrap' }}>{t.description.slice(0, 400)}</div></Td>
                <Td>{t.type}</Td>
                <Td><a href={`mailto:${t.email}`}>{t.email}</a></Td>
                <Td><StatusBadge status={t.status} /></Td>
                <Td>{ago(t.at)}</Td>
              </tr>
            ))}
            {d && d.tickets.length === 0 && <tr><Td colSpan={6}><Empty>No support tickets.</Empty></Td></tr>}
          </Table>
        </Card>
      ) : (
        <Card>
          <Table head={['Rating', 'Comment', 'Page', 'When']}>
            {(d?.feedback ?? []).map((f) => (
              <tr key={f.id}><Td numeric>{f.rating} / 5</Td><Td>{f.comment ?? '—'}</Td><Td>{f.page}</Td><Td>{ago(f.at)}</Td></tr>
            ))}
            {d && d.feedback.length === 0 && <tr><Td colSpan={4}><Empty>No feedback yet.</Empty></Td></tr>}
          </Table>
        </Card>
      )}
    </Shell>
  )
}
