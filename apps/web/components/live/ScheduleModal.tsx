'use client'

import { useEffect, useMemo, useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { ActionBar, Alert, Button, Checkbox, Field, Input, Modal, Select } from '@/components/screen/ui'
import { DURATIONS, MAX_INTERVIEWERS } from '@/lib/screen/live/types'

// ── Schedule / move a human-led interview ──────────────────────────────────

export interface Person { name: string; email: string }
export interface ScheduleTarget { candidateId: string; candidateName: string; existing?: { id: string; scheduledAt: string; durationMinutes: number; interviewers: Person[]; changeNote?: string | null } }
interface SentLink { id: string; role: string; name: string; emailed: boolean; url: string | null }

const pad = (n: number) => String(n).padStart(2, '0')
const local = (d: Date) => ({ date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` })
const tomorrow = () => { const d = new Date(Date.now() + 86_400_000); d.setHours(11, 0, 0, 0); return d }

export function ScheduleModal({ target, people, onClose, onDone }: { target: ScheduleTarget; people: Person[]; onClose: () => void; onDone: () => void }) {
  const ex = target.existing
  const start = useMemo(() => local(ex && Date.parse(ex.scheduledAt) > Date.now() ? new Date(ex.scheduledAt) : tomorrow()), [ex])
  const [date, setDate] = useState(start.date), [time, setTime] = useState(start.time)
  const [minutes, setMinutes] = useState(ex?.durationMinutes ?? 45)
  const [who, setWho] = useState<Person[]>(ex?.interviewers.length ? ex.interviewers : [{ name: '', email: '' }])
  const [mail, setMail] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clash, setClash] = useState<{ name: string; with: string; at: string }[] | null>(null)
  const [links, setLinks] = useState<SentLink[] | null>(null)
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  useEffect(() => { setClash(null) }, [date, time, minutes, who])

  const save = async (allowConflict: boolean) => {
    setBusy(true); setError(null)
    const startsAt = new Date(`${date}T${time}`)
    if (isNaN(+startsAt)) { setError('Pick a date and time.'); setBusy(false); return }
    try {
      const r = await fetch(ex ? `/api/live/interviews/${ex.id}` : '/api/live/interviews', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(ex ? { action: 'reschedule' } : { candidateId: target.candidateId, sendEmail: mail }), startsAt: startsAt.toISOString(), minutes, interviewers: who.filter((p) => p.email.trim()), allowConflict }),
      })
      const j = await r.json().catch(() => ({}))
      if (r.status === 409 && j.conflicts) setClash(j.conflicts)
      else if (!r.ok) setError(j.error ?? 'That didn\'t work. Try again.')
      else { setLinks(j.links); onDone() }
    } catch { setError('We couldn\'t reach Levl1. Check your connection.') }
    setBusy(false)
  }

  if (links) return (
    <Modal open onClose={onClose} title={ex ? 'New time sent' : 'Interview scheduled'} description="Everyone has their own link. Don't share one person's link with another." footer={<ActionBar><Button onClick={onClose}>Done</Button></ActionBar>}>
      <LinkList links={links} />
    </Modal>
  )
  return (
    <Modal open onClose={onClose} title={ex ? `Move the interview with ${target.candidateName}` : `Schedule an interview with ${target.candidateName}`}
      footer={<ActionBar><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => save(!!clash)}>{clash ? 'Book anyway' : ex ? 'Save new time' : 'Schedule'}</Button></ActionBar>}>
      <div style={{ display: 'grid', gap: 16 }}>
        {ex?.changeNote && <Alert tone="info" title={`${target.candidateName} asked for another time`}>“{ex.changeNote}”</Alert>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
          <Field label="Date"><Input type="date" value={date} min={local(new Date()).date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Time" hint={tz.replace(/_/g, ' ')}><Input type="time" value={time} step={300} onChange={(e) => setTime(e.target.value)} /></Field>
          <Field label="Length"><Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{DURATIONS.map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select></Field>
        </div>
        <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
          <legend className="lv-label" style={{ padding: 0, marginBottom: 6 }}>Interviewers</legend>
          <p className="lv-hint" style={{ margin: '0 0 4px' }}>They don&apos;t need a Levl1 account. The first person leads; each writes their own scorecard.</p>
          {who.map((p, i) => (
            <div key={i} style={{ display: 'flex', gap: 8 }}>
              <Input aria-label={`Interviewer ${i + 1} name`} placeholder="Name" value={p.name} onChange={(e) => setWho((w) => w.map((x, n) => (n === i ? { ...x, name: e.target.value } : x)))} />
              <Input aria-label={`Interviewer ${i + 1} email`} type="email" list="live-people" placeholder="name@company.com" value={p.email}
                onChange={(e) => { const hit = people.find((x) => x.email === e.target.value.toLowerCase()); setWho((w) => w.map((x, n) => (n === i ? { name: x.name || hit?.name || '', email: e.target.value } : x))) }} />
              {who.length > 1 && <Button variant="ghost" iconOnly aria-label={`Remove interviewer ${i + 1}`} onClick={() => setWho((w) => w.filter((_, n) => n !== i))}><Trash2 size={15} /></Button>}
            </div>
          ))}
          <datalist id="live-people">{people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</datalist>
          {who.length < MAX_INTERVIEWERS && <div style={{ marginLeft: -8 }}><Button variant="tertiary" size="sm" leftIcon={<Plus size={14} />} onClick={() => setWho((w) => [...w, { name: '', email: '' }])}>Add another interviewer</Button></div>}
        </fieldset>
        {!ex && <Checkbox checked={mail} onChange={setMail} description="With a calendar invite and reminders. Otherwise you'll get links to copy.">Email everyone their link</Checkbox>}
        {clash && <Alert tone="warning" title="Already booked then">{clash.map((c) => `${c.name} is interviewing ${c.with} at ${new Date(c.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`).join('. ')}.</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Modal>
  )
}

export function LinkList({ links }: { links: SentLink[] | { id: string; role: string; name: string; url: string | null }[] }) {
  const [copied, setCopied] = useState<string | null>(null)
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {links.map((l) => (
        <li key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 14 }}>
          <span style={{ flex: 1, minWidth: 0 }}>{l.name}<span style={{ color: 'var(--lv-text-muted)' }}> · {l.role}{'emailed' in l ? (l.emailed ? ', emailed' : ', not emailed') : ''}</span></span>
          {l.url && <Button size="sm" variant="secondary" leftIcon={<Copy size={13} />} onClick={() => { void navigator.clipboard?.writeText(l.url!).then(() => setCopied(l.id)).catch(() => {}) }}>{copied === l.id ? 'Copied' : 'Copy link'}</Button>}
        </li>
      ))}
    </ul>
  )
}
