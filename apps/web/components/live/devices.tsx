'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Mic } from 'lucide-react'
import { Alert, Button, Field, Select } from '@/components/screen/ui'

// ── Camera + microphone, chosen and checked before the room opens ──────────

export interface Devices {
  stream: MediaStream | null; ready: boolean
  problem: { title: string; detail: string } | null
  cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[]
  camId: string; micId: string
  pick: (o: { camId?: string; micId?: string }) => void
  retry: () => void
  /** Hand the stream to the room: this hook then stops managing it. */
  release: () => MediaStream | null
}

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
function explain(e: unknown): Devices['problem'] {
  const n = e instanceof DOMException ? e.name : ''
  if (!window.isSecureContext || !navigator.mediaDevices) return { title: 'This browser can\'t use a camera here', detail: 'Open the link in Chrome, Edge or Safari on a laptop, using the full https address.' }
  if (n === 'NotAllowedError') return { title: 'Camera and microphone are blocked', detail: 'Click the camera icon in your browser\'s address bar, choose Allow, then try again. On a Mac, also check System Settings, Privacy & Security.' }
  if (n === 'NotFoundError') return { title: 'No microphone found', detail: 'Plug in a headset or check that your microphone is switched on, then try again.' }
  if (n === 'NotReadableError') return { title: 'Your camera or microphone is in use', detail: 'Close other video apps such as Zoom or Teams, then try again.' }
  return { title: 'We couldn\'t start your camera and microphone', detail: 'Check that they are connected, then try again.' }
}

export function useDevices(active: boolean): Devices {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [problem, setProblem] = useState<Devices['problem']>(null)
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  const [want, setWant] = useState<{ camId: string; micId: string }>({ camId: '', micId: '' })
  const [n, setN] = useState(0)
  const ref = useRef<MediaStream | null>(null)
  const given = useRef(false)

  useEffect(() => {
    if (!active) return
    let off = false
    const open = async () => {
      setProblem(null)
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, ...(want.camId ? { deviceId: { exact: want.camId } } : {}) }
      const audio = { ...AUDIO, ...(want.micId ? { deviceId: { exact: want.micId } } : {}) }
      try {
        let s: MediaStream
        // No camera? Audio alone still lets the interview happen.
        try { s = await navigator.mediaDevices.getUserMedia({ audio, video }) } catch (e) {
          if (e instanceof DOMException && e.name === 'NotAllowedError') throw e
          s = await navigator.mediaDevices.getUserMedia({ audio })
        }
        if (off) { s.getTracks().forEach((t) => t.stop()); return }
        ref.current?.getTracks().forEach((t) => t.stop())
        ref.current = s; given.current = false
        setStream(s)
        setList(await navigator.mediaDevices.enumerateDevices())
      } catch (e) { if (!off) setProblem(explain(e)) }
    }
    void open()
    return () => { off = true }
  }, [active, want, n])
  useEffect(() => () => { if (!given.current) ref.current?.getTracks().forEach((t) => t.stop()) }, [])

  const current = (k: 'audio' | 'video') => (k === 'audio' ? stream?.getAudioTracks()[0] : stream?.getVideoTracks()[0])?.getSettings().deviceId ?? ''
  return {
    stream, ready: !!stream?.getAudioTracks().length, problem,
    cams: list.filter((d) => d.kind === 'videoinput' && d.deviceId), mics: list.filter((d) => d.kind === 'audioinput' && d.deviceId),
    camId: want.camId || current('video'), micId: want.micId || current('audio'),
    pick: useCallback((o) => setWant((w) => ({ ...w, ...o })), []), retry: useCallback(() => setN((x) => x + 1), []),
    release: () => { given.current = true; return ref.current },
  }
}

