'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Code2, Circle, LogOut, Mic, MicOff, PenTool, PhoneOff, Video as VideoIcon, VideoOff, Users, WifiOff } from 'lucide-react'
import { Alert, Button, LoadingBlock, useConfirm } from '@/components/screen/ui'
import { CandidateShell } from '@/components/screen/candidate/CandidateShell'
import { ScreenLogo } from '@/components/screen/brand/ScreenLogo'
import { RoomClient, type RoomState } from '@/lib/screen/live/room-client'
import type { CandidateView } from '@/lib/screen/live/view'
import type { PeerView } from '@/lib/screen/live/peer'
import { Video } from './devices'
import { SharedSurface } from './SharedSurface'
import { CopilotPanel } from './CopilotPanel'
import { SecurityCode } from './SecurityCode'
import { AdmitCard } from './AdmitCard'
import type { InterviewerData } from './LivePage'
import { PRODUCTS } from '@/config/site'

// ── The interview room ─────────────────────────────────────────────────────
// Faces, the shared surface, and (for interviewers) a private panel. All call
// logic lives in RoomClient; this renders its state.

export function Room({ token, view, local, onLeave }: { token: string; view: CandidateView | InterviewerData; local: MediaStream | null; onLeave: () => void }) {
  const iv = view.role === 'interviewer' ? view as InterviewerData : null
  const make = useCallback(() => new RoomClient({
    token, role: view.role, meId: view.me.id, name: view.me.name, isLead: view.me.isLead, local, keyterms: view.keyterms,
    surface: view.surface, panel: iv?.panel, utterances: iv?.utterances, startedAt: view.startedAt, status: view.status,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one room per visit; props are its starting point
  }), [])
  const [room, setRoom] = useState<RoomClient | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const r = make()
    let off = false
    setRoom(r)
    // Next tick: a mount that is undone at once never joins (and never takes the seat).
    const t = setTimeout(() => { void r.start().then((e) => { if (e && !off) setError(e) }) }, 0)
    return () => { off = true; clearTimeout(t); void r.close() }
  }, [make])
  // The camera light goes off shortly after you really leave (a re-mount cancels it).
  const off = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (off.current) { clearTimeout(off.current); off.current = null }
    return () => { off.current = setTimeout(() => local?.getTracks().forEach((t) => t.stop()), 1500) }
  }, [local])
  if (error) return <CandidateShell brand={view.brand.color} agencyName={view.orgName} logo={view.brand.logo}><Alert tone="danger" title="We couldn't open the room" action={<Button size="sm" variant="secondary" onClick={onLeave}>Go back</Button>}>{error}</Alert></CandidateShell>
  if (!room) return <LoadingBlock label="Opening the room…" />
  return <RoomView key={room.sessionId} room={room} token={token} view={view} local={local} onLeave={onLeave} />
}

