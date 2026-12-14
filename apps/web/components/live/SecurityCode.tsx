'use client'

import { useState } from 'react'
import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react'
import { ActionBar, Alert, Button, Modal } from '@/components/screen/ui'
import type { RoomClient, RoomState } from '@/lib/screen/live/room-client'

// ── Security code ──────────────────────────────────────────────────────────
// Both people see the same six digits only if nobody sits between them
// (lib/screen/live/safety-code.ts). Optional, never blocks the call. It covers
// the live call, and says so: the recording and transcript are separate.

export function SecurityCode({ room, s }: { room: RoomClient; s: RoomState }) {
  const [open, setOpen] = useState(false)
  const people = s.peers.filter((p) => p.state === 'connected')
  // An answer counts only for the code it was given for: a changed code is unchecked again.
  const answer = (p: { sessionId: string; code: string | null }) => { const a = s.codes[p.sessionId]; return a && a.code === p.code ? a.ok : null }
  if (!people.some((p) => p.code)) return null
  const bad = people.some((p) => answer(p) === false), good = people.every((p) => answer(p) === true)
  const Icon = bad ? ShieldAlert : good ? ShieldCheck : Lock
  return (
    <>
      <button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => setOpen(true)} aria-label={bad ? 'Security code does not match' : good ? 'Security code checked' : 'Check the security code'}
        style={{ color: bad ? 'var(--lv-danger)' : good ? 'var(--lv-success)' : 'var(--lv-text-muted)', whiteSpace: 'nowrap' }}>
        <Icon size={14} aria-hidden="true" /><span className="live-code-label">{bad ? 'Code doesn\'t match' : good ? 'Code checked' : 'Security code'}</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Check nobody is listening in" description="Read your code aloud. If the other person sees the same six digits, nobody is sitting between you on the live call."
        footer={<ActionBar><Button variant="secondary" onClick={() => setOpen(false)}>Close</Button></ActionBar>}>
        <div style={{ display: 'grid', gap: 18 }}>
          {people.map((p) => {
            const a = answer(p)
            return (
              <div key={p.sessionId} style={{ display: 'grid', gap: 10 }}>
                <div style={{ fontSize: 13, color: 'var(--lv-text-muted)' }}>With {p.name}</div>
                {p.code ? <>
                  <div aria-label={`Code with ${p.name}: ${p.code.replace(' ', '').split('').join(' ')}`} style={{ fontFamily: 'var(--lv-font-mono)', fontSize: 34, fontWeight: 600, letterSpacing: '0.06em', color: 'var(--lv-text)' }}>{p.code}</div>
                  <div role="group" aria-label={`Does the code match ${p.name}'s?`} style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" aria-pressed={a === true} className={`lv-btn lv-btn--sm ${a === true ? 'lv-btn--primary' : 'lv-btn--secondary'}`} onClick={() => room.checkCode(p.sessionId, true)}>It matches</button>
                    <button type="button" aria-pressed={a === false} className={`lv-btn lv-btn--sm ${a === false ? 'lv-btn--destructive' : 'lv-btn--secondary'}`} onClick={() => room.checkCode(p.sessionId, false)}>It doesn&apos;t match</button>
                  </div>
                  {a === false && <Alert tone="danger" title="Don't share anything private on this call">Check that you are both looking at the code now, since it can change when someone rejoins. If it still differs, leave, switch networks and open your links again.</Alert>}
                </> : <p style={{ margin: 0, fontSize: 13, color: 'var(--lv-text-muted)' }}>No code yet. If this stays, ask {p.name} to reload the page.</p>}
              </div>
            )
          })}
          <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: 'var(--lv-text-muted)' }}>The code covers the live video and sound between your browsers. The audio recording, transcript and saved work are stored by Levl1, encrypted.</p>
        </div>
      </Modal>
    </>
  )
}
