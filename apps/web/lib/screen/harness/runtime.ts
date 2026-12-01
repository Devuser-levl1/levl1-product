// ── Interviewer test harness: browser runtime (Screen-scoped, client-only) ──
// Installed ONLY inside a harness sandbox run (admin + sandbox + harness flag,
// checked server-side). It replaces exactly three I/O edges of the REAL room —
// nothing in the conversation logic is forked or mocked:
//   1. voice OUT  — playStreamedSpeech() → simulated playback (real timing,
//      real stop handle; no ElevenLabs call)
//   2. voice IN   — ScribeStt.start() → no mic/WebSocket; the simulated
//      candidate's words are injected as Scribe partial/committed messages into
//      the REAL ScribeStt.onMessage (so the real pause-grace / mid-thought
//      endpointing decides when the turn ends)
//   3. voice onset— BargeInDetector → the candidate starting to talk (over the
//      interviewer, or after a pause) fires the REAL detector's trigger
// Everything observed goes into an event log that the server asserts on.

type Ev = { t: number; type: string; [k: string]: unknown }
interface SimStt { simulateMessage(msg: Record<string, unknown>): void }
interface SimBarge { simulateOnset(): boolean; readonly isArmed: boolean }
interface PlayOpts { body: unknown; onPlaying?: () => void; register?: (h: { stop(): void }) => void }
interface Chunk { text: string; pauseAfterMs: number }

export interface HarnessConfig {
  interviewId: string
  personaId: string
  seed: string
  interrupt: number   // probability per question line
  noise: number       // probability per question line (false barge-in: echo/noise)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const roll = (seed: string, key: string) => { let h = 2166136261; for (const c of `${seed}:${key}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 10000) / 10000 }

export class HarnessRuntime {
  readonly log: Ev[] = []
  private stt: SimStt | null = null
  private barge: SimBarge | null = null
  private speaking: { text: string; t0: number } | null = null
  private history: { speaker: 'ai' | 'candidate'; text: string }[] = []
  private turn = 0
  private aiLine = 0
  private busy = false                       // a reply is being fed
  private pending: Chunk[] = []              // chunks still to say after a cut-off / resume
  private pendingKind: 'interject' | 'noise' | null = null
  private finished = false

  constructor(readonly cfg: HarnessConfig) {
    const orig = console.error.bind(console)
    console.error = (...a: unknown[]) => { this.event('console_error', { text: a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 400) }); orig(...a) }
    window.addEventListener('error', (e) => this.event('page_error', { text: String(e.message).slice(0, 400) }))
    window.addEventListener('unhandledrejection', (e) => this.event('page_error', { text: String((e as PromiseRejectionEvent).reason).slice(0, 400) }))
  }

  event(type: string, data: Record<string, unknown> = {}) { this.log.push({ t: Date.now(), type, ...data }) }

  // ── 1. voice OUT ──────────────────────────────────────────────────────────
  speak(o: PlayOpts): Promise<'done' | 'stopped'> {
    const text = String((o.body as { text?: string })?.text ?? '')
    const idx = ++this.aiLine
    const words = text.split(/\s+/).filter(Boolean).length
    const duration = Math.max(700, Math.min(7000, words * 55))
    this.speaking = { text, t0: Date.now() }
    this.history.push({ speaker: 'ai', text })
    this.event('speak_start', { idx, text, duration, listening: !!this.stt })
    return new Promise((resolve) => {
      let settled = false
      const end = (how: 'done' | 'stopped') => {
        if (settled) return
        settled = true
        this.speaking = null
        this.event('speak_end', { idx, how, ms: Date.now() - (this.log.find((e) => e.type === 'speak_start' && e.idx === idx)?.t ?? Date.now()) })
        resolve(how)
      }
      o.register?.({ stop: () => end('stopped') })
      setTimeout(() => o.onPlaying?.(), 60)
      setTimeout(() => end('done'), duration)
      // Interrupter / noise personas: start talking part-way through a question.
      if (text.includes('?') && !this.finished) {
        const k = `line${idx}`
        const kind = roll(this.cfg.seed, `${k}:int`) < this.cfg.interrupt ? 'interject' : roll(this.cfg.seed, `${k}:noise`) < this.cfg.noise ? 'noise' : null
        if (kind) setTimeout(() => {
          if (settled || !this.barge?.isArmed) return
          this.pendingKind = kind
          this.event('barge_sim', { kind, idx, at: Date.now() })
          if (!this.barge.simulateOnset()) { this.pendingKind = null; this.event('barge_sim_unarmed', { kind, idx }) }
        }, Math.round(duration * 0.45))
      }
    })
  }

  // ── 3. voice onset ────────────────────────────────────────────────────────
  registerBarge(b: SimBarge) { this.barge = b }

