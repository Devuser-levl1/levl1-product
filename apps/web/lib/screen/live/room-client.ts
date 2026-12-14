import { IntegrityMonitorClient } from '@/lib/screen/integrity/client'
import { normalizeSpokenTech } from '@/lib/screen/tech-terms'
import { PeerMesh, type PeerState, type PeerView, type RoomMessage } from './peer'
import { SegmentRecorder, Transcriber, type Utterance } from './capture'
import type { PanelView, SurfaceView, UtteranceView } from './view'

// ── The interview room engine (browser) ────────────────────────────────────
// Owns the call for one person: check-in loop, WebRTC mesh, own-mic transcript
// and recording, shared surface, and (interviewers only) the private panel.
// React only renders `state`. Everything that matters is also on the server, so
// reloading the page or changing device resumes the same interview.

export interface RunResult { at: string; by: string; status: string; statusText: string; output: string; timeSec: number | null }
export interface RoomState {
  phase: 'joining' | 'in' | 'replaced' | 'closed'
  status: string; admitted: boolean; startedAt: string | null
  peers: PeerView[]
  call: PeerState | 'alone'
  online: boolean                    // is the server reachable?
  relay: { available: boolean; problem: string | null } | null   // interviewers only
  mic: boolean; cam: boolean
  transcriptOk: boolean
  candidate: { here: boolean; waiting: boolean; admitted: boolean; checkedIn: boolean } | null
  surface: SurfaceView | null
  codeEpoch: number                  // changes when the editor / board must reload its content
  saved: 'saved' | 'saving' | 'offline'
  panel: PanelView | null
  utterances: UtteranceView[]
  interim: { who: string; text: string } | null
  assist: 'idle' | 'thinking' | 'trouble'
  codes: Record<string, { code: string; ok: boolean }>   // what this person answered about each security code, by session
  nudges: { id: string; ids: string[]; type: string; label: string; detail: string | null; advice: string | null; at: string }[]
}

export interface RoomOptions {
  token: string; role: 'candidate' | 'interviewer'; meId: string; name: string; isLead: boolean
  local: MediaStream | null; keyterms: string[]
  surface: SurfaceView | null; panel?: PanelView | null; utterances?: UtteranceView[]
  startedAt: string | null; status: string
}

const newSession = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 24)
const PAUSE_MS = 2200   // the candidate has stopped talking for this long → look for a follow-up

export class RoomClient {
  state: RoomState
  readonly sessionId = newSession()
  private subs = new Set<() => void>()
  private mesh: PeerMesh | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private syncing = false
  private again = false
  private dead = false
  private afterSignal = 0
  private misses = 0
  private clock = 0
  private stt: Transcriber | null = null
  private rec: SegmentRecorder | null = null
  private monitor: IntegrityMonitorClient | null = null
  private say: Utterance[] = []
  private saying = false
  private work: { code?: string; language?: string; board?: string } | null = null
  private working = false
  private workTimer: ReturnType<typeof setTimeout> | null = null
  private assistTimer: ReturnType<typeof setTimeout> | null = null
  private seenNudges = new Set<string>()
  private relayTimer: ReturnType<typeof setInterval> | null = null

  constructor(private o: RoomOptions) {
    this.state = {
      phase: 'joining', status: o.status, admitted: o.role === 'interviewer', startedAt: o.startedAt, peers: [], call: 'alone', online: true, relay: null,
      mic: !!o.local?.getAudioTracks().length, cam: !!o.local?.getVideoTracks().length, transcriptOk: true, candidate: null,
      surface: o.surface, codeEpoch: 0, saved: 'saved', panel: o.panel ?? null, utterances: o.utterances ?? [], interim: null, assist: 'idle', codes: {}, nudges: [],
    }
    for (const e of o.panel?.integrity.events ?? []) this.seenNudges.add(e.id)   // don't replay old nudges after a reload
  }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  getState = () => this.state
  private set(p: Partial<RoomState>) { this.state = { ...this.state, ...p }; this.subs.forEach((f) => f()) }
  /** Server clock, so everyone's timer agrees. */
  now() { return Date.now() + this.clock }