function RoomView({ room, token, view, local, onLeave }: { room: RoomClient; token: string; view: CandidateView | InterviewerData; local: MediaStream | null; onLeave: () => void }) {
  const s = useSyncExternalStore(room.subscribe, room.getState, room.getState)
  const isI = view.role === 'interviewer', iv = isI ? view as InterviewerData : null
  const [confirm, confirmEl] = useConfirm()
  const [busy, setBusy] = useState(false)
  useEffect(() => { room.leadHere = s.peers.some((p) => p.role === 'interviewer' && p.isLead) }, [s.peers, room])
  useEffect(() => { if (s.phase === 'closed') onLeave() }, [s.phase, onLeave])

  const surface = s.surface?.surface ?? 'none'
  const inCall = s.status === 'live' && s.admitted
  const others = s.peers
  const end = async () => {
    if (!(await confirm({ title: 'End the interview?', description: 'This ends it for everyone and opens your scorecard. If someone dropped off, they can rejoin with their link instead, so you don\'t need to end it.', confirmLabel: 'End interview', destructive: true }))) return
    setBusy(true); await room.act('end'); setBusy(false)
  }
  const withdraw = async () => {
    if (!(await confirm({ title: 'Withdraw your consent?', description: 'The interview stops now, and the recording and your photo are deleted. The hiring team will be told you withdrew.', confirmLabel: 'Withdraw and stop', destructive: true }))) return
    await room.act('withdraw')
  }
  const leave = async () => {
    if (inCall && !(await confirm({ title: isI ? 'Leave the room?' : 'Leave the interview?', description: 'The interview stays open. You can come back with the same link.', confirmLabel: 'Leave' }))) return
    await room.close(); onLeave()
  }

  if (s.phase === 'replaced') return <Elsewhere view={view} onLeave={onLeave} />
  const waiting = !isI && !s.admitted
  return (
    <div className="live-room" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--lv-bg)', overflow: 'hidden' }}>
      {confirmEl}
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '8px 16px', minHeight: 52, borderBottom: '1px solid var(--lv-border)', background: 'var(--lv-surface)' }}>
        {!isI && view.brand.logo
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={view.brand.logo} alt={view.orgName} height={26} style={{ objectFit: 'contain', maxWidth: 130 }} />
          : <ScreenLogo height={22} tone="dark" />}
        <div style={{ minWidth: 0, flex: 1, fontSize: 14, fontWeight: 600, color: 'var(--lv-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {isI ? iv!.candidate.name : view.positionTitle}<span style={{ fontWeight: 400, color: 'var(--lv-text-muted)' }}> · {isI ? view.positionTitle : view.company}</span>
        </div>
        {inCall && <SecurityCode room={room} s={s} />}
        {inCall && <Recording ok={!isI || s.transcriptOk} />}
        {inCall && <Clock room={room} startedAt={s.startedAt} minutes={view.durationMinutes} warn={isI} />}
      </header>
      <Banners s={s} isI={isI} />
      <div className="live-body" style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {waiting ? <Waiting view={view as CandidateView} local={local} cam={s.cam} /> : (
            <div className={`live-stage live-stage--${surface === 'none' ? 'faces' : 'work'}`} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: surface === 'none' ? 'column' : 'row', gap: 12, padding: 12 }}>
              <Faces others={others} local={local} me={view.me.name} cam={s.cam} mic={s.mic} strip={surface !== 'none'} waitingFor={isI ? (s.candidate?.waiting ? null : view.role === 'interviewer' ? iv!.candidate.name : null) : (view as CandidateView).interviewers[0] ?? 'your interviewer'}>
                {isI && s.candidate?.waiting && <AdmitCard token={token} view={iv!} room={room} />}
              </Faces>
              {surface !== 'none' && s.surface && <SharedSurface room={room} s={s.surface} epoch={s.codeEpoch} saved={s.saved} canWrite={!isI} executionAvailable={view.executionAvailable} />}
            </div>
          )}
          <Controls s={s} room={room} isI={isI} inCall={inCall} view={view} onEnd={end} onLeave={leave} onWithdraw={withdraw} busy={busy} hasMic={!!local?.getAudioTracks().length} hasCam={!!local?.getVideoTracks().length} />
        </main>
        {isI && <CopilotPanel room={room} s={s} view={iv!} token={token} />}
      </div>
      <style>{CSS}</style>
    </div>
  )
}

const CSS = `
.live-faces { display: grid; gap: 12px; flex: 1; min-height: 0; min-width: 0; }
.live-stage--work .live-faces { flex: 0 0 220px; grid-auto-rows: min-content; align-content: start; overflow-y: auto; }
.live-stage--work .live-tile { aspect-ratio: 16 / 10; }
@media (max-width: 1080px) { .live-panel { width: 320px !important; } .live-stage--work .live-faces { flex-basis: 160px; } }
@media (max-width: 820px) {
  .live-code-label { display: none; }
  .live-room { height: auto !important; min-height: 100dvh; overflow: visible !important; }
  .live-body { flex-direction: column !important; }
  .live-panel { width: 100% !important; border-left: none !important; border-top: 1px solid var(--lv-border); height: 75vh; }
  .live-stage--work { flex-direction: column !important; }
  .live-stage--work .live-faces { flex: none; grid-template-columns: 1fr 1fr !important; }
  .live-stage--faces { min-height: 62vh; }
  .live-stage--faces .live-faces { grid-template-columns: minmax(0, 1fr) !important; }
  .live-surface { min-height: 70vh; }
}
`

function Recording({ ok }: { ok: boolean }) {
  return (
    <span role="status" title={ok ? 'Audio is recorded and transcribed. Video is not recorded.' : 'Audio is still recorded, but the live transcript has paused.'} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: ok ? 'var(--lv-text-muted)' : 'var(--lv-warning)', whiteSpace: 'nowrap' }}>
      <Circle size={9} fill="currentColor" color={ok ? 'var(--lv-danger)' : 'var(--lv-warning)'} aria-hidden="true" />{ok ? 'Audio recorded' : 'Transcript paused'}
    </span>
  )
}