  // ── 2. voice IN ───────────────────────────────────────────────────────────
  attachStt(s: SimStt) {
    this.stt = s
    this.event('listen_start', { whileSpeaking: !!this.speaking })
    void this.respond(s)
  }
  detachStt(s: SimStt) { if (this.stt === s) { this.stt = null; this.event('listen_stop', {}) } }
  utteranceEnd(text: string) { this.event('captured', { text }) }
  phase(p: string) {
    this.event('phase', { phase: p })
    if (p === 'completed' && !this.finished) { this.finished = true; void this.finish() }
  }

  private async respond(s: SimStt) {
    if (this.busy) return   // a reply is already being said — the new session continues it
    this.busy = true
    try {
      let chunks: Chunk[]
      let intent = 'answer'
      if (this.pending.length) { chunks = this.pending; this.pending = []; intent = 'continue' }
      else if (this.pendingKind === 'noise') {
        // False barge-in: what "the candidate" said is really the interviewer's own voice.
        const echo = (this.history.filter((h) => h.speaker === 'ai').pop()?.text ?? '').split(/\s+/).slice(0, 9).join(' ')
        chunks = [{ text: echo, pauseAfterMs: 0 }]; intent = 'noise_echo'; this.pendingKind = null
      } else {
        const mode = this.pendingKind === 'interject' ? 'interject' : 'answer'
        this.pendingKind = null
        const r = await fetch('/api/admin/harness/persona-turn', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interviewId: this.cfg.interviewId, turn: ++this.turn, mode, history: this.history.slice(-24) }),
        }).then((x) => x.json()).catch((e) => ({ error: String(e) }))
        if (!r || r.error || !Array.isArray(r.chunks)) { this.event('harness_error', { where: 'persona-turn', detail: String(r?.error ?? 'bad response') }); return }
        chunks = r.chunks; intent = r.intent ?? mode
      }
      const full = chunks.map((c) => c.text).join(' ')
      this.event('fed', { turn: this.turn, intent, text: full, chunks: chunks.map((c) => ({ text: c.text, pauseAfterMs: c.pauseAfterMs })) })
      if (intent !== 'noise_echo' && intent !== 'continue') this.history.push({ speaker: 'candidate', text: full })
      await this.feed(chunks, s)
    } finally { this.busy = false }
  }

  /** Say the chunks into the live STT session the way speech arrives. */
  private async feed(chunks: Chunk[], first: SimStt) {
    let s: SimStt | null = first
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i]
      if (!s || this.stt !== s) {
        // The room ended our turn mid-answer. Keep talking like a person: voice
        // onset fires the real barge-in / resume watcher if it is armed.
        if (this.barge?.isArmed) {
          this.event('resume_sim', { remaining: chunks.slice(i).map((x) => x.text).join(' '), whileSpeaking: !!this.speaking })
          this.pending = chunks.slice(i)
          // The room starts listening synchronously inside the onset — free the
          // feeder first so that new session picks up this.pending at once.
          this.busy = false
          this.barge.simulateOnset()
          return   // the next attachStt() carries on with this.pending
        }
        this.event('continuation_dropped', { remaining: chunks.slice(i).map((x) => x.text).join(' ') })
        return
      }
      const words = c.text.split(/\s+/).filter(Boolean)
      let said = ''
      for (let w = 0; w < words.length; w += 3) {
        said = words.slice(0, w + 3).join(' ')
        s.simulateMessage({ message_type: 'partial_transcript', text: said })
        await sleep(200)
        if (this.stt !== s) break
      }
      if (this.stt !== s) { s = null; i--; continue }
      await sleep(250)
      s.simulateMessage({ message_type: 'committed_transcript', text: c.text })
      if (c.pauseAfterMs > 0) { this.event('pause_sim', { ms: c.pauseAfterMs, after: c.text.slice(-60) }); await sleep(c.pauseAfterMs) }
      s = this.stt === s ? s : null
      if (!s && i < chunks.length - 1) { /* cut during the pause — handled at top of loop */ }
    }
  }

  private async finish() {
    await sleep(1500)
    const body = JSON.stringify({ log: this.log.slice(-2000) })
    const ok = await fetch(`/api/admin/harness/${this.cfg.interviewId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then((r) => r.ok).catch(() => false)
    try { window.parent?.postMessage({ type: 'levl1_harness_done', interviewId: this.cfg.interviewId, logSaved: ok }, window.location.origin) } catch {}
  }
}

export function harnessRuntime(): HarnessRuntime | null {
  return typeof window !== 'undefined' ? ((window as unknown as { __levl1Harness?: HarnessRuntime }).__levl1Harness ?? null) : null
}
export function installHarness(cfg: HarnessConfig): HarnessRuntime {
  const w = window as unknown as { __levl1Harness?: HarnessRuntime }
  if (!w.__levl1Harness) w.__levl1Harness = new HarnessRuntime(cfg)
  return w.__levl1Harness
}