  async post(action: string, body: Record<string, unknown> = {}, keepalive = false): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
    const r = await fetch(`/api/live/t/${this.o.token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, sessionId: this.sessionId, ...body }), keepalive })
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }
  }

  async start(): Promise<string | null> {
    let r: Awaited<ReturnType<RoomClient['post']>>
    try { r = await this.post('join') } catch { return 'We couldn\'t reach Levl1. Check your connection and try again.' }
    if (!r.ok) return String(r.data.error ?? 'We couldn\'t open the room.')
    if (this.dead) return null
    // One key for the whole visit, so a reconnect keeps the same security code.
    const certificate = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' } as EcKeyGenParams).catch(() => null)
    if (this.dead) return null
    this.mesh = new PeerMesh(this.sessionId, { ...(r.data.ice as RTCConfiguration), ...(certificate ? { certificates: [certificate] } : {}) }, {
      change: (peers) => this.set({ peers, call: this.mesh?.worst ?? 'alone' }),
      signal: () => this.soon(90),
      message: (from, m) => this.onMessage(from.role, from.name, m),
      open: () => { const s = this.state.surface; if (this.o.role === 'candidate' && s) { if (s.surface === 'code') this.mesh?.broadcast({ t: 'code', code: s.code, language: s.language }); if (s.surface === 'board' && s.board) this.mesh?.broadcast({ t: 'board', png: s.board }) } },
    })
    if (this.o.local) this.mesh.setLocal(this.o.local)
    if (this.o.role === 'interviewer') this.set({ relay: { available: r.data.relay === true, problem: (r.data.relayProblem as string | null) ?? null } })
    this.set({ phase: 'in' })
    window.addEventListener('online', this.back)
    document.addEventListener('visibilitychange', this.visible)
    window.addEventListener('pagehide', this.bye)
    this.relayTimer = setInterval(() => { const b = this.mesh?.takeRelayBytes() ?? 0; if (b > 1e5) void this.post('usage', { relayBytes: b }).catch(() => {}) }, 60_000)
    this.soon(0)
    return null
  }

  /* ── check-in loop ── */
  private soon(ms: number) { if (this.dead) return; if (this.syncing) { this.again = true; return } if (this.timer) clearTimeout(this.timer); this.timer = setTimeout(() => void this.sync(), ms) }
  private back = () => { this.mesh?.kick(); this.soon(0); this.flushSay(); this.flushWork() }
  private visible = () => { if (document.visibilityState === 'visible') this.back() }
  // Closing or reloading the tab: free the seat at once so the others see it quickly.
  private bye = () => { try { navigator.sendBeacon(`/api/live/t/${this.o.token}`, new Blob([JSON.stringify({ action: 'leave', sessionId: this.sessionId })], { type: 'application/json' })) } catch { /* presence times out by itself */ } }

  private async sync() {
    if (this.syncing || this.dead || !this.mesh) return
    this.syncing = true; this.again = false
    const signals = this.mesh.takeSignals()
    const s = this.state
    try {
      const t0 = Date.now()
      const r = await this.post('sync', {
        signals, afterSignal: this.afterSignal, connection: { state: this.mesh.worst, relay: s.peers.some((p) => p.relay) }, pushRev: s.surface?.pushRev ?? -1,
        ...(this.o.role === 'interviewer' ? { afterSeq: s.utterances[s.utterances.length - 1]?.seq ?? 0, surfaceRev: s.surface?.rev ?? -1, panelRev: s.panel?.rev ?? -1 } : {}),
      })
      if (this.dead) return
      if (r.status === 409 && r.data.replaced) { this.shutdown(); this.set({ phase: 'replaced' }); return }
      if (r.status === 404 || r.status === 410) { this.shutdown(); this.set({ phase: 'closed' }); return }
      if (!r.ok) throw new Error(String(r.status))
      this.misses = 0
      const d = r.data as unknown as SyncReply
      this.clock = Date.parse(d.now) - (t0 + Date.now()) / 2
      this.apply(d)
    } catch {
      this.mesh?.requeue(signals)
      if (++this.misses >= 2 && this.state.online) this.set({ online: false })
    } finally {
      this.syncing = false
      const busy = this.mesh?.hasSignals || this.again
      const settling = this.state.peers.some((p) => p.state !== 'connected')
      this.soon(this.misses ? Math.min(5000, 700 * this.misses) : busy ? 120 : settling ? 700 : this.state.admitted && this.state.peers.length ? 2000 : 1500)
    }
  }

  private apply(d: SyncReply) {
    const was = this.state, next: Partial<RoomState> = { online: true }
    if (d.status !== was.status) next.status = d.status
    if (d.startedAt !== was.startedAt) next.startedAt = d.startedAt
    if (d.admitted !== was.admitted) next.admitted = d.admitted
    if (d.candidate) next.candidate = d.candidate
    if (d.surface && (!was.surface || d.surface.pushRev > was.surface.pushRev || (this.o.role === 'interviewer' && d.surface.rev > was.surface.rev))) {
      // Candidate: only an interviewer's change arrives here, and it replaces what's on screen.
      next.surface = d.surface
      if (this.o.role === 'candidate') { this.work = null; next.codeEpoch = was.codeEpoch + 1; next.saved = 'saved' }
    }
    if (d.utterances?.length) {
      const have = new Set(was.utterances.map((u) => u.seq))
      const add = d.utterances.filter((u) => !have.has(u.seq))
      if (add.length) { next.utterances = [...was.utterances, ...add]; if (add.some((u) => u.speaker === 'candidate')) this.planAssist() }
    }
    if (d.panel) {
      next.panel = d.panel
      const fresh = d.panel.integrity.events.filter((e) => e.nudge && !e.reviewedBy && !this.seenNudges.has(e.id))
      d.panel.integrity.events.forEach((e) => this.seenNudges.add(e.id))
      if (fresh.length) next.nudges = [...fresh.map(({ id, ids, type, label, detail, advice, at }) => ({ id, ids, type, label, detail, advice, at })), ...was.nudges].slice(0, 4)
    }
    this.set(next)
    this.afterSignal = Math.max(this.afterSignal, ...d.signals.map((s) => s.id))
    this.mesh?.setPeers(d.peers)
    void (async () => { for (const s of d.signals) await this.mesh?.onSignal(s.from, s.payload) })()

    const live = this.state.status === 'live' && this.state.admitted
    if (live) this.capture()
    else if (this.stt || this.rec || this.monitor) void this.stopCapture()
    if (this.state.status !== 'scheduled' && this.state.status !== 'live') { void this.stopCapture().then(() => { this.shutdown(); this.set({ phase: 'closed' }) }); this.dead = true }
  }

  /* ── own mic: transcript + recording; candidate camera checks ── */
  private capture() {
    this.watch()
    const mic = this.o.local
    if (mic?.getAudioTracks().length && !this.stt) {
      this.stt = new Transcriber(mic, this.o.keyterms, {
        interim: (t) => { const text = t ? normalizeSpokenTech(t) : ''; this.mesh?.broadcast({ t: 'interim', text }, (p) => p.role === 'interviewer'); if (this.o.role === 'interviewer') this.set({ interim: text ? { who: 'You', text } : null }) },
        final: (u) => { this.say.push(u); void this.flushSay() },
        health: (ok) => { if (ok !== this.state.transcriptOk) { this.set({ transcriptOk: ok }); this.mesh?.broadcast({ t: 'stt', ok }, (p) => p.role === 'interviewer'); if (!ok) void this.post('usage', { problem: `transcription unavailable (${this.o.role})` }).catch(() => {}) } },
        usage: (audioSecs, model) => { void this.post('usage', { audioSecs, model }, true).catch(() => {}) },
      })
    }
    if (mic?.getAudioTracks().length && !this.rec && SegmentRecorder.supported) {
      this.rec = new SegmentRecorder(mic, async (s) => {
        const r = await fetch(`/api/live/t/${this.o.token}/recording?${new URLSearchParams({ id: s.id, startedAt: new Date(Date.parse(s.startedAt) + this.clock).toISOString(), ms: String(s.ms) })}`, { method: 'POST', headers: { 'Content-Type': s.blob.type }, body: s.blob })
        return r.ok ? 'ok' : r.status >= 500 ? 'retry' : 'drop'
      })
    }
  }
  /** Candidate only: the Screen camera checks, in the browser, on a private copy of their own preview. Only event metadata is sent. */
  private watch() {
    const cam = this.o.local?.getVideoTracks()[0]
    if (this.o.role !== 'candidate' || this.monitor || !this.o.local) return
    // Its own element: the visible tiles come and go as the layout changes.
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.setAttribute('aria-hidden', 'true')
    v.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none;left:0;bottom:0'
    if (cam) v.srcObject = new MediaStream([cam])
    document.body.appendChild(v)
    if (cam) void v.play().catch(() => {})
    this.monitorEl = v
    this.monitor = new IntegrityMonitorClient({ interviewId: 'live', video: v, endpoint: `/api/live/t/${this.o.token}/integrity` })
    void this.monitor.start()
  }
  private monitorEl: HTMLVideoElement | null = null
  private unwatch() { this.monitor?.stop(); this.monitor = null; this.monitorEl?.remove(); this.monitorEl = null }
  private async stopCapture() {
    const { stt, rec } = this
    this.stt = null; this.rec = null
    stt?.stop(); this.unwatch()
    await rec?.stop()
    if (this.say.length) await this.flushSay()
  }
  private async flushSay() {
    if (this.saying || !this.say.length) return
    this.saying = true
    const items = this.say.slice(0, 20)
    try {
      const r = await this.post('say', { items: items.map((u) => ({ ...u, startedAt: new Date(Date.parse(u.startedAt) + this.clock).toISOString(), endedAt: new Date(Date.parse(u.endedAt) + this.clock).toISOString() })) })
      if (r.ok || r.status < 500) { this.say = this.say.slice(items.length); if (this.o.role === 'interviewer') this.soon(50); else this.mesh?.broadcast({ t: 'said' }, (p) => p.role === 'interviewer') }
    } catch { /* kept, sent on the next try */ }
    this.saying = false
    if (this.say.length) setTimeout(() => void this.flushSay(), 1500)
  }

  /* ── messages straight from another browser ── */
  private onMessage(role: string, name: string, m: RoomMessage) {
    const s = this.state
    if (this.o.role !== 'interviewer' || !s.surface) return   // a candidate's browser takes nothing from peers but audio and video
    if (role !== 'candidate') { if (m.t === 'interim') this.set({ interim: m.text ? { who: name, text: String(m.text).slice(0, 2000) } : null }); if (m.t === 'said') this.soon(50); return }
    if (m.t === 'code' && s.surface.surface === 'code') this.set({ surface: { ...s.surface, code: String(m.code ?? '').slice(0, 64_000), language: String(m.language ?? s.surface.language) } })
    else if (m.t === 'board' && s.surface.surface === 'board' && typeof m.png === 'string' && m.png.startsWith('data:image/png;base64,')) this.set({ surface: { ...s.surface, board: m.png } })
    else if (m.t === 'interim') { if (m.text) this.holdAssist(); this.set({ interim: m.text ? { who: name, text: String(m.text).slice(0, 2000) } : null }) }
    else if (m.t === 'said') this.soon(50)
    else if (m.t === 'ran') this.soon(50)
    else if (m.t === 'stt') this.set({ transcriptOk: m.ok === true })
  }

  /* ── candidate's work on the shared surface ── */
  edit(w: { code?: string; language?: string; board?: string }) {
    const s = this.state.surface
    if (!s) return
    const surface = { ...s, ...w }
    this.state = { ...this.state, surface }   // no re-render: the editor already shows it
    if (w.board) this.mesh?.broadcast({ t: 'board', png: w.board })
    else this.mesh?.broadcast({ t: 'code', code: surface.code, language: surface.language })
    this.work = { ...this.work, ...w }
    if (!this.workTimer) this.workTimer = setTimeout(() => { this.workTimer = null; void this.flushWork() }, 1200)
  }
  paste(p: Record<string, unknown>) { void this.post('work', { pushRev: this.state.surface?.pushRev, paste: p }).catch(() => {}) }
  private async flushWork() {
    if (this.working || !this.work || !this.state.surface) return
    this.working = true
    const w = this.work; this.work = null
    this.set({ saved: 'saving' })
    try {
      const r = await this.post('work', { pushRev: this.state.surface.pushRev, ...w })
      if (r.status === 409 && r.data.error === 'stale') this.set({ surface: r.data.surface as SurfaceView, codeEpoch: this.state.codeEpoch + 1, saved: 'saved' })
      else if (!r.ok && r.status >= 500) throw new Error()
      else this.set({ saved: 'saved' })
    } catch { this.work = { ...w, ...(this.work ?? {}) }; this.set({ saved: 'offline' }) }
    this.working = false
    if (this.work && !this.workTimer) this.workTimer = setTimeout(() => { this.workTimer = null; void this.flushWork() }, 2500)
  }
  async run(stdin = ''): Promise<string | null> {
    try {
      const s = this.state.surface
      const r = await this.post('run', { stdin, ...(this.o.role === 'candidate' ? { code: s?.code, language: s?.language } : {}) })
      if (!r.ok) return String(r.data.error ?? 'That didn\'t run. Try again.')
      if (this.state.surface) this.set({ surface: { ...this.state.surface, lastRun: r.data.result as Record<string, unknown> } })
      this.mesh?.broadcast({ t: 'ran' })
      return null
    } catch { return 'Couldn\'t reach the code runner. Check your connection.' }
  }

  /* ── interviewer ── */
  private get drives() {   // one interviewer's browser asks for suggestions, normally the lead's
    if (this.o.isLead) return true
    const others = this.state.peers.filter((p) => p.role === 'interviewer')
    return !this.leadHere && others.every((p) => p.sessionId > this.sessionId)
  }
  leadHere = false
  private holdAssist() { if (this.assistTimer) { clearTimeout(this.assistTimer); this.assistTimer = setTimeout(() => void this.assist(), PAUSE_MS) } }
  private planAssist() {
    if (this.o.role !== 'interviewer' || !this.drives) return
    if (this.assistTimer) clearTimeout(this.assistTimer)
    this.assistTimer = setTimeout(() => void this.assist(), PAUSE_MS)
  }
  private async assist() {
    this.assistTimer = null
    if (this.dead || this.state.status !== 'live') return
    this.set({ assist: 'thinking' })
    try {
      const r = await this.post('assist')
      const why = r.data.reason
      if (why === 'busy') this.assistTimer = setTimeout(() => void this.assist(), 3500)
      this.set({ assist: !r.ok || why === 'unavailable' ? 'trouble' : 'idle' })
      if (r.data.ran) this.soon(0)
      if (why === 'unavailable') this.assistTimer = setTimeout(() => void this.assist(), 12_000)
    } catch { this.set({ assist: 'trouble' }) }
  }
  /** Run an interviewer action, then refresh what everyone on the panel sees. Returns an error to show, or null. */
  async act(action: string, body: Record<string, unknown> = {}): Promise<string | null> {
    try {
      const r = await this.post(action, body)
      if (r.data.surface) this.set({ surface: r.data.surface as SurfaceView })
      this.soon(0)
      return r.ok ? null : String(r.data.error ?? 'That didn\'t work. Try again.')
    } catch { return 'Couldn\'t reach Levl1. Check your connection.' }
  }
  dismissNudge(id: string) {
    const n = this.state.nudges.find((x) => x.id === id), now = this.state.panel?.integrity.events.find((e) => e.id === id)
    this.set({ nudges: this.state.nudges.filter((x) => x.id !== id) })
    void this.act('integrity_seen', { ids: now?.ids ?? n?.ids ?? [id] })
  }

  /** The two people read their codes to each other; this records the answer for THIS code only. */
  checkCode(sessionId: string, ok: boolean) {
    const p = this.state.peers.find((x) => x.sessionId === sessionId)
    if (!p?.code) return
    this.set({ codes: { ...this.state.codes, [sessionId]: { code: p.code, ok } } })
    if (this.o.role === 'interviewer') void this.post('security_code', { with: p.id, ok }).catch(() => {})
  }

  /* ── own devices ── */
  toggle(kind: 'mic' | 'cam') {
    const tracks = kind === 'mic' ? this.o.local?.getAudioTracks() : this.o.local?.getVideoTracks()
    if (!tracks?.length) return
    const on = !this.state[kind]
    tracks.forEach((t) => { t.enabled = on })
    this.set(kind === 'mic' ? { mic: on } : { cam: on })
    // A camera someone switched off isn't a missing face: pause that check, keep the rest.
    if (kind === 'cam' && this.monitorEl) this.monitorEl.srcObject = on && this.o.local?.getVideoTracks()[0] ? new MediaStream([this.o.local.getVideoTracks()[0]]) : null
    if (kind === 'cam' && on) void this.monitorEl?.play().catch(() => {})
  }
  /** A camera / microphone was unplugged or changed: swap it without leaving the call. */
  async replaceLocal(stream: MediaStream) {
    const wasLive = !!this.stt || !!this.rec
    if (wasLive) { this.stt?.stop(); this.stt = null; const r = this.rec; this.rec = null; void r?.stop() }
    this.o.local = stream
    stream.getAudioTracks().forEach((t) => { t.enabled = this.state.mic }); stream.getVideoTracks().forEach((t) => { t.enabled = this.state.cam })
    this.mesh?.setLocal(stream)
    if (wasLive) this.capture()
  }

  private shutdown() {
    this.dead = true
    for (const t of [this.timer, this.workTimer, this.assistTimer]) if (t) clearTimeout(t)
    if (this.relayTimer) clearInterval(this.relayTimer)
    window.removeEventListener('online', this.back); document.removeEventListener('visibilitychange', this.visible); window.removeEventListener('pagehide', this.bye)
    const b = this.mesh?.takeRelayBytes() ?? 0
    if (b > 1e5) void this.post('usage', { relayBytes: b }, true).catch(() => {})
    this.stt?.stop(); this.stt = null; this.unwatch()
    this.mesh?.close(); this.mesh = null
  }
  /** Leave the page: the interview itself carries on. */
  async close() {
    if (this.dead && !this.mesh) return
    const rec = this.rec; this.rec = null
    this.shutdown()
    void rec?.stop()
    void this.post('leave', {}, true).catch(() => {})
  }
}

interface SyncReply {
  status: string; startedAt: string | null; now: string; admitted: boolean
  peers: { sessionId: string; id: string; name: string; role: string; isLead?: boolean }[]
  signals: { id: number; from: string; payload: Record<string, unknown> }[]
  surface?: SurfaceView; panel?: PanelView; utterances?: UtteranceView[]
  candidate?: { here: boolean; waiting: boolean; admitted: boolean; checkedIn: boolean }
}