function Clock({ room, startedAt, minutes, warn }: { room: RoomClient; startedAt: string | null; minutes: number; warn: boolean }) {
  const [, tick] = useState(0)
  useEffect(() => { const iv = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(iv) }, [])
  const secs = startedAt ? Math.max(0, Math.round((room.now() - Date.parse(startedAt)) / 1000)) : 0
  const left = minutes * 60 - secs
  return <span aria-label="Time in the interview" style={{ fontFamily: 'var(--lv-font-mono)', fontSize: 13, fontWeight: 600, color: warn && left < 300 ? 'var(--lv-warning)' : 'var(--lv-text)', whiteSpace: 'nowrap' }}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}<span style={{ fontWeight: 400, color: 'var(--lv-text-muted)' }}> of {minutes} min</span></span>
}

/** Connection trouble in plain words, and what to do (usually nothing). */
function Banners({ s, isI }: { s: RoomState; isI: boolean }) {
  const [slow, setSlow] = useState(false)
  const stuck = s.peers.some((p) => p.state !== 'connected')
  useEffect(() => { if (!stuck) { setSlow(false); return } const t = setTimeout(() => setSlow(true), 15_000); return () => clearTimeout(t) }, [stuck])
  const text = !s.online ? 'Your connection dropped. Stay on this page; you\'ll be put straight back in, and your work is safe.'
    : s.call === 'reconnecting' ? 'The video dropped. Reconnecting now…'
    : slow ? (isI && s.relay && !s.relay.available ? `One of the networks is blocking a direct call${s.relay.problem ? ` and ${s.relay.problem.toLowerCase()}` : ', and no video relay is set up'}. Try another network or a phone hotspot.` : 'Still connecting the video. If it doesn\'t start, try another network or a phone hotspot.')
    : null
  if (!text) return null
  return <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px', fontSize: 13, background: 'var(--lv-warning-soft)', color: 'var(--lv-warning)', borderBottom: '1px solid var(--lv-warning-border)' }}><WifiOff size={15} aria-hidden="true" />{text}</div>
}