/** Live level of the microphone, so people can see it hears them. */
export function MicLevel({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!stream?.getAudioTracks().length) return
    const ctx = new AudioContext(), an = ctx.createAnalyser()
    an.fftSize = 512
    ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(an)
    const buf = new Uint8Array(an.fftSize)
    const iv = setInterval(() => {
      an.getByteTimeDomainData(buf)
      let s = 0; for (let i = 0; i < buf.length; i++) s += ((buf[i] - 128) / 128) ** 2
      if (ref.current) ref.current.style.transform = `scaleX(${Math.min(1, Math.sqrt(s / buf.length) * 6)})`
    }, 80)
    return () => { clearInterval(iv); void ctx.close() }
  }, [stream])
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--lv-text-muted)' }}>
      <Mic size={14} aria-hidden="true" />
      <div aria-hidden="true" style={{ flex: 1, height: 4, borderRadius: 2, background: 'var(--lv-surface-sunken)', overflow: 'hidden' }}>
        <div ref={ref} style={{ height: '100%', background: 'var(--lv-success)', transform: 'scaleX(0)', transformOrigin: 'left', transition: 'transform 80ms linear' }} />
      </div>
      <span>Say something to test it</span>
    </div>
  )
}

export function Video({ stream, mirror, muted, label }: { stream: MediaStream | null; mirror?: boolean; muted?: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.srcObject !== stream) v.srcObject = stream
    const play = () => { void v.play().catch(() => {}) }
    play()
    // Browsers may hold sound until the first click: retry then.
    document.addEventListener('pointerdown', play, { once: true })
    return () => document.removeEventListener('pointerdown', play)
  }, [stream])
  return <video ref={ref} autoPlay playsInline muted={muted} aria-label={label} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: mirror ? 'scaleX(-1)' : undefined, display: 'block', background: '#1B1B1F' }} />
}

/** Preview + pickers + plain-language fixes. Used in both lobbies. */
export function DeviceCheck({ d }: { d: Devices }) {
  const cam = !!d.stream?.getVideoTracks().length
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {d.problem && <Alert tone="warning" title={d.problem.title}>{d.problem.detail}<div style={{ marginTop: 8 }}><Button size="sm" variant="secondary" onClick={d.retry}>Try again</Button></div></Alert>}
      <div style={{ position: 'relative', aspectRatio: '16 / 9', borderRadius: 8, overflow: 'hidden', background: '#1B1B1F' }}>
        {cam ? <Video stream={d.stream} mirror muted label="Your camera preview" />
          : <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', justifyContent: 'center', color: '#D4D4D8', fontSize: 13 }}>{d.stream ? <CameraOff size={22} aria-hidden="true" /> : <Camera size={22} aria-hidden="true" />}{d.stream ? 'No camera. You can still join with sound.' : d.problem ? 'Camera not started' : 'Starting your camera…'}</div>}
      </div>
      <MicLevel stream={d.stream} />
      {(d.cams.length > 1 || d.mics.length > 1) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          {d.mics.length > 0 && <Field label="Microphone"><Select value={d.micId} onChange={(e) => d.pick({ micId: e.target.value })}>{d.mics.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Microphone ${i + 1}`}</option>)}</Select></Field>}
          {d.cams.length > 0 && <Field label="Camera"><Select value={d.camId} onChange={(e) => d.pick({ camId: e.target.value })}>{d.cams.map((m, i) => <option key={m.deviceId} value={m.deviceId}>{m.label || `Camera ${i + 1}`}</option>)}</Select></Field>}
        </div>
      )}
    </div>
  )
}

/** One still frame from the preview, sized for identity checks. */
export function grabPhoto(stream: MediaStream | null): Promise<string | null> {
  return new Promise((res) => {
    if (!stream?.getVideoTracks().length) return res(null)
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.srcObject = new MediaStream(stream.getVideoTracks())
    const done = () => { const c = document.createElement('canvas'); c.width = 480; c.height = Math.round(480 * (v.videoHeight / v.videoWidth || 0.5625)); c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height); v.srcObject = null; res(c.toDataURL('image/jpeg', 0.8)) }
    v.onloadeddata = () => setTimeout(done, 120)
    setTimeout(() => res(null), 4000)
    void v.play().catch(() => res(null))
  })
}
