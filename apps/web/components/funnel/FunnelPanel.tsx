'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, MoreHorizontal } from 'lucide-react'
import { ActionBar, Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, LoadingBlock, Modal, Select, Textarea } from '@/components/screen/ui'
import { DEFAULT_GATE, STAGE_KEYS, STAGE_NAME, type FunnelStage, type StageKey } from '@/lib/screen/funnel/config'
import type { FunnelCandidate } from '@/lib/screen/funnel/server'
import { ScheduleModal, type Person, type ScheduleTarget } from '@/components/live/ScheduleModal'
import { RecBadge } from '@/components/live/parts'

// ── A role's funnel: compose the stages, then move people through them ─────

interface Data { configured: boolean; stages: FunnelStage[]; solveReady: boolean; candidates: FunnelCandidate[]; canEdit: boolean }
const WHAT: Record<StageKey, string> = { screen: 'An AI-led first interview.', solve: 'A real-world task on their own time, then a short defense. Optional.', interview: 'Your interviewers, live, with AI assistance.' }

export function FunnelPanel({ positionId, onOpenSolve, onOpenCandidates }: { positionId: string; onOpenSolve: () => void; onOpenCandidates: () => void }) {
  const [d, setD] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  const [sched, setSched] = useState<ScheduleTarget | null>(null)
  const [ask, setAsk] = useState<{ c: FunnelCandidate; action: 'advance' | 'stop'; why: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await fetch(`/api/positions/${positionId}/funnel`, { cache: 'no-store' }).catch(() => null)
    const j = await r?.json().catch(() => ({}))
    if (r?.ok) { setD(j as Data); setError(null) } else setError(j?.error ?? 'We couldn\'t load the funnel. Refresh to try again.')
  }, [positionId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { fetch('/api/live/interviews', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setPeople(j.people) }).catch(() => {}) }, [])

  const move = async (c: FunnelCandidate, action: string, note = '') => {
    setBusy(c.id)
    const r = await fetch(`/api/positions/${positionId}/funnel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidateId: c.id, action, note }) }).catch(() => null)
    const j = await r?.json().catch(() => ({}))
    setBusy(null)
    if (r?.ok) { setD(j as Data); setError(null); setAsk(null); return }
    // Past an unmet bar: the server says why and asks for a reason.
    if (r?.status === 400 && action === 'advance' && !note) { setAsk({ c, action: 'advance', why: j.error }); return }
    setError(j?.error ?? 'That didn\'t work. Try again.')
  }
  if (!d) return error ? <Alert tone="danger">{error}</Alert> : <LoadingBlock label="Loading the funnel…" />
  const cols: (StageKey | 'done')[] = [...d.stages.map((s) => s.key), 'done']
  const openSchedule = (c: FunnelCandidate) => setSched({ candidateId: c.id, candidateName: c.name, ...(c.live?.status === 'scheduled' ? { existing: { id: c.live.id, scheduledAt: c.live.scheduledAt, durationMinutes: c.live.durationMinutes, interviewers: c.live.interviewers, changeNote: c.live.changeRequest?.note } } : {}) })

  return (
    <div style={{ display: 'grid', gap: 24 }}>
      {error && <Alert tone="danger">{error}</Alert>}
      <Card title="Stages for this role" subtitle={d.configured ? undefined : 'Nobody has set this up yet, so these stages are guessed from how the role is used.'} actions={d.canEdit && !editing && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>{d.configured ? 'Change' : 'Set up'}</Button>}>
        {editing ? <Composer d={d} positionId={positionId} onOpenSolve={onOpenSolve} onClose={() => setEditing(false)} onSaved={(x) => { setD(x); setEditing(false) }} /> : (
          <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', fontSize: 14 }}>
            {d.stages.map((s, i) => <li key={s.key} style={{ display: 'flex', gap: 10, alignItems: 'center' }}><span><strong style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{STAGE_NAME[s.key]}</strong><span style={{ color: 'var(--lv-text-muted)' }}> {s.gate.mode === 'score' ? `moves on at ${s.gate.minScore}+` : 'you decide who moves on'}</span></span>{i < d.stages.length - 1 && <ArrowRight size={15} color="var(--lv-text-muted)" aria-label="then" />}</li>)}
          </ol>
        )}
      </Card>
      {!d.candidates.length ? <EmptyState title="No candidates yet" description="Add candidates to this role and they'll appear here, at the first stage." action={<Button onClick={onOpenCandidates}>Go to candidates</Button>} /> : cols.map((k) => {
        const list = d.candidates.filter((c) => c.stage === k && c.status === 'active')
        return (
          <section key={k} aria-label={STAGE_NAME[k]}>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 4px', color: 'var(--lv-text)' }}>{STAGE_NAME[k]} <span style={{ fontWeight: 400, color: 'var(--lv-text-muted)' }}>{list.length}</span></h3>
            {!list.length ? <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: '6px 0 0' }}>{k === 'done' ? 'Candidates who finish every stage wait here for your decision.' : 'Nobody is here right now.'}</p>
              : <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{list.map((c) => <Candidate key={c.id} c={c} stages={d.stages} canEdit={d.canEdit} busy={busy === c.id} solveReady={d.solveReady} onMove={move} onStop={() => setAsk({ c, action: 'stop', why: 'They stay on record and you can resume them later. Nothing is sent to the candidate.' })} onSchedule={() => openSchedule(c)} onSolve={onOpenSolve} onScreen={onOpenCandidates} />)}</ul>}
          </section>
        )
      })}
      {d.candidates.some((c) => c.status === 'stopped') && <section aria-label="Stopped">
        <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 4px', color: 'var(--lv-text)' }}>Stopped <span style={{ fontWeight: 400, color: 'var(--lv-text-muted)' }}>{d.candidates.filter((c) => c.status === 'stopped').length}</span></h3>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{d.candidates.filter((c) => c.status === 'stopped').map((c) => <li key={c.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 14 }}><span style={{ flex: 1 }}>{c.name}<span style={{ color: 'var(--lv-text-muted)' }}> at {STAGE_NAME[c.stage]}. {[...c.history].reverse().find((h) => h.to === 'stopped')?.note}</span></span>{d.canEdit && <Button size="sm" variant="ghost" onClick={() => void move(c, 'resume')}>Resume</Button>}</li>)}</ul>
      </section>}
      {sched && <ScheduleModal target={sched} people={people} onClose={() => setSched(null)} onDone={() => void load()} />}
      {ask && <Reason key={ask.c.id + ask.action} ask={ask} busy={busy === ask.c.id} onClose={() => setAsk(null)} onSave={(n) => void move(ask.c, ask.action, n)} />}
    </div>
  )
}

function Reason({ ask, busy, onClose, onSave }: { ask: { c: FunnelCandidate; action: string; why: string }; busy: boolean; onClose: () => void; onSave: (n: string) => void }) {
  const [n, setN] = useState('')
  return (
    <Modal open size="sm" onClose={onClose} title={ask.action === 'stop' ? `Stop ${ask.c.name}?` : `Move ${ask.c.name} on?`} description={ask.why}
      footer={<ActionBar><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={ask.action === 'stop' ? 'destructive' : 'primary'} loading={busy} disabled={n.trim().length < 3} onClick={() => onSave(n.trim())}>{ask.action === 'stop' ? 'Stop' : 'Move on'}</Button></ActionBar>}>
      <Field label="Reason" hint="Kept in this candidate's history."><Textarea rows={2} value={n} maxLength={500} onChange={(e) => setN(e.target.value)} /></Field>
    </Modal>
  )
}

function Candidate({ c, stages, canEdit, busy, solveReady, onMove, onStop, onSchedule, onSolve, onScreen }: { c: FunnelCandidate; stages: FunnelStage[]; canEdit: boolean; busy: boolean; solveReady: boolean; onMove: (c: FunnelCandidate, a: string) => void; onStop: () => void; onSchedule: () => void; onSolve: () => void; onScreen: () => void }) {
  const [more, setMore] = useState(false)
  const at = c.stage, r = at !== 'done' ? c.results[at] : undefined
  const idle = !r || r.state === 'not_started' || r.state === 'stopped'
  const last = c.history[c.history.length - 1]
  const note = c.gate === 'review' ? `Needs a look: ${r?.review.join(', ').toLowerCase() || 'no score'}` : c.gate === 'below' ? 'Below the score you set. Your call.' : null
  // The one next step for where they are.
  const next = at === 'done' || !canEdit ? null
    : at === 'interview' && idle ? <Button size="sm" onClick={onSchedule}>Schedule</Button>
    : at === 'interview' && c.live?.status === 'scheduled' ? <Button size="sm" variant="secondary" onClick={onSchedule}>{c.live.changeRequest ? 'Pick a new time' : 'Change time'}</Button>
    : at === 'solve' && idle ? <Button size="sm" onClick={onSolve}>{solveReady ? 'Send the task' : 'Set up the task'}</Button>
    : at === 'screen' && idle ? <Button size="sm" onClick={onScreen}>Invite</Button>
    : r?.state === 'finished' ? <Button size="sm" loading={busy} onClick={() => onMove(c, 'advance')}>Move on</Button> : null
  return (
    <li style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '12px 0', borderBottom: '1px solid var(--lv-border)', flexWrap: 'wrap' }}>
      <div style={{ flex: '1 1 220px', minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--lv-text)' }}>{c.name}</div>
        <div style={{ fontSize: 13, color: c.live?.changeRequest ? 'var(--lv-warning)' : note ? 'var(--lv-warning)' : 'var(--lv-text-muted)', lineHeight: 1.5 }}>
          {c.live?.changeRequest && at === 'interview' ? `Asked for another time: “${c.live.changeRequest.note}”` : note ?? (at === 'done' ? 'Finished every stage' : `${r?.label ?? 'Not started'}${c.live && at === 'interview' ? ` for ${new Date(c.live.scheduledAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}`)}
          {last?.how === 'score' && last.to === at && <span style={{ color: 'var(--lv-text-muted)' }}> Moved here by score: {last.note}.</span>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13 }}>
        {stages.map((s) => { const x = c.results[s.key]; if (!x || x.state !== 'finished') return null
          const body = <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span style={{ color: 'var(--lv-text-muted)' }}>{STAGE_NAME[s.key]}</span>{x.score !== null && <strong style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{x.score}</strong>}{x.recommendation ? <RecBadge rec={x.recommendation} /> : x.review.length ? <Badge tone="warning">Review</Badge> : null}</span>
          return x.href ? <Link key={s.key} href={x.href} style={{ textDecoration: 'none' }} aria-label={`Open ${c.name}'s ${STAGE_NAME[s.key]} result`}>{body}</Link> : <span key={s.key}>{body}</span> })}
      </div>
      {canEdit && <div style={{ display: 'flex', gap: 4, alignItems: 'center', position: 'relative' }}>
        {next}
        <Button size="sm" variant="ghost" iconOnly aria-label={`More for ${c.name}`} aria-expanded={more} onClick={() => setMore((m) => !m)}><MoreHorizontal size={16} /></Button>
        {more && <div role="menu" onMouseLeave={() => setMore(false)} onKeyDown={(e) => { if (e.key === 'Escape') setMore(false) }} style={{ position: 'absolute', right: 0, top: 'calc(100% + 4px)', zIndex: 10, minWidth: 190, background: 'var(--lv-surface)', border: '1px solid var(--lv-border)', borderRadius: 6, boxShadow: 'var(--lv-shadow-lg)', padding: 4 }}>
          {([...(at !== 'done' && r?.state !== 'finished' ? [['Move on without this stage', () => onMove(c, 'advance')]] : []), ...(at !== stages[0].key ? [['Send back a stage', () => onMove(c, 'back')]] : []), ['Stop this candidate', onStop]] as [string, () => void][]).map(([l, f]) => <button key={l} role="menuitem" type="button" className="lv-btn lv-btn--ghost lv-btn--sm" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => { setMore(false); f() }}>{l}</button>)}
        </div>}
      </div>}
    </li>
  )
}

