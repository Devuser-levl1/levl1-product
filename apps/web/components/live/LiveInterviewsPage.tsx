'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserRound } from 'lucide-react'
import { Alert, Badge, Button, EmptyState, Modal, Page, PageHeader, Select, Table, TabPanel, Tabs, useConfirm, type Column, type Tone } from '@/components/screen/ui'
import { ClientFilter } from '@/components/clients/ClientFilter'
import { useClients } from '@/hooks/useClients'
import { CLIENT_NONE } from '@/store/appStore'
import { LIVE_STATUS_LABEL } from '@/lib/screen/live/types'
import type { PanelResult } from '@/lib/screen/live/scorecard'
import { PRODUCTS } from '@/config/site'
import { RecBadge } from './parts'
import { LinkList, ScheduleModal, type Person, type ScheduleTarget } from './ScheduleModal'
import { InsightsPanel } from './InsightsPanel'

// ── Interview (sidebar) — human-led interviews + how they're going ─────────

interface Row {
  id: string; status: string; endReason: string | null; round: number; scheduledAt: string; durationMinutes: number; changeRequest: { note: string } | null; isDemo: boolean
  candidate: { id: string; name: string; email: string }; position: { id: string; title: string; company: string }
  interviewers: { id: string; name: string; email: string; isLead: boolean }[]; candidateParticipantId: string | null; result: PanelResult; flagged: boolean
}
const TONE: Record<string, Tone> = { scheduled: 'neutral', live: 'brand', completed: 'success', cancelled: 'neutral', no_show: 'danger' }
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function LiveInterviewsPage() {
  const router = useRouter()
  const { filter: client } = useClients()
  const [tab, setTab] = useState<'list' | 'insights'>('list')
  const [data, setData] = useState<{ interviews: Row[]; people: Person[]; canEdit: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState('open')
  const [move, setMove] = useState<ScheduleTarget | null>(null)
  const [links, setLinks] = useState<{ id: string; role: string; name: string; url: string | null }[] | null>(null)
  const [confirm, confirmEl] = useConfirm()
  const q = client ? `?clientId=${client === CLIENT_NONE ? 'none' : client}` : ''

  const load = useCallback(() => fetch(`/api/live/interviews${q}`, { cache: 'no-store' })
    .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error); setData(d); setError(null) })
    .catch((e) => setError(e instanceof Error && e.message ? e.message : 'We couldn\'t load interviews. Refresh to try again.')), [q])
  useEffect(() => { void load() }, [load])

  const act = async (id: string, body: Record<string, unknown>) => {
    const r = await fetch(`/api/live/interviews/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const j = await r?.json().catch(() => ({}))
    if (!r?.ok) setError(j?.error ?? 'That didn\'t work. Try again.')
    else { setError(null); if (j.links && body.action !== 'cancel') setLinks(j.links); await load() }
  }
  const rows = useMemo(() => {
    const all = data?.interviews ?? []
    const f = status === 'open' ? all.filter((r) => r.status === 'scheduled' || r.status === 'live' || (r.status === 'completed' && r.endReason !== 'consent_withdrawn' && r.result.submitted < r.result.expected)) : status === 'all' ? all : all.filter((r) => r.status === status)
    return status === 'open' ? [...f].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)) : f
  }, [data, status])

  const columns: Column<Row>[] = [
    { key: 'w', header: 'When', render: (r) => <div style={{ whiteSpace: 'nowrap' }}>{when(r.scheduledAt)}<div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.durationMinutes} min{r.round > 1 ? `, round ${r.round}` : ''}</div></div> },
    { key: 'c', header: 'Candidate', render: (r) => <div><div style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{r.candidate.name}</div><div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.position.title}, {r.position.company}</div></div> },
    { key: 'i', header: 'Interviewers', render: (r) => r.interviewers.map((i) => i.name).join(', ') },
    { key: 's', header: 'Status', render: (r) => (
      <div style={{ display: 'grid', gap: 3, justifyItems: 'start' }}>
        <Badge tone={TONE[r.status] ?? 'neutral'}>{r.endReason === 'consent_withdrawn' ? 'Consent withdrawn' : LIVE_STATUS_LABEL[r.status] ?? r.status}</Badge>
        {r.changeRequest && r.status === 'scheduled' && <span style={{ fontSize: 12, color: 'var(--lv-warning)' }}>Asked for another time</span>}
        {r.flagged && <span style={{ fontSize: 12, color: 'var(--lv-warning)' }}>Needs a look</span>}
      </div>) },
    { key: 'r', header: 'Result', render: (r) => r.status !== 'completed' ? <span style={{ color: 'var(--lv-text-muted)' }}>None yet</span> : (
      <div style={{ display: 'grid', gap: 3, justifyItems: 'start' }}>
        {r.result.split ? <Badge tone="warning">Panel disagrees</Badge> : <RecBadge rec={r.result.recommendation} />}
        {r.result.submitted < r.result.expected && <span style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{r.result.submitted} of {r.result.expected} scorecards in</span>}
      </div>) },
    { key: 'a', header: <span className="lv-sr-only">Actions</span>, render: (r) => !data?.canEdit ? null : (
      <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {['scheduled', 'cancelled', 'no_show'].includes(r.status) && <Button size="sm" variant="ghost" onClick={() => setMove({ candidateId: r.candidate.id, candidateName: r.candidate.name, existing: { id: r.id, scheduledAt: r.scheduledAt, durationMinutes: r.durationMinutes, interviewers: [...r.interviewers].sort((a, b) => Number(b.isLead) - Number(a.isLead)), changeNote: r.changeRequest?.note } })}>Move</Button>}
        {['scheduled', 'live'].includes(r.status) && <Button size="sm" variant="ghost" onClick={() => void act(r.id, { action: 'links' })}>Links</Button>}
        {['scheduled', 'live'].includes(r.status) && r.candidateParticipantId && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: `Send ${r.candidate.name} a new link?`, description: 'Their old link stops working straight away. Their email gets the new one.', confirmLabel: 'Send new link' })) void act(r.id, { action: 'resend', participantId: r.candidateParticipantId }) }}>Resend</Button>}
        {r.status === 'scheduled' && Date.parse(r.scheduledAt) < Date.now() - 10 * 60_000 && <Button size="sm" variant="ghost" onClick={() => void act(r.id, { action: 'no_show' })}>No-show</Button>}
        {r.status === 'scheduled' && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: 'Cancel this interview?', description: 'Everyone gets an email and their calendars are updated. You can give it a new time later.', confirmLabel: 'Cancel interview', cancelLabel: 'Keep it', destructive: true })) void act(r.id, { action: 'cancel' }) }}>Cancel</Button>}
      </div>) },
  ]

  return (
    <Page>
      {confirmEl}
      <PageHeader eyebrow={`Stage ${PRODUCTS.liveInterview.stage}`} title={PRODUCTS.liveInterview.name} description="Your interviewers talk to the candidate; the AI prepares questions, takes notes and checks what's left to cover. Schedule from a position's Funnel tab."
        actions={<><ClientFilter />{tab === 'list' && <Select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}><option value="open">Needs attention</option><option value="all">All</option><option value="scheduled">Scheduled</option><option value="completed">Completed</option><option value="no_show">No-shows</option><option value="cancelled">Cancelled</option></Select>}</>} />
      <Tabs label="Interview sections" idPrefix="live" value={tab} onChange={setTab} items={[{ key: 'list', label: 'Interviews' }, { key: 'insights', label: 'Insights' }]} />
      <div style={{ height: 16 }} />
      {error && <Alert tone="danger" style={{ marginBottom: 16 }}>{error}</Alert>}
      <TabPanel tabKey={tab} idPrefix="live">
        {tab === 'insights' ? <InsightsPanel clientId={client === CLIENT_NONE ? 'none' : client} />
          : <Table<Row> caption="Human-led interviews" columns={columns} rows={rows} rowKey={(r) => r.id} loading={!data && !error} onRowClick={(r) => router.push(`/live/review/${r.id}`)}
              empty={<EmptyState icon={<UserRound size={22} />} title={data?.interviews.length ? 'Nothing needs you right now' : 'No interviews yet'} description={data?.interviews.length ? 'Switch to All to see past interviews.' : 'Open a position, go to its Funnel tab, and schedule an interview for a candidate who is ready.'} />} />}
      </TabPanel>
      {move && <ScheduleModal target={move} people={data?.people ?? []} onClose={() => setMove(null)} onDone={() => void load()} />}
      {links && <Modal open onClose={() => setLinks(null)} title="Interview links" description="Each link belongs to one person. Anyone holding it can join as them."><LinkList links={links} /></Modal>}
    </Page>
  )
}
