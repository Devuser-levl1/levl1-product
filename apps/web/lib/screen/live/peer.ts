// ── WebRTC mesh for the interview room (browser) ───────────────────────────
// One RTCPeerConnection per other person, "perfect negotiation" so both sides
// can start at once. Signalling goes through the room's sync endpoint, so the
// call can always be rebuilt from the server: reliability rules, in order:
//   1. a blip (disconnected)          → wait 3 s, then ICE restart
//   2. failed                         → ICE restart immediately
//   3. still not back after 12 s      → throw the connection away, start fresh
//   4. the other browser reloaded     → its session id changed → start fresh
//   5. nothing heard                  → sync keeps polling; presence says who's here
// None of these end the interview: only End / withdraw does (server state).

import { CodeExchange, fingerprints, type SasMessage } from './safety-code'

export type PeerState = 'connecting' | 'connected' | 'reconnecting'
export interface PeerInfo { sessionId: string; id: string; name: string; role: string; isLead?: boolean }
export interface SignalOut { to: string; payload: Record<string, unknown> }
export interface PeerView extends PeerInfo { state: PeerState; stream: MediaStream | null; relay: boolean; code: string | null }
export type RoomMessage = { t: string } & Record<string, unknown>

interface Peer {
  info: PeerInfo; pc: RTCPeerConnection; chan: RTCDataChannel | null; stream: MediaStream
  polite: boolean; making: boolean; ignore: boolean; queued: RTCIceCandidateInit[]
  state: PeerState; since: number; timer: ReturnType<typeof setTimeout> | null
  relay: boolean; relayBytes: number; parts: Map<string, string[]>; gen: number; sas: CodeExchange | null
}
const CHUNK = 14_000          // safe data-channel message size across browsers
const REBUILD_MS = 12_000
const rid = () => Math.random().toString(36).slice(2, 10)

export class PeerMesh {
  private peers = new Map<string, Peer>()
  private local: MediaStream | null = null
  private out: SignalOut[] = []
  private closed = false
  // Security codes by person, tied to the exact keys: a reconnect with the same keys keeps its code.
  private codes = new Map<string, { keys: string; code: string }>()
  private stats: ReturnType<typeof setInterval>

  constructor(private me: string, private ice: RTCConfiguration, private on: {
    change: (peers: PeerView[]) => void
    signal: () => void                                    // something to send → sync soon
    message: (from: PeerInfo, m: RoomMessage) => void
    open: (to: PeerInfo) => void                          // data channel up: send current state
  }) {
    this.stats = setInterval(() => { void this.poll() }, 5000)
  }

  /** Signals waiting to go out. Give them back with requeue() if the request fails. */
  takeSignals(): SignalOut[] { const s = this.out; this.out = []; return s }
  requeue(s: SignalOut[]) { this.out = [...s, ...this.out] }
  get hasSignals() { return this.out.length > 0 }
  get views(): PeerView[] { return Array.from(this.peers.values()).map((p) => ({ ...p.info, state: p.state, stream: p.stream.getTracks().length ? p.stream : null, relay: p.relay, code: this.codes.get(p.info.sessionId)?.code ?? null })) }
  get allConnected() { return this.peers.size > 0 && Array.from(this.peers.values()).every((p) => p.state === 'connected') }
  get worst(): PeerState | 'alone' { const v = Array.from(this.peers.values()).map((p) => p.state); return !v.length ? 'alone' : v.includes('reconnecting') ? 'reconnecting' : v.includes('connecting') ? 'connecting' : 'connected' }
  /** Bytes carried by a paid relay since the last call (internal metering). */
  takeRelayBytes() { let n = 0; for (const p of Array.from(this.peers.values())) { n += p.relayBytes; p.relayBytes = 0 } return n }

  setLocal(stream: MediaStream) {
    this.local = stream
    for (const p of Array.from(this.peers.values())) this.attach(p)
  }
  /** Same people as the server says are here: add, drop, or rebuild after a reload. */
  setPeers(list: PeerInfo[]) {
    if (this.closed) return
    const want = new Set(list.map((p) => p.sessionId))
    for (const [id, p] of Array.from(this.peers)) {
      if (want.has(id)) continue
      const reloaded = list.some((x) => x.id === p.info.id)
      // Media still flowing but no check-in (their signalling is slow): keep talking.
      if (reloaded || p.pc.connectionState !== 'connected') this.drop(id, true)
    }
    for (const info of list) if (!this.peers.has(info.sessionId)) this.create(info, 0)
    this.emit()
  }

