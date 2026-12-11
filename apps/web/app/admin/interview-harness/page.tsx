'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Shell, SectionTitle, Card } from '../ui'

// ── Interviewer test harness runner (admin only) ───────────────────────────
// Runs the REAL interview room against simulated candidate personas, one per
// hidden iframe, then asserts on behaviour. Every run is an isolated sandbox
// run. CI: open /admin/interview-harness?auto=all&concurrency=2 headless and
// read window.__levl1HarnessSuite once .done is true (scripts/interview-harness.mjs).

interface PersonaRow { id: string; name: string; summary: string; scoreBand: [number, number]; focus: string[] }
interface Result { id: string; label: string; status: 'pass' | 'fail' | 'skip'; method: string; detail: string; turn?: number; excerpt?: string }
interface RunState { personaId: string; interviewId?: string; seed?: string; url?: string; stage: 'queued' | 'starting' | 'interviewing' | 'reporting' | 'assessing' | 'done' | 'error'; error?: string; summary?: { pass: boolean; passed: number; total: number; failed: string[]; score: number | null }; results?: Result[]; startedAt?: number }

const RUN_TIMEOUT_MS = 25 * 60_000
const REPORT_WAIT_MS = 5 * 60_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const cell: React.CSSProperties = { padding: '8px 12px', borderBottom: '1px solid var(--lv-border)', fontSize: 13, verticalAlign: 'top' }
const tone = (s: string) => (s === 'pass' ? 'var(--lv-success)' : s === 'fail' ? 'var(--lv-danger)' : 'var(--lv-text-subtle)')

declare global { interface Window { __levl1HarnessSuite?: { done: boolean; passed: number; total: number; runs: RunState[] } } }