function Composer({ d, positionId, onClose, onSaved, onOpenSolve }: { d: Data; positionId: string; onClose: () => void; onSaved: (d: Data) => void; onOpenSolve: () => void }) {
  const [on, setOn] = useState<Record<StageKey, boolean>>(() => Object.fromEntries(STAGE_KEYS.map((k) => [k, d.stages.some((s) => s.key === k)])) as Record<StageKey, boolean>)
  const [gate, setGate] = useState(() => Object.fromEntries(STAGE_KEYS.map((k) => [k, d.stages.find((s) => s.key === k)?.gate ?? { ...DEFAULT_GATE }])) as Record<StageKey, FunnelStage['gate']>)
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const chosen = STAGE_KEYS.filter((k) => on[k])
  const save = async () => {
    setBusy(true)
    const r = await fetch(`/api/positions/${positionId}/funnel`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stages: chosen.map((key) => ({ key, gate: gate[key] })) }) }).catch(() => null)
    const j = await r?.json().catch(() => ({}))
    setBusy(false)
    if (r?.ok) onSaved(j as Data); else setError(j?.error ?? 'That didn\'t save. Try again.')
  }
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      {STAGE_KEYS.map((k) => (
        <div key={k} style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', padding: '12px 0', borderBottom: '1px solid var(--lv-border)' }}>
          <div style={{ flex: '1 1 260px' }}><Checkbox checked={on[k]} onChange={(v) => setOn((x) => ({ ...x, [k]: v }))} description={WHAT[k]}>{STAGE_NAME[k]}</Checkbox></div>
          {on[k] && <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <Select aria-label={`After ${STAGE_NAME[k]}`} value={gate[k].mode} style={{ width: 'auto' }} onChange={(e) => setGate((g) => ({ ...g, [k]: { ...g[k], mode: e.target.value as 'manual' | 'score' } }))}><option value="manual">You decide who moves on</option><option value="score">Move on by score</option></Select>
            {gate[k].mode === 'score' && <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>at or above<Input aria-label={`Minimum ${STAGE_NAME[k]} score`} type="number" min={0} max={100} value={gate[k].minScore} style={{ width: 76 }} onChange={(e) => setGate((g) => ({ ...g, [k]: { ...g[k], minScore: Number(e.target.value) } }))} /></label>}
          </div>}
        </div>
      ))}
      <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', lineHeight: 1.55, margin: '10px 0 0' }}>Moving on by score never rejects anyone. Below the score, or when a result needs a closer look, the candidate waits for you. Invitations are always sent by you.</p>
      {on.solve && !d.solveReady && <p style={{ fontSize: 13, color: 'var(--lv-text-body)', margin: '6px 0 0' }}>{STAGE_NAME.solve} needs a task before you can send it. <button type="button" onClick={onOpenSolve} style={{ background: 'none', border: 'none', padding: 0, color: 'var(--lv-brand-text)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Set it up</button></p>}
      {error && <Alert tone="danger">{error}</Alert>}
      <ActionBar><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!chosen.length} onClick={save}>Save stages</Button></ActionBar>
    </div>
  )
}
