import { ScribeStt } from '@/lib/screen/interview/scribe-stt'

// ── Speech + recording in the interview room (browser) ─────────────────────
// Everyone transcribes and records ONLY their own microphone, so who said what
// is certain (no guessing speakers from mixed audio).

export interface Utterance { id: string; text: string; startedAt: string; endedAt: string }

/** Continuous live transcript from the shared Scribe client. Restarts itself; says so when it can't. */
export class Transcriber {
  private stt: ScribeStt | null = null
  private stopped = false
  private began = 0
  private fails = 0
  private n = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  private meter: ReturnType<typeof setInterval>

  constructor(private stream: MediaStream, private keyterms: string[], private on: { interim: (t: string) => void; final: (u: Utterance) => void; health: (ok: boolean) => void; usage: (secs: number, model: string) => void }) {
    this.meter = setInterval(() => this.stt?.flushUsage(), 60_000)   // metered as we go: a crash loses at most a minute
    void this.open()
  }
  private async open() {
    if (this.stopped) return
    const stt: ScribeStt = new ScribeStt({
      onOpen: () => { this.fails = 0; this.on.health(true) },
      onInterim: (t) => { if (this.stt !== stt) return; if (!this.began) this.began = Date.now(); this.on.interim(t) },
      onUtteranceEnd: (text) => {
        const end = Date.now(), start = this.began || end
        this.began = 0; this.on.interim('')
        this.on.final({ id: `u-${end.toString(36)}-${(this.n++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`, text, startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString() })
      },
      onError: (why) => { console.warn('[live] transcription', why); this.again(stt) },
      onClose: () => this.again(stt),
      onUsage: (s, m) => this.on.usage(s, m),
    }, { continuous: true, stream: this.stream, keyterms: this.keyterms, commitGraceMs: 700 })
    this.stt = stt
    if (!(await stt.start())) this.again(stt)
  }
  private again(from: ScribeStt) {
    if (this.stopped || this.stt !== from) return
    from.stop(); this.stt = null; this.fails++
    if (this.fails >= 2) this.on.health(false)   // one reconnect is routine; two in a row is worth telling people
    this.retry = setTimeout(() => void this.open(), Math.min(15_000, 400 * 2 ** this.fails))
  }
  stop() { this.stopped = true; clearInterval(this.meter); if (this.retry) clearTimeout(this.retry); this.stt?.stop(); this.stt = null }
}

const SEGMENT_MS = 90_000
export interface Segment { id: string; blob: Blob; startedAt: string; ms: number }

/** Records the mic as short, self-contained files, sent as they finish. Failed sends are retried. */
export class SegmentRecorder {
  private rec: MediaRecorder | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private queue: Segment[] = []
  private sending = false

  constructor(private stream: MediaStream, private send: (s: Segment) => Promise<'ok' | 'retry' | 'drop'>) { this.next() }
  static get supported() { return typeof MediaRecorder !== 'undefined' }
  private next() {
    if (this.stopped || !SegmentRecorder.supported) return
    const audio = this.stream.getAudioTracks()[0]
    if (!audio || audio.readyState !== 'live') return
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m))
    const rec = new MediaRecorder(new MediaStream([audio]), { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 24_000 })
    const parts: Blob[] = [], t0 = Date.now(), id = `s-${t0.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
    rec.onstop = () => { const ms = Date.now() - t0; if (parts.length && ms > 600) { this.queue.push({ id, blob: new Blob(parts, { type: (mime ?? 'audio/webm').split(';')[0] }), startedAt: new Date(t0).toISOString(), ms }); void this.flush() } }
    rec.start()
    this.rec = rec
    // Start the next one first, so nothing falls between two segments.
    this.timer = setTimeout(() => { this.next(); if (rec.state !== 'inactive') rec.stop() }, SEGMENT_MS)
  }
  private async flush() {
    if (this.sending) return
    this.sending = true
    while (this.queue.length) {
      const r = await this.send(this.queue[0]).catch(() => 'retry' as const)
      if (r === 'retry') { if (this.queue.length > 40) this.queue.shift(); setTimeout(() => void this.flush(), 5000); break }
      this.queue.shift()
    }
    this.sending = false
  }
  /** Stop and send the last segment. Resolves once it has been handed over (or 8 s). */
  async stop() {
    if (this.stopped) return
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    const rec = this.rec
    if (rec && rec.state !== 'inactive') await new Promise<void>((res) => { rec.addEventListener('stop', () => setTimeout(res, 50), { once: true }); rec.stop() })
    const until = Date.now() + 8000
    while ((this.queue.length || this.sending) && Date.now() < until) await new Promise((r) => setTimeout(r, 200))
  }
}