export default function HarnessPage() {
  const router = useRouter()
  const [personas, setPersonas] = useState<PersonaRow[]>([])
  const [enabled, setEnabled] = useState(true)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [concurrency, setConcurrency] = useState(2)
  // production = full candidate flow (sandbox); demo = exactly the public demo gallery's flow
  const [mode, setMode] = useState<'production' | 'demo'>('production')
  const modeRef = useRef<'production' | 'demo'>('production')
  modeRef.current = mode
  // ?seed= reproduces a run exactly (same pauses / clarifications / interruptions).
  const seedRef = useRef<string | null>(null)
  // ?voice=in_male|us_female|gb_male|in_female and ?length=full pick the interviewer persona / run length.
  const voiceRef = useRef<string | null>(null)
  const lengthRef = useRef<string | null>(null)
  const [runs, setRuns] = useState<RunState[]>([])
  const [running, setRunning] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const runsRef = useRef<RunState[]>([])
  const doneWaiters = useRef(new Map<string, () => void>())

  const update = (personaId: string, patch: Partial<RunState>) => {
    runsRef.current = runsRef.current.map((r) => (r.personaId === personaId ? { ...r, ...patch } : r))
    setRuns(runsRef.current)
  }

  useEffect(() => {
    fetch('/api/admin/harness', { cache: 'no-store' }).then((r) => r.json()).then((d) => {
      setEnabled(!!d.enabled); setPersonas(d.personas ?? [])
      setSelected(Object.fromEntries((d.personas ?? []).map((p: PersonaRow) => [p.id, true])))
    }).catch(() => setEnabled(false))
    const onMsg = (e: MessageEvent) => { if (e.origin === window.location.origin && e.data?.type === 'levl1_harness_done') doneWaiters.current.get(e.data.interviewId)?.() }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  const runOne = useCallback(async (personaId: string) => {
    update(personaId, { stage: 'starting', startedAt: Date.now() })
    try {
      const c = await fetch('/api/admin/harness', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personaId, mode: modeRef.current, ...(seedRef.current ? { seed: seedRef.current } : {}), ...(voiceRef.current ? { voice: voiceRef.current } : {}), ...(lengthRef.current ? { length: lengthRef.current } : {}) }) }).then((r) => r.json())
      if (!c.interviewId) throw new Error(c.error || 'could not create run')
      update(personaId, { interviewId: c.interviewId, seed: c.seed, url: c.url, stage: 'interviewing' })
      const finished = await new Promise<boolean>((resolve) => {
        doneWaiters.current.set(c.interviewId, () => resolve(true))
        setTimeout(() => resolve(false), RUN_TIMEOUT_MS)
      })
      doneWaiters.current.delete(c.interviewId)
      if (!finished) throw new Error('The interview did not finish within 25 minutes (stuck run — see the room iframe).')
      update(personaId, { stage: 'reporting' })
      const t0 = Date.now()
      while (Date.now() - t0 < REPORT_WAIT_MS) {
        const s = await fetch(`/api/admin/harness/${c.interviewId}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
        if (s && s.hasLog && (s.reportScore != null || s.reportStatus === 'failed')) break
        await sleep(6000)
      }
      update(personaId, { stage: 'assessing' })
      const a = await fetch(`/api/admin/harness/${c.interviewId}/assess`, { method: 'POST' }).then((r) => r.json())
      if (!a.summary) throw new Error(a.error || 'assessment failed')
      update(personaId, { stage: 'done', summary: a.summary, results: a.results })
    } catch (e) {
      update(personaId, { stage: 'error', error: e instanceof Error ? e.message : String(e) })
    }
  }, [])

  const runSuite = useCallback(async (ids: string[], conc: number) => {
    if (!ids.length) return
    setRunning(true)
    runsRef.current = ids.map((id) => ({ personaId: id, stage: 'queued' as const }))
    setRuns(runsRef.current)
    window.__levl1HarnessSuite = { done: false, passed: 0, total: ids.length, runs: runsRef.current }
    const queue = [...ids]
    await Promise.all(Array.from({ length: Math.max(1, Math.min(3, conc)) }, async () => { while (queue.length) await runOne(queue.shift()!) }))
    const passed = runsRef.current.filter((r) => r.summary?.pass).length
    window.__levl1HarnessSuite = { done: true, passed, total: ids.length, runs: runsRef.current }
    setRunning(false)
  }, [runOne])

  // Run options from the URL apply to manual runs too: ?seed= ?voice= ?length=full
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    seedRef.current = q.get('seed')
    voiceRef.current = q.get('voice')
    lengthRef.current = q.get('length')
  }, [])

  // CI / deep link: ?auto=all | ?auto=01-strong,04-nervous-pauses &concurrency=2
  useEffect(() => {
    if (!personas.length || running || runs.length) return
    const q = new URLSearchParams(window.location.search)
    const auto = q.get('auto')
    if (!auto) return
    if (q.get('mode') === 'demo') { modeRef.current = 'demo'; setMode('demo') }
    const ids = auto === 'all' ? personas.map((p) => p.id) : auto.split(',').filter((id) => personas.some((p) => p.id === id))
    void runSuite(ids, Number(q.get('concurrency')) || 2)
  }, [personas, running, runs.length, runSuite])

  async function signOut() { await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {}); router.push('/admin/login'); router.refresh() }
  const passed = runs.filter((r) => r.summary?.pass).length
  const finished = runs.filter((r) => r.stage === 'done' || r.stage === 'error').length
  const failingAssertions = Array.from(new Set(runs.flatMap((r) => r.summary?.failed ?? [])))

  return (
    <Shell onSignOut={signOut}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--lv-text)', margin: 0 }}>Interviewer Test Harness</h1>
        <span style={{ fontSize: 12, color: 'var(--lv-warning)', fontWeight: 700 }}>TEST RUNS — isolated sandbox data, never real candidates</span>
      </div>
      <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: '8px 0 18px', maxWidth: 820, lineHeight: 1.6 }}>
        Runs the real interview room (turn-taking, follow-ups, memory, closing, scoring, report) against simulated candidates.
        Only the candidate&apos;s voice and the interviewer&apos;s audio playback are simulated. Each run takes about 8-15 minutes.
      </p>
      {!enabled && <Card><div style={{ padding: 16, fontSize: 13 }}>The harness is disabled (INTERVIEW_HARNESS_ENABLED=0 or the sandbox is off).</div></Card>}

      {enabled && (
        <Card>
          <div style={{ padding: 16, display: 'grid', gap: 10 }}>
            {personas.map((p) => (
              <label key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13 }}>
                <input type="checkbox" checked={!!selected[p.id]} disabled={running} onChange={(e) => setSelected((s) => ({ ...s, [p.id]: e.target.checked }))} />
                <span><strong style={{ color: 'var(--lv-text)' }}>{p.name}</strong> <span style={{ color: 'var(--lv-text-subtle)' }}>({p.id} · expect {p.scoreBand[0]}-{p.scoreBand[1]})</span><br /><span style={{ color: 'var(--lv-text-muted)' }}>{p.summary}</span></span>
              </label>
            ))}
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 6 }}>
              <button disabled={running} onClick={() => runSuite(personas.filter((p) => selected[p.id]).map((p) => p.id), concurrency)}
                style={{ background: 'var(--lv-brand)', color: 'var(--lv-text)', border: 'none', borderRadius: 8, padding: '10px 18px', fontSize: 14, fontWeight: 700, cursor: running ? 'default' : 'pointer', opacity: running ? 0.6 : 1 }}>
                {running ? `Running… ${finished}/${runs.length}` : `Run ${Object.values(selected).filter(Boolean).length} persona(s)`}
              </button>
              <label style={{ fontSize: 13, color: 'var(--lv-text-muted)' }}>Run as{' '}
                <select value={mode} disabled={running} onChange={(e) => setMode(e.target.value as 'production' | 'demo')} style={{ background: 'var(--lv-surface)', color: 'var(--lv-text-body)', border: '1px solid var(--lv-border-control)', borderRadius: 6 }}>
                  <option value="production">Candidate interview (production flow)</option>
                  <option value="demo">Public demo (demo-gallery flow)</option>
                </select>
              </label>
              <label style={{ fontSize: 13, color: 'var(--lv-text-muted)' }}>In parallel{' '}
                <select value={concurrency} disabled={running} onChange={(e) => setConcurrency(Number(e.target.value))} style={{ background: 'var(--lv-surface)', color: 'var(--lv-text-body)', border: '1px solid var(--lv-border)', borderRadius: 6 }}>
                  {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
          </div>
        </Card>
      )}

      {runs.length > 0 && (
        <>
          <SectionTitle>
            Results ({mode === 'demo' ? 'public demo flow' : 'candidate flow'}): {passed}/{runs.length} personas passed{failingAssertions.length ? ` · failing: ${failingAssertions.join(', ')}` : ''}
          </SectionTitle>
          <Card>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <tbody>
                {runs.map((r) => {
                  const p = personas.find((x) => x.id === r.personaId)
                  return (
                    <tr key={r.personaId}>
                      <td style={cell}>
                        <button onClick={() => setOpen(open === r.personaId ? null : r.personaId)} style={{ all: 'unset', cursor: 'pointer', color: 'var(--lv-brand-text)', fontWeight: 700 }}>{p?.name ?? r.personaId}</button>
                        <div style={{ color: 'var(--lv-text-subtle)', fontSize: 12 }}>{r.interviewId ? <a href={`/admin/interview-sandbox/${r.interviewId}`} style={{ color: 'var(--lv-text-subtle)' }}>run {r.interviewId.slice(-6)}</a> : ''}{r.seed ? ` · seed ${r.seed}` : ''}</div>
                      </td>
                      <td style={cell}>{r.stage === 'done' ? <span style={{ color: r.summary?.pass ? 'var(--lv-success)' : 'var(--lv-danger)', fontWeight: 700 }}>{r.summary?.pass ? 'PASS' : 'FAIL'} {r.summary?.passed}/{r.summary?.total}</span> : r.stage === 'error' ? <span style={{ color: 'var(--lv-danger)', fontWeight: 700 }}>ERROR</span> : <span style={{ color: 'var(--lv-warning)' }}>{r.stage}…</span>}</td>
                      <td style={cell}>{r.summary?.score != null ? `score ${r.summary.score}` : ''}{r.error ? <span style={{ color: 'var(--lv-danger)' }}>{r.error}</span> : ''}{r.summary?.failed?.length ? <div style={{ color: 'var(--lv-danger)' }}>{r.summary.failed.join(', ')}</div> : null}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
          {open && (() => {
            const r = runs.find((x) => x.personaId === open)
            if (!r?.results) return null
            return (
              <div style={{ marginTop: 12 }}><Card><div style={{ padding: 14, display: 'grid', gap: 10 }}>
                {r.results.map((a, i) => (
                  <div key={i} style={{ fontSize: 13, borderLeft: `3px solid ${tone(a.status)}`, paddingLeft: 10 }}>
                    <div><strong style={{ color: tone(a.status) }}>{a.status.toUpperCase()}</strong> <span style={{ color: 'var(--lv-text-body)' }}>{a.label}</span> <span style={{ color: 'var(--lv-text-subtle)' }}>({a.method}{a.turn ? `, turn ${a.turn}` : ''})</span></div>
                    <div style={{ color: 'var(--lv-text-muted)' }}>{a.detail}</div>
                    {a.excerpt && <div style={{ color: 'var(--lv-text-body)', fontFamily: 'var(--font-mono, monospace)', fontSize: 12, marginTop: 2 }}>{a.excerpt}</div>}
                  </div>
                ))}
              </div></Card></div>
            )
          })()}
        </>
      )}

      {/* The real interview rooms, running headless-ish (visible small so they keep animating). */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 18 }}>
        {runs.filter((r) => r.interviewId && (r.stage === 'interviewing' || r.stage === 'reporting')).map((r) => (
          <div key={r.interviewId} style={{ width: 320, height: 200, overflow: 'hidden', border: '1px solid var(--lv-border)', borderRadius: 6 }}>
            <iframe title={`harness ${r.personaId}`} src={r.url ?? `/interview/${r.interviewId}?harness=1`} style={{ width: 1280, height: 800, border: 0, transform: 'scale(0.25)', transformOrigin: '0 0' }} />
          </div>
        ))}
      </div>
    </Shell>
  )
}