  /** gen = how many times this pair has started over; both sides must be on the same one. */
  private create(info: PeerInfo, gen: number): Peer {
    const pc = new RTCPeerConnection(this.ice)
    const p: Peer = { info, pc, chan: null, stream: new MediaStream(), polite: this.me > info.sessionId, making: false, ignore: false, queued: [], state: 'connecting', since: Date.now(), timer: null, relay: false, relayBytes: 0, parts: new Map(), gen, sas: null }
    this.peers.set(info.sessionId, p)
    pc.onnegotiationneeded = async () => {
      try { p.making = true; await pc.setLocalDescription(); this.send(p, { sdp: pc.localDescription!.toJSON() }) } catch (e) { console.warn('[live] negotiation', e) } finally { p.making = false }
    }
    pc.onicecandidate = (e) => { if (e.candidate) this.send(p, { ice: e.candidate.toJSON() }) }
    pc.ontrack = (e) => { if (!p.stream.getTracks().includes(e.track)) p.stream.addTrack(e.track); e.track.onended = () => { p.stream.removeTrack(e.track); this.emit() }; this.emit() }
    pc.onconnectionstatechange = () => this.onState(p)
    // Negotiated (same id both ends), so there is no "who opens it" to get wrong.
    p.chan = pc.createDataChannel('room', { negotiated: true, id: 1 })
    p.chan.onopen = () => { this.startCode(p); this.on.open(p.info) }
    p.chan.onmessage = (e) => this.receive(p, String(e.data))
    this.attach(p)
    this.arm(p, REBUILD_MS + 8000)   // the first connection may take longer than a recovery
    return p
  }
  private attach(p: Peer) {
    if (!this.local) return
    for (const kind of ['audio', 'video'] as const) {
      const track = this.local.getTracks().find((t) => t.kind === kind) ?? null
      const tx = p.pc.getTransceivers().find((t) => t.sender.track?.kind === kind || (t.receiver.track?.kind === kind && !t.sender.track))
      if (tx) { void tx.sender.replaceTrack(track); if (track && tx.direction === 'recvonly') tx.direction = 'sendrecv' } else if (track) p.pc.addTrack(track, this.local)
    }
  }
  private send(p: Peer, payload: Record<string, unknown>) { this.out.push({ to: p.info.sessionId, payload: { ...payload, gen: p.gen } }); this.on.signal() }

  async onSignal(from: string, payload: Record<string, unknown>) {
    let p = this.peers.get(from)
    if (!p || this.closed) return   // not (or no longer) here; presence decides who we connect to
    const gen = Number(payload.gen) || 0
    if (gen < p.gen) return                           // leftovers from a connection we threw away
    if (gen > p.gen) { this.drop(from, true); p = this.create(p.info, gen); this.emit() }   // they started over: so do we
    const pc = p.pc
    try {
      if (payload.sdp) {
        const d = payload.sdp as RTCSessionDescriptionInit
        const collide = d.type === 'offer' && (p.making || pc.signalingState !== 'stable')
        p.ignore = !p.polite && collide
        if (p.ignore) return
        if (d.type === 'answer' && pc.signalingState !== 'have-local-offer') return
        await pc.setRemoteDescription(d)
        for (const c of p.queued.splice(0)) await pc.addIceCandidate(c).catch(() => {})
        if (d.type === 'offer') { await pc.setLocalDescription(); this.send(p, { sdp: pc.localDescription!.toJSON() }) }
      } else if (payload.ice) {
        if (!pc.remoteDescription) { p.queued.push(payload.ice as RTCIceCandidateInit); return }
        await pc.addIceCandidate(payload.ice as RTCIceCandidateInit).catch((e) => { if (!p!.ignore) console.warn('[live] ice', e) })
      }
    } catch (e) { console.warn('[live] signal', e); this.rebuild(p) }
  }

  private set(p: Peer, s: PeerState) { if (p.state !== s) { p.state = s; p.since = Date.now(); this.emit() } }
  private arm(p: Peer, ms: number) { if (p.timer) clearTimeout(p.timer); p.timer = setTimeout(() => { if (p.pc.connectionState !== 'connected') this.rebuild(p) }, ms) }
  private onState(p: Peer) {
    if (this.peers.get(p.info.sessionId) !== p) return
    const s = p.pc.connectionState
    if (s === 'connected') { if (p.timer) clearTimeout(p.timer); p.timer = null; this.set(p, 'connected'); void this.poll() }
    else if (s === 'disconnected') {
      this.set(p, 'reconnecting')
      setTimeout(() => { if (this.peers.get(p.info.sessionId) === p && p.pc.connectionState === 'disconnected') { p.pc.restartIce(); this.arm(p, REBUILD_MS) } }, 3000)
    } else if (s === 'failed') { this.set(p, 'reconnecting'); p.pc.restartIce(); this.arm(p, REBUILD_MS) }
  }
  private rebuild(p: Peer) {
    if (this.closed || this.peers.get(p.info.sessionId) !== p) return
    this.drop(p.info.sessionId, true)
    const n = this.create(p.info, p.gen + 1)
    n.state = 'reconnecting'
    this.emit()
  }
  /** Browser came back online, or the laptop woke up: don't wait for the timers. */
  kick() { for (const p of Array.from(this.peers.values())) if (p.pc.connectionState !== 'connected') { if (p.pc.connectionState === 'failed' || Date.now() - p.since > 6000) this.rebuild(p); else p.pc.restartIce() } }
  private drop(id: string, quiet = false) {
    const p = this.peers.get(id)
    if (!p) return
    if (p.timer) clearTimeout(p.timer)
    this.peers.delete(id)
    p.pc.onnegotiationneeded = p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null
    try { p.chan?.close() } catch { /* already closed */ }
    p.pc.close()
    if (!quiet) this.emit()
  }
  private emit() { if (!this.closed) this.on.change(this.views) }

