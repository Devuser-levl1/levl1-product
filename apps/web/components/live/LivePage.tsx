'use client'

import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, CheckCircle2, Laptop, MessagesSquare } from 'lucide-react'
import { Alert, Button, Field, Input, LoadingBlock, Textarea } from '@/components/screen/ui'
import { BrandButton, CandidateShell } from '@/components/screen/candidate/CandidateShell'
import { ConsentCheckbox } from '@/components/interviews/ConsentCheckbox'
import type { CandidateView, InterviewerView, UtteranceView } from '@/lib/screen/live/view'
import { LiveNotice } from './LiveNotice'
import { DeviceCheck, grabPhoto, useDevices } from './devices'
import { Room } from './Room'
import { InterviewerPrep } from './InterviewerPrep'
import { Writeup } from './Writeup'
import { PRODUCTS } from '@/config/site'

// ── /live/[token] — one link, the right screen for who you are and when ────
// Candidate:   notice + consent → camera check + name → waiting room → interview → thanks
// Interviewer: prep (résumé questions) → room → scorecard

export type InterviewerData = InterviewerView & { utterances: UtteranceView[] }
type View = CandidateView | InterviewerData

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

export function LivePage({ token }: { token: string }) {
  const [v, setV] = useState<View | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [room, setRoom] = useState<MediaStream | null | undefined>(undefined)   // undefined = not in the room

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/live/t/${token}`, { cache: 'no-store' })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setError(d.error ?? 'This link is not valid.'); return }
      setError(null); setV(d as View)
    } catch { setError('We couldn\'t load this interview. Check your connection and refresh the page.') }
  }, [token])
  useEffect(() => { void load() }, [load])

  const leave = useCallback(() => { setRoom(undefined); void load() }, [load])

  if (!v) return (
    <CandidateShell brand="#4F46E5" agencyName={PRODUCTS.liveInterview.name} logo={null}>
      {error ? <Alert tone="danger" title="We couldn't open this interview">{error}</Alert> : <LoadingBlock label="Opening your interview…" />}
    </CandidateShell>
  )
  if (room !== undefined) return <Room token={token} view={v} local={room} onLeave={leave} />
  if (v.role === 'interviewer') return v.status === 'completed'
    ? <Writeup token={token} view={v} reload={load} />
    : <InterviewerPrep token={token} view={v} reload={load} onEnter={setRoom} />
  return <CandidateLobby token={token} v={v} reload={load} onEnter={setRoom} />
}

/* ── candidate, before and after ─────────────────────────────────────────── */

function CandidateLobby({ token, v, reload, onEnter }: { token: string; v: CandidateView; reload: () => Promise<void>; onEnter: (s: MediaStream | null) => void }) {
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const open = v.status === 'scheduled' || v.status === 'live'
  const step = !open ? 'closed' : !v.consentGiven ? 'notice' : 'check'
  const d = useDevices(step === 'check')

  const post = async (body: Record<string, unknown>) => {
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/live/t/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setError(j.error ?? 'That didn\'t work. Please try again.'); return false }
      return true
    } catch { setError('We couldn\'t reach Levl1. Check your connection and try again.'); return false } finally { setBusy(false) }
  }
  const enter = async () => {
    if (!v.checkedIn) {
      setBusy(true)
      const photo = await grabPhoto(d.stream)
      if (!(await post({ action: 'checkin', name: name.trim(), ...(photo ? { photo } : {}) }))) return
    }
    onEnter(d.release())
  }

  return (
    <CandidateShell brand={v.brand.color} agencyName={v.orgName} logo={v.brand.logo} width={680}>
      <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: 0 }}>{v.positionTitle} at {v.company}</p>
      {step === 'notice' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: '4px 0 0', color: 'var(--lv-text)' }}>Hi {v.firstName}, here&apos;s what to expect</h1>
          <div style={{ display: 'grid', gap: 10, fontSize: 14, lineHeight: 1.55, color: 'var(--lv-text-body)' }}>
            <Row icon={<CalendarClock size={16} aria-hidden="true" />}><strong>{when(v.scheduledAt)}</strong> in your local time, about {v.durationMinutes} minutes.</Row>
            <Row icon={<MessagesSquare size={16} aria-hidden="true" />}>A conversation with {v.interviewers.join(', ') || 'the hiring team'} about your experience and how you solve problems. You may write code or sketch a design together.</Row>
            <Row icon={<Laptop size={16} aria-hidden="true" />}>Use a laptop somewhere quiet, alone, with good light on your face. If your connection drops, open this link again and carry on where you left off.</Row>
          </div>
          <LiveNotice orgName={v.orgName} interviewers={v.interviewers} {...v.notice} />
          <ConsentCheckbox checked={agreed} onChange={setAgreed}>I agree to this interview being <strong>audio recorded and transcribed</strong>, to a <strong>check-in photo</strong> and to <strong>camera and window checks</strong>, used as described above.</ConsentCheckbox>
          {error && <Alert tone="danger">{error}</Alert>}
          <BrandButton brand={v.brand.color} disabled={!agreed} loading={busy} onClick={async () => { if (await post({ action: 'consent' })) await reload() }}>Continue</BrandButton>
          <ChangeTime token={token} v={v} reload={reload} />
        </div>
      )}
      {step === 'check' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 600, margin: '4px 0 6px', color: 'var(--lv-text)' }}>{v.checkedIn ? 'Rejoin your interview' : 'Check your camera and sound'}</h1>
            <p style={{ fontSize: 14, color: 'var(--lv-text-body)', margin: 0, lineHeight: 1.55 }}>{v.checkedIn ? 'Everything you did so far is saved.' : `Scheduled for ${when(v.scheduledAt)}. You can go in early and wait.`}</p>
          </div>
          <DeviceCheck d={d} />
          {!v.checkedIn && <Field label="Your full name" hint="As it appears on your application. A photo is taken when you go in."><Input value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} /></Field>}
          {error && <Alert tone="danger">{error}</Alert>}
          <BrandButton brand={v.brand.color} loading={busy} disabled={!d.ready || (!v.checkedIn && name.trim().length < 2)} onClick={enter}>{v.status === 'live' ? 'Go back in' : 'Go to the waiting room'}</BrandButton>
          {v.status === 'scheduled' && <ChangeTime token={token} v={v} reload={reload} />}
        </div>
      )}
      {step === 'closed' && (
        <div style={{ display: 'grid', gap: 10, textAlign: 'center', padding: '20px 0' }}>
          {v.status === 'completed' && <CheckCircle2 size={28} color="var(--lv-success)" style={{ margin: '0 auto' }} aria-hidden="true" />}
          <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{v.withdrawn ? 'You withdrew your consent' : v.status === 'completed' ? `Thank you, ${v.firstName}` : v.status === 'no_show' ? 'This interview time has passed' : 'This interview was cancelled'}</h1>
          <p style={{ fontSize: 14, color: 'var(--lv-text-body)', margin: 0, lineHeight: 1.6 }}>
            {v.withdrawn ? `The interview was stopped, and the recording and photo were deleted. Contact ${v.orgName} with any questions.`
              : v.status === 'completed' ? `Your interview for ${v.positionTitle} is finished and saved. ${v.orgName} will be in touch about next steps. You can close this page.`
              : `If you think this is a mistake, contact ${v.orgName}.`}
          </p>
        </div>
      )}
    </CandidateShell>
  )
}

const Row = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
  <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><span style={{ color: 'var(--lv-text-muted)', marginTop: 3, flexShrink: 0 }}>{icon}</span><span>{children}</span></div>
)

function ChangeTime({ token, v, reload }: { token: string; v: CandidateView; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | string>('idle')
  if (v.changeRequested) return <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: 0, textAlign: 'center' }}>You asked for another time. {v.orgName} will email you. Until then, this time still stands.</p>
  if (!v.canRequestChange) return null
  if (!open) return <div style={{ textAlign: 'center' }}><Button variant="tertiary" size="sm" onClick={() => setOpen(true)}>This time doesn&apos;t work for me</Button></div>
  return (
    <div style={{ display: 'grid', gap: 10, borderTop: '1px solid var(--lv-border)', paddingTop: 14 }}>
      <Field label="Which times would work?" error={state !== 'idle' && state !== 'busy' ? state : undefined}><Textarea rows={2} value={note} maxLength={500} placeholder="For example: Thursday after 4 pm, or any time on Friday" onChange={(e) => setNote(e.target.value)} /></Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>Keep this time</Button>
        <Button size="sm" loading={state === 'busy'} disabled={note.trim().length < 3} onClick={async () => {
          setState('busy')
          const r = await fetch(`/api/live/t/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'request_change', note }) }).catch(() => null)
          const j = await r?.json().catch(() => ({}))
          if (r?.ok) await reload(); else setState(j?.error ?? 'We couldn\'t send that. Please try again.')
        }}>Ask for another time</Button>
      </div>
    </div>
  )
}