function Faces({ others, local, me, cam, mic, strip, waitingFor, children }: { others: PeerView[]; local: MediaStream | null; me: string; cam: boolean; mic: boolean; strip: boolean; waitingFor: string | null; children?: React.ReactNode }) {
  const n = others.length + (children || !others.length ? 1 : 0)
  const cols = strip ? 1 : n <= 1 ? 1 : 2
  const self = <Tile key="me" name={`${me} (you)`} stream={cam ? local : null} off={!cam || !local?.getVideoTracks().length} mirror muted micOff={!mic} keep={local} />
  return (
    <div className="live-faces" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, position: 'relative' }}>
      {children}
      {others.map((p) => <Tile key={p.sessionId} name={p.name} stream={p.stream} off={!p.stream?.getVideoTracks().length} state={p.state} />)}
      {!others.length && !children && <div className="live-tile" style={{ ...tile, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--lv-surface-sunken)', color: 'var(--lv-text-muted)', fontSize: 14, textAlign: 'center', padding: 16 }}>Waiting for {waitingFor ?? 'the others'} to join</div>}
      {strip ? self : <div style={{ position: 'absolute', right: 12, bottom: 12, width: 'min(220px, 30%)', aspectRatio: '16 / 10', boxShadow: 'var(--lv-shadow-md)', borderRadius: 8 }}>{self}</div>}
    </div>
  )
}
const tile: React.CSSProperties = { position: 'relative', borderRadius: 8, overflow: 'hidden', background: '#1B1B1F', minHeight: 0, height: '100%' }
function Tile({ name, stream, off, mirror, muted, micOff, state, keep }: { name: string; stream: MediaStream | null; off: boolean; mirror?: boolean; muted?: boolean; micOff?: boolean; state?: PeerView['state']; keep?: MediaStream | null }) {
  const initials = useMemo(() => name.replace(' (you)', '').split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join(''), [name])
  const src = stream ?? keep ?? null
  return (
    <div className="live-tile" style={tile}>
      {/* Stays mounted with the camera off: the same element carries the sound. */}
      <div style={{ position: 'absolute', inset: 0, opacity: off ? 0 : 1 }}>{src && <Video stream={src} mirror={mirror} muted={muted} label={name} />}</div>
      {off && <div aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#E4E4E7', fontSize: 28, fontWeight: 600 }}>{initials}</div>}
      <div style={{ position: 'absolute', left: 8, bottom: 8, display: 'inline-flex', alignItems: 'center', gap: 6, maxWidth: 'calc(100% - 16px)', padding: '3px 8px', borderRadius: 4, background: 'rgba(17,17,20,0.72)', color: '#fff', fontSize: 12 }}>
        {micOff && <MicOff size={12} aria-label="Microphone off" />}<span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      </div>
      {state && state !== 'connected' && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(17,17,20,0.55)', color: '#fff', fontSize: 13 }}>{state === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}</div>}
    </div>
  )
}

function Controls({ s, room, isI, inCall, view, onEnd, onLeave, onWithdraw, busy, hasMic, hasCam }: { s: RoomState; room: RoomClient; isI: boolean; inCall: boolean; view: CandidateView | InterviewerData; onEnd: () => void; onLeave: () => void; onWithdraw: () => void; busy: boolean; hasMic: boolean; hasCam: boolean }) {
  const surface = s.surface?.surface ?? 'none'
  const Pick = ({ k, icon, label }: { k: 'none' | 'code' | 'board'; icon: React.ReactNode; label: string }) => (
    <button type="button" className={`lv-btn lv-btn--sm ${surface === k ? 'lv-btn--secondary' : 'lv-btn--ghost'}`} aria-pressed={surface === k} onClick={() => void room.act('surface', { surface: k })}>{icon}{label}</button>
  )
  return (
    <div role="toolbar" aria-label="Call controls" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderTop: '1px solid var(--lv-border)', background: 'var(--lv-surface)', flexWrap: 'wrap' }}>
      <Button variant={s.mic ? 'secondary' : 'destructive'} iconOnly disabled={!hasMic} aria-label={s.mic ? 'Turn microphone off' : 'Turn microphone on'} title={s.mic ? 'Microphone on' : 'Microphone off'} onClick={() => room.toggle('mic')}>{s.mic ? <Mic size={17} /> : <MicOff size={17} />}</Button>
      <Button variant={s.cam ? 'secondary' : 'destructive'} iconOnly disabled={!hasCam} aria-label={s.cam ? 'Turn camera off' : 'Turn camera on'} title={s.cam ? 'Camera on' : 'Camera off'} onClick={() => room.toggle('cam')}>{s.cam ? <VideoIcon size={17} /> : <VideoOff size={17} />}</Button>
      {isI && (
        <div role="group" aria-label="What the candidate sees" style={{ display: 'flex', gap: 4, marginLeft: 8, paddingLeft: 12, borderLeft: '1px solid var(--lv-border)' }}>
          <Pick k="none" icon={<Users size={14} aria-hidden="true" />} label="Talk" />
          <Pick k="code" icon={<Code2 size={14} aria-hidden="true" />} label="Code" />
          <Pick k="board" icon={<PenTool size={14} aria-hidden="true" />} label="Whiteboard" />
        </div>
      )}
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
        {!isI && <Button variant="tertiary" size="sm" onClick={onWithdraw}>Withdraw consent</Button>}
        <Button variant="secondary" leftIcon={<LogOut size={15} aria-hidden="true" />} onClick={onLeave}>Leave</Button>
        {isI && inCall && view.role === 'interviewer' && <Button variant="destructive" leftIcon={<PhoneOff size={15} aria-hidden="true" />} loading={busy} onClick={onEnd}>End interview</Button>}
      </span>
    </div>
  )
}

function Waiting({ view, local, cam }: { view: CandidateView; local: MediaStream | null; cam: boolean }) {
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24, textAlign: 'center' }}>
      <div style={{ width: 'min(440px, 90%)', aspectRatio: '16 / 10', borderRadius: 8, overflow: 'hidden', background: '#1B1B1F' }}>{cam && local?.getVideoTracks().length ? <Video stream={local} mirror muted label="Your camera" /> : null}</div>
      <div role="status">
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>You&apos;re in the waiting room</h1>
        <p style={{ fontSize: 14, color: 'var(--lv-text-body)', margin: '8px 0 0', maxWidth: '52ch', lineHeight: 1.6 }}>{view.interviewers[0] ?? 'Your interviewer'} will let you in. Nothing is recorded yet. Keep this page open.</p>
      </div>
    </div>
  )
}

function Elsewhere({ view, onLeave }: { view: CandidateView | InterviewerData; onLeave: () => void }) {
  return (
    <CandidateShell brand={view.brand.color} agencyName={view.orgName} logo={view.brand.logo}>
      <Alert tone="info" title={`Your ${PRODUCTS.liveInterview.name.toLowerCase()} is open somewhere else`} action={<Button size="sm" onClick={onLeave}>Use this window</Button>}>This link was opened in another tab or on another device, so this window stepped back.</Alert>
    </CandidateShell>
  )
}