  /* ── security code (safety-code.ts) ── */
  private startCode(p: Peer) {
    const mine = fingerprints(p.pc.localDescription?.sdp), theirs = fingerprints(p.pc.remoteDescription?.sdp), keys = `${mine}#${theirs}`, id = p.info.sessionId
    if (this.codes.get(id)?.keys !== keys) this.codes.delete(id)
    p.sas = new CodeExchange({
      initiator: this.me < id, mine, theirs,
      send: (m) => { try { if (p.chan?.readyState === 'open') p.chan.send(`0${JSON.stringify({ t: 'sas', m })}`) } catch { /* the next connection starts again */ } },
      done: (code) => { this.codes.set(id, { keys, code }); this.emit() },
      reset: () => { if (this.codes.delete(id)) this.emit() },
      failed: (why) => console.warn('[live] security code', why),
    })
    p.sas.start(this.codes.has(id))
  }

  /* ── data channel: surfaces + live captions between browsers ── */
  broadcast(m: RoomMessage, to?: (p: PeerInfo) => boolean) {
    const s = JSON.stringify(m)
    for (const p of Array.from(this.peers.values())) {
      if (p.chan?.readyState !== 'open' || (to && !to(p.info))) continue
      try {
        if (p.chan.bufferedAmount > 2_000_000) continue   // slow link: the server copy catches them up
        if (s.length <= CHUNK) { p.chan.send(`0${s}`); continue }
        const id = rid(), n = Math.ceil(s.length / CHUNK)
        for (let i = 0; i < n; i++) p.chan.send(`1${id}:${i}:${n}:${s.slice(i * CHUNK, (i + 1) * CHUNK)}`)
      } catch { /* the server copy catches them up */ }
    }
  }
  private receive(p: Peer, raw: string) {
    try {
      if (raw[0] === '0') {
        const d = JSON.parse(raw.slice(1)) as RoomMessage
        if (d.t === 'sas') p.sas?.receive(d.m as SasMessage); else this.on.message(p.info, d)
        return
      }
      const m = /^1([a-z0-9]+):(\d+):(\d+):/.exec(raw)
      if (!m) return
      const i = Number(m[2]), n = Number(m[3])
      if (n > 80 || i >= n) return
      const parts = p.parts.get(m[1]) ?? new Array<string>(n).fill('')
      parts[i] = raw.slice(m[0].length); p.parts.set(m[1], parts)
      if (parts.every(Boolean)) { p.parts.delete(m[1]); this.on.message(p.info, JSON.parse(parts.join(''))) }
      if (p.parts.size > 8) p.parts.delete(p.parts.keys().next().value as string)
    } catch { /* malformed message from a peer is ignored */ }
  }

  private lastRelay = new Map<string, number>()
  private async poll() {
    for (const p of Array.from(this.peers.values())) {
      if (p.pc.connectionState !== 'connected') continue
      const st = await p.pc.getStats().catch(() => null)
      if (!st) continue
      let pair: { localCandidateId?: string; bytesSent?: number; bytesReceived?: number } | null = null, local = ''
      st.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId) ?? null })
      if (!pair) st.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r })
      const pr = pair as { localCandidateId?: string; bytesSent?: number; bytesReceived?: number } | null
      if (pr?.localCandidateId) local = st.get(pr.localCandidateId)?.candidateType ?? ''
      const relay = local === 'relay'
      const total = (pr?.bytesSent ?? 0) + (pr?.bytesReceived ?? 0), key = `${p.info.sessionId}:${p.gen}`
      if (relay) p.relayBytes += Math.max(0, total - (this.lastRelay.get(key) ?? 0))
      this.lastRelay.set(key, total)
      if (relay !== p.relay) { p.relay = relay; this.emit() }
    }
  }

  close() { this.closed = true; clearInterval(this.stats); for (const id of Array.from(this.peers.keys())) this.drop(id, true); this.peers.clear() }
}
