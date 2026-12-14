'use client'

import { useEffect, useState } from 'react'
import { Button, Alert } from '@/components/screen/ui'
import type { RoomClient } from '@/lib/screen/live/room-client'
import type { IdentityVerdict } from '@/lib/screen/live/types'
import { PRODUCTS } from '@/config/site'
import type { InterviewerData } from './LivePage'
import { muted } from './parts'

// ── Is this the same person? ───────────────────────────────────────────────
// Identity continuity across the funnel: the photo from Screen next to the one
// just taken. A person compares them. There is no automated matching, and no
// answer here ends or blocks the interview.

export function IdentityCheck({ token, verdict, onVerdict, size = 150 }: { token: string; verdict: string | null; onVerdict: (v: IdentityVerdict) => void; size?: number }) {
  const [gone, setGone] = useState<Record<string, boolean>>({})
  // Photos are fetched fresh each time the card opens (a retake replaces the old one).
  const [n] = useState(() => Date.now())
  const Photo = ({ which, label, none }: { which: 'screen' | 'checkin'; label: string; none: string }) => (
    <figure style={{ margin: 0, flex: 1, minWidth: 0 }}>
      <div style={{ height: size, borderRadius: 6, overflow: 'hidden', background: 'var(--lv-surface-sunken)', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontSize: 12, color: 'var(--lv-text-muted)', padding: gone[which] ? 10 : 0 }}>
        {gone[which] ? none
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={`/api/live/t/${token}/photo?which=${which}&v=${n}`} alt={label} onError={() => setGone((g) => ({ ...g, [which]: true }))} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
      </div>
      <figcaption style={{ fontSize: 12, color: 'var(--lv-text-muted)', marginTop: 4 }}>{label}</figcaption>
    </figure>
  )
  const choices: [IdentityVerdict, string][] = [['confirmed', 'Same person'], ['unsure', 'Not sure'], ['different', 'Different person']]
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 10 }}>
        <Photo which="screen" label={`At ${PRODUCTS.screen.name}`} none="No earlier photo on file. Check their ID or ask about their earlier stage." />
        <Photo which="checkin" label="Just now" none="They checked in without a camera." />
      </div>
      <div role="group" aria-label="Is this the same person?" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {choices.map(([k, l]) => <button key={k} type="button" aria-pressed={verdict === k} className={`lv-btn lv-btn--sm ${verdict === k ? 'lv-btn--primary' : 'lv-btn--secondary'}`} onClick={() => onVerdict(k)}>{l}</button>)}
      </div>
      {verdict === 'different' && <Alert tone="warning">The hiring team has been told. You can carry on, or politely pause and ask. Nothing is decided automatically.</Alert>}
    </div>
  )
}

export function AdmitCard({ token, view, room }: { token: string; view: InterviewerData; room: RoomClient }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verdict, setVerdict] = useState<string | null>(view.identity.verdict)
  useEffect(() => { document.title = `${view.candidate.name} is waiting`; return () => { document.title = PRODUCTS.liveInterview.name } }, [view.candidate.name])
  return (
    <div className="live-tile" style={{ borderRadius: 8, background: 'var(--lv-surface)', border: '1px solid var(--lv-border)', padding: 20, display: 'grid', alignContent: 'center', justifyItems: 'stretch', gap: 14, overflowY: 'auto' }}>
      <div style={{ maxWidth: 420, width: '100%', margin: '0 auto', display: 'grid', gap: 14 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{view.candidate.name} is waiting</h2>
          <p style={{ ...muted, marginTop: 4 }}>Is this the person who took the earlier stage?</p>
        </div>
        <IdentityCheck token={token} verdict={verdict} onVerdict={(v) => { setVerdict(v); void room.act('identity', { verdict: v }) }} />
        {error && <Alert tone="danger">{error}</Alert>}
        <Button loading={busy} onClick={async () => { setBusy(true); setError(await room.act('admit')); setBusy(false) }}>Let them in and start</Button>
        <p style={{ ...muted, fontSize: 12 }}>Recording and transcription start when you let them in. You can answer the identity question during the call.</p>
      </div>
    </div>
  )
}
