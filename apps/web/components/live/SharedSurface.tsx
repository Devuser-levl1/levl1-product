'use client'

import { useEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { Play } from 'lucide-react'
import { Alert, Button } from '@/components/screen/ui'
import Whiteboard from '@/components/interview/Whiteboard'
import { LANGUAGE_LABEL, WORKSPACE_LANGUAGES, type WorkspaceLanguage } from '@/lib/screen/workspace/task'
import type { RoomClient, RunResult, RoomState } from '@/lib/screen/live/room-client'
import type { SurfaceView } from '@/lib/screen/live/view'

// ── Shared code editor / whiteboard ────────────────────────────────────────
// The SAME editor and whiteboard as Screen. The candidate writes; interviewers
// watch it happen. One writer means there is nothing to merge and no lost edits.

const MonacoEditor = dynamic(() => import('@monaco-editor/react'), { ssr: false, loading: () => <div style={{ padding: 20, color: 'var(--lv-text-muted)', fontSize: 13 }}>Loading editor…</div> })

export function SharedSurface({ room, s, epoch, saved, canWrite, executionAvailable }: { room: RoomClient; s: SurfaceView; epoch: number; saved: RoomState['saved']; canWrite: boolean; executionAvailable: boolean }) {
  return (
    <section className="live-surface" aria-label={s.surface === 'code' ? 'Shared code editor' : 'Shared whiteboard'} style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', border: '1px solid var(--lv-border)', borderRadius: 8, overflow: 'hidden', background: 'var(--lv-surface)' }}>
      {s.prompt && <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--lv-border)', fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text)', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>{s.prompt}</div>}
      {s.surface === 'code' ? <Code room={room} s={s} epoch={epoch} saved={saved} canWrite={canWrite} executionAvailable={executionAvailable} /> : <Board room={room} s={s} epoch={epoch} canWrite={canWrite} />}
    </section>
  )
}

function Code({ room, s, epoch, saved, canWrite, executionAvailable }: { room: RoomClient; s: SurfaceView; epoch: number; saved: RoomState['saved']; canWrite: boolean; executionAvailable: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stats = useRef({ largest: 0, total: 0, count: 0, typed: 0, len: s.code.length, blurAt: 0 })
  useEffect(() => { const f = () => { stats.current.blurAt = Date.now() }; window.addEventListener('blur', f); return () => window.removeEventListener('blur', f) }, [])
  const run = s.lastRun as unknown as RunResult | null
  const lang = (WORKSPACE_LANGUAGES as readonly string[]).includes(s.language) ? s.language as WorkspaceLanguage : 'python'
  const [pick, setPick] = useState<WorkspaceLanguage>(lang)
  useEffect(() => { setPick(lang) }, [lang, epoch])
  const onMount = (editor: unknown) => {
    const ed = editor as { onDidPaste: (cb: (e: { range: unknown }) => void) => void; getModel: () => { getValueInRange: (r: unknown) => string; getValueLength: () => number } | null }
    // Paste SIZE only. What was pasted is in the shared editor for everyone to see.
    if (canWrite) ed.onDidPaste((e) => {
      const m = ed.getModel(), size = m?.getValueInRange(e.range).length ?? 0, c = stats.current
      c.count++; c.total += size; c.largest = Math.max(c.largest, size)
      if (size > 120) room.paste({ size, total: c.total, count: c.count, typed: c.typed, length: m?.getValueLength() ?? size, ...(c.blurAt ? { blurMs: Date.now() - c.blurAt } : {}) })
    })
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--lv-border)', flexWrap: 'wrap' }}>
        {canWrite
          ? <select aria-label="Language" className="lv-select" style={{ width: 'auto', height: 32, fontSize: 13 }} value={pick} onChange={(e) => { setPick(e.target.value as WorkspaceLanguage); room.edit({ language: e.target.value }) }}>{WORKSPACE_LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}</select>
          : <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--lv-text)' }}>{LANGUAGE_LABEL[lang]}</span>}
        <span role="status" style={{ fontSize: 12, color: saved === 'offline' ? 'var(--lv-warning)' : 'var(--lv-text-muted)' }}>{canWrite ? (saved === 'offline' ? 'Offline, will save when you reconnect' : saved === 'saving' ? 'Saving…' : 'Saved') : 'You\'re watching the candidate type'}</span>
        {executionAvailable && <span style={{ marginLeft: 'auto' }}><Button size="sm" variant="secondary" leftIcon={<Play size={14} aria-hidden="true" />} loading={busy} onClick={async () => { setBusy(true); setError(null); setError(await room.run()); setBusy(false) }}>Run</Button></span>}
      </div>
      {error && <div style={{ padding: '8px 12px' }}><Alert tone="warning">{error}</Alert></div>}
      <div style={{ flex: 1, minHeight: 200 }}>
        {canWrite
          // Uncontrolled while typing; remounts only when an interviewer changes the content.
          ? <MonacoEditor key={epoch} height="100%" language={pick} defaultValue={s.code} onMount={onMount}
              onChange={(v) => { const code = v ?? '', d = code.length - stats.current.len; if (d > 0 && d < 20) stats.current.typed += d; stats.current.len = code.length; room.edit({ code }) }}
              options={{ minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true, tabSize: 4 }} />
          : <MonacoEditor height="100%" language={lang} value={s.code} options={{ readOnly: true, domReadOnly: true, minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true }} />}
      </div>
      {run && (
        <div style={{ borderTop: '1px solid var(--lv-border)', maxHeight: 160, overflowY: 'auto', padding: '8px 12px', background: 'var(--lv-surface-sunken)' }}>
          <div style={{ fontSize: 12, color: run.status === 'ok' ? 'var(--lv-success)' : 'var(--lv-danger)', fontWeight: 600 }}>{run.statusText}<span style={{ fontWeight: 400, color: 'var(--lv-text-muted)' }}> · run by {run.by}</span></div>
          <pre style={{ margin: '4px 0 0', fontFamily: 'var(--lv-font-mono)', fontSize: 12, whiteSpace: 'pre-wrap', color: 'var(--lv-text-body)' }}>{run.output || '(no output)'}</pre>
        </div>
      )}
    </>
  )
}

function Board({ room, s, epoch, canWrite }: { room: RoomClient; s: SurfaceView; epoch: number; canWrite: boolean }) {
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 12 }}>
      {canWrite
        ? <Whiteboard key={epoch} initialImage={s.board} onSnapshot={(png) => room.edit({ board: png })} />
        : s.board
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={s.board} alt="What the candidate is drawing" style={{ width: '100%', display: 'block', border: '1px solid var(--lv-border)', borderRadius: 6, background: '#fff' }} />
          : <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: 0 }}>The candidate has an empty whiteboard. You&apos;ll see it as they draw.</p>}
    </div>
  )
}
