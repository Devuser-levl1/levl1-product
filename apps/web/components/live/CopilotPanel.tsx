'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Pencil, Trash2, X } from 'lucide-react'
import { Alert, Button, Input, LoadingBlock, Select, Textarea } from '@/components/screen/ui'
import type { RoomClient, RoomState } from '@/lib/screen/live/room-client'
import type { InterviewerData } from './LivePage'
import { IdentityCheck } from './AdmitCard'
import { BriefCard, clockOf, CoverageList, h3, muted } from './parts'

// ── The interviewer's private panel ────────────────────────────────────────
// One idea at a time at the top; everything else a tab away. The candidate's
// browser never receives any of this (lib/screen/live/view.ts).

type Tab = 'now' | 'resume' | 'notes' | 'transcript' | 'checks'

export function CopilotPanel({ room, s, view, token }: { room: RoomClient; s: RoomState; view: InterviewerData; token: string }) {
  const [tab, setTab] = useState<Tab>(view.status === 'live' ? 'now' : 'resume')
  const p = s.panel ?? view.panel
  const flags = p.integrity.events.filter((e) => e.nudge && !e.reviewedBy).length
  useEffect(() => { if (s.status === 'live') setTab((t) => (t === 'resume' ? 'now' : t)) }, [s.status])
  const tabs: [Tab, string][] = [['now', 'Now'], ['resume', 'Résumé'], ['notes', 'Notes'], ['transcript', 'Transcript'], ['checks', flags ? `Checks (${flags})` : 'Checks']]
  return (
    <aside className="live-panel" aria-label="Your private panel" style={{ width: 380, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0, borderLeft: '1px solid var(--lv-border)', background: 'var(--lv-surface)' }}>
      <div style={{ padding: '10px 12px 0' }}>
        <p style={{ fontSize: 12, color: 'var(--lv-text-muted)', margin: '0 4px 6px' }}>Only interviewers see this panel</p>
        <div role="tablist" aria-label="Interviewer panel" style={{ display: 'flex', gap: 2, borderBottom: '1px solid var(--lv-border)' }}>
          {tabs.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}
            style={{ padding: '8px 8px', minHeight: 36, fontSize: 13, fontWeight: tab === k ? 600 : 500, background: 'none', border: 'none', borderBottom: `2px solid ${tab === k ? 'var(--lv-brand)' : 'transparent'}`, marginBottom: -1, color: k === 'checks' && flags ? 'var(--lv-warning)' : tab === k ? 'var(--lv-text)' : 'var(--lv-text-muted)', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>{l}</button>)}
        </div>
      </div>
      {s.nudges.length > 0 && (
        <div aria-live="polite" style={{ padding: '10px 12px 0' }}>
          {s.nudges.slice(0, 1).map((n) => (
            <div key={n.id} style={{ display: 'flex', gap: 10, padding: '10px 12px', border: '1px solid var(--lv-warning-border)', background: 'var(--lv-warning-soft)', borderRadius: 6 }}>
              <AlertTriangle size={16} color="var(--lv-warning)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--lv-text-body)' }}>
                <strong style={{ color: 'var(--lv-text)' }}>{n.label}</strong>{n.detail ? `. ${n.detail.replace(/[.\s]+$/, '')}.` : '.'}
                {n.advice && <div style={{ marginTop: 3 }}>{n.advice}</div>}
              </div>
              <button type="button" className="lv-btn lv-btn--ghost lv-btn--icon lv-btn--sm" aria-label="Seen, dismiss" onClick={() => room.dismissNudge(n.id)}><X size={14} /></button>
            </div>
          ))}
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 16 }}>
        {tab === 'now' && <Now room={room} s={s} view={view} />}
        {tab === 'resume' && <Resume room={room} s={s} view={view} />}
        {tab === 'notes' && <Notes room={room} s={s} view={view} />}
        {tab === 'transcript' && <Transcript s={s} />}
        {tab === 'checks' && <Checks room={room} s={s} view={view} token={token} />}
      </div>
    </aside>
  )
}

function Now({ room, s, view }: { room: RoomClient; s: RoomState; view: InterviewerData }) {
  const p = s.panel ?? view.panel
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const open = p.suggestions.filter((x) => x.status === 'new')
  const top = open[0]
  const ask = async (key: string, body: Record<string, unknown>) => { setBusy(key); setError(null); setError(await room.act('suggest', body)); setBusy(null) }
  const left = view.competencies.filter((c) => c.tier === 'must' && p.coverage[c.rubricId]?.depth !== 'evidenced').length
  const next = p.brief.data?.questions.find((q) => !q.used)
  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <section aria-live="polite">
        {top ? (
          <div style={{ borderRadius: 8, background: 'var(--lv-brand-soft)', padding: 16 }}>
            <p style={{ margin: 0, fontSize: 17, lineHeight: 1.45, fontWeight: 500, color: 'var(--lv-text)' }}>{top.text}</p>
            {top.why && <p style={{ ...muted, margin: '8px 0 0', color: 'var(--lv-text-body)' }}>{top.why}</p>}
            <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
              <Button size="sm" onClick={() => void room.act('suggestion', { id: top.id, status: 'used' })}>Asked it</Button>
              <Button size="sm" variant="secondary" onClick={() => void room.act('suggestion', { id: top.id, status: 'dismissed' })}>Skip</Button>
            </div>
          </div>
        ) : (
          <div style={{ borderRadius: 8, background: 'var(--lv-surface-sunken)', padding: 16 }}>
            <p style={{ ...muted, color: 'var(--lv-text-body)' }}>{s.status !== 'live' ? 'Suggestions start once the interview does.' : s.assist === 'thinking' ? 'Listening to that answer…' : 'No follow-up needed right now. One appears here when an answer leaves something worth asking.'}</p>
            {next && <p style={{ ...muted, marginTop: 8 }}>Next from their résumé: <span style={{ color: 'var(--lv-text)' }}>{next.question}</span></p>}
          </div>
        )}
        {s.assist === 'trouble' && <p role="status" style={{ ...muted, color: 'var(--lv-warning)', marginTop: 8 }}>The assistant isn&apos;t responding. Carry on; it will catch up.</p>}
        {!s.transcriptOk && <p role="status" style={{ ...muted, color: 'var(--lv-warning)', marginTop: 8 }}>The live transcript has paused, so suggestions may stop. Take a few notes yourself. Audio is still being recorded.</p>}
      </section>
      <form onSubmit={(e) => { e.preventDefault(); if (topic.trim()) void ask('topic', { topic }).then(() => setTopic('')) }} style={{ display: 'flex', gap: 6 }}>
        <Input aria-label="Get a question about" placeholder="Get a question about…" value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} />
        <Button type="submit" variant="secondary" loading={busy === 'topic'} disabled={!topic.trim() || !!busy}>Suggest</Button>
      </form>
      {error && <Alert tone="warning">{error}</Alert>}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}><h2 style={h3}>Covered so far</h2><span style={{ fontSize: 12, color: left ? 'var(--lv-text-muted)' : 'var(--lv-success)' }}>{left ? `${left} must-have${left === 1 ? '' : 's'} to go` : 'All must-haves covered'}</span></div>
        <CoverageList items={view.competencies} coverage={p.coverage} busy={busy} onToggle={(id, covered) => void room.act('coverage', { rubricId: id, covered })} onSuggest={(id) => void ask(id, { rubricId: id })} />
      </section>
      <TaskBox room={room} s={s} view={view} />
      {open.length > 1 && <section><h2 style={h3}>Earlier ideas</h2><ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{open.slice(1, 5).map((x) => <li key={x.id} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', padding: '8px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 13, lineHeight: 1.5, color: 'var(--lv-text-body)' }}><span style={{ flex: 1 }}>{x.text}</span><button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" onClick={() => void room.act('suggestion', { id: x.id, status: 'used' })}>Asked</button></li>)}</ul></section>}
    </div>
  )
}

/** Put a task in front of the candidate, or bring back what they wrote earlier. */
function TaskBox({ room, s, view }: { room: RoomClient; s: RoomState; view: InterviewerData }) {
  const [text, setText] = useState(s.surface?.prompt ?? '')
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const load = async (k: string) => setError(await room.act('surface', { load: k }))
  if (!open) return <div><Button size="sm" variant="tertiary" onClick={() => setOpen(true)}>Give them a task{view.earlier.code.length ? ' or open earlier code' : ''}</Button></div>
  return (
    <section style={{ display: 'grid', gap: 8 }}>
      <h2 style={h3}>Task the candidate sees</h2>
      <Textarea aria-label="Task the candidate sees" rows={4} maxLength={4000} value={text} placeholder="Describe the problem. It appears above the editor or whiteboard." onChange={(e) => setText(e.target.value)} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <Button size="sm" onClick={async () => setError(await room.act('surface', { prompt: text, surface: s.surface?.surface === 'board' ? 'board' : 'code' }))}>Show it</Button>
        {s.surface?.prompt && <Button size="sm" variant="secondary" onClick={async () => { setText(''); setError(await room.act('surface', { prompt: '' })) }}>Remove it</Button>}
        {view.earlier.code.includes('solve') && <Button size="sm" variant="secondary" onClick={() => void load('solve')}>Open their take-home code</Button>}
        {view.earlier.code.includes('screen') && <Button size="sm" variant="secondary" onClick={() => void load('screen')}>Open their screening code</Button>}
      </div>
      <p style={{ ...muted, fontSize: 12 }}>Opening earlier code replaces what is in the editor.</p>
      {error && <Alert tone="warning">{error}</Alert>}
    </section>
  )
}

function Resume({ room, s, view }: { room: RoomClient; s: RoomState; view: InterviewerData }) {
  const b = (s.panel ?? view.panel).brief
  const [full, setFull] = useState(false)
  const name = (id: string | null) => view.competencies.find((c) => c.rubricId === id)?.name
  if (full) return <div><Button size="sm" variant="tertiary" onClick={() => setFull(false)}>Back to questions</Button><pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--lv-font-sans)', fontSize: 13, lineHeight: 1.6, color: 'var(--lv-text-body)' }}>{view.candidate.resume}</pre></div>
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><h2 style={h3}>Questions for {view.candidate.name.split(' ')[0]}</h2>{view.candidate.resume && <Button size="sm" variant="tertiary" onClick={() => setFull(true)}>Read the résumé</Button>}</div>
      {b.data ? <ul style={{ margin: 0, padding: 0 }}>{[...b.data.questions].sort((x, y) => Number(!!x.used) - Number(!!y.used)).map((q) => <BriefCard key={q.id} q={q} dense name={name(q.rubricId)} onUsed={(used) => void room.act('brief_used', { id: q.id, used })} />)}</ul>
        : b.status === 'failed' ? <Alert tone="warning" action={<Button size="sm" variant="secondary" onClick={() => void room.act('brief')}>Try again</Button>}>We couldn&apos;t prepare these questions.</Alert>
        : <LoadingBlock label="Reading the résumé against the role…" />}
    </div>
  )
}

function Notes({ room, s, view }: { room: RoomClient; s: RoomState; view: InterviewerData }) {
  const p = s.panel ?? view.panel
  const [text, setText] = useState(''), [rubric, setRubric] = useState('')
  const [edit, setEdit] = useState<{ id: string; text: string } | null>(null)
  const name = (id: string | null) => view.competencies.find((c) => c.rubricId === id)?.name ?? 'General'
  const groups = Array.from(new Set(p.notes.map((n) => n.rubricId))).sort((a, b) => view.competencies.findIndex((c) => c.rubricId === a) - view.competencies.findIndex((c) => c.rubricId === b))
  const add = async () => { if (!text.trim()) return; const t = text; setText(''); if (await room.act('note', { text: t, rubricId: rubric || undefined })) setText(t) }
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'grid', gap: 8 }}>
        <Textarea aria-label="Your note" rows={2} placeholder="Add your own note. Press Enter to save." value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void add() } }} />
        <div style={{ display: 'flex', gap: 6 }}>
          <Select aria-label="About which competency" value={rubric} onChange={(e) => setRubric(e.target.value)}><option value="">General</option>{view.competencies.map((c) => <option key={c.rubricId} value={c.rubricId}>{c.name}</option>)}</Select>
          <Button variant="secondary" disabled={!text.trim()} onClick={add}>Add</Button>
        </div>
      </div>
      {!p.notes.length && <p style={muted}>The assistant writes short notes here as the candidate talks. Correct or delete anything it gets wrong.</p>}
      {groups.map((g) => (
        <section key={g ?? 'general'}>
          <h2 style={h3}>{name(g)}</h2>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
            {p.notes.filter((n) => n.rubricId === g).map((n) => (
              <li key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--lv-border)' }}>
                {edit?.id === n.id
                  ? <div style={{ display: 'grid', gap: 6 }}><Textarea aria-label="Edit note" rows={3} value={edit.text} onChange={(e) => setEdit({ id: n.id, text: e.target.value })} /><div style={{ display: 'flex', gap: 6 }}><Button size="sm" onClick={async () => { await room.act('note', { id: n.id, text: edit.text }); setEdit(null) }}>Save</Button><Button size="sm" variant="secondary" onClick={() => setEdit(null)}>Cancel</Button></div></div>
                  : <div style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
                      <p style={{ flex: 1, margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--lv-text)' }}>{n.text}<span style={{ color: 'var(--lv-text-muted)' }}> {n.author === 'copilot' ? (n.edited ? 'AI note, edited' : 'AI note') : n.authorName}{n.refSeq ? `, ${moment(s, n.refSeq)}` : ''}</span></p>
                      {(n.mine || n.author === 'copilot') && <><button type="button" className="lv-btn lv-btn--ghost lv-btn--icon lv-btn--sm" aria-label="Edit note" onClick={() => setEdit({ id: n.id, text: n.text })}><Pencil size={13} /></button><button type="button" className="lv-btn lv-btn--ghost lv-btn--icon lv-btn--sm" aria-label="Delete note" onClick={() => void room.act('note', { id: n.id, delete: true })}><Trash2 size={13} /></button></>}
                    </div>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
const moment = (s: RoomState, seq: number) => { const u = s.utterances.find((x) => x.seq === seq); return u ? clockOf(u.at, s.startedAt) : '' }

function Transcript({ s }: { s: RoomState }) {
  const end = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  // Follow the conversation unless the interviewer has scrolled up to read.
  useEffect(() => { const el = box.current?.parentElement; if (!el) return; const f = () => { stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }; el.addEventListener('scroll', f); return () => el.removeEventListener('scroll', f) }, [])
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: 'end' }) }, [s.utterances.length, s.interim?.text])
  return (
    <div ref={box} style={{ display: 'grid', gap: 12 }}>
      {!s.utterances.length && !s.interim && <p style={muted}>What everyone says appears here, with times.</p>}
      {s.utterances.map((u) => (
        <div key={u.seq} style={{ fontSize: 13, lineHeight: 1.55 }}>
          <div style={{ color: 'var(--lv-text-muted)', fontSize: 12 }}><span style={{ fontFamily: 'var(--lv-font-mono)' }}>{clockOf(u.at, s.startedAt)}</span> {u.name}</div>
          <div style={{ color: u.speaker === 'candidate' ? 'var(--lv-text)' : 'var(--lv-text-muted)' }}>{u.text}</div>
        </div>
      ))}
      {s.interim && <div style={{ fontSize: 13, lineHeight: 1.55, color: 'var(--lv-text-muted)' }}><span style={{ fontSize: 12 }}>{s.interim.who}</span><br />{s.interim.text}…</div>}
      <div ref={end} />
    </div>
  )
}

function Checks({ room, s, view, token }: { room: RoomClient; s: RoomState; view: InterviewerData; token: string }) {
  const p = s.panel ?? view.panel
  const [all, setAll] = useState(false)
  const shown = p.integrity.events.filter((e) => all || e.nudge).slice().reverse()
  const minor = p.integrity.events.filter((e) => !e.nudge).length
  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <section style={{ display: 'grid', gap: 10 }}>
        <h2 style={h3}>Same person as before?</h2>
        {s.candidate?.checkedIn || view.identity.hasCheckinPhoto ? <IdentityCheck token={token} size={120} verdict={p.identityVerdict} onVerdict={(v) => void room.act('identity', { verdict: v })} /> : <p style={muted}>The candidate hasn&apos;t checked in yet.</p>}
      </section>
      <section>
        <h2 style={h3}>Things to look at</h2>
        <p style={{ ...muted, margin: '4px 0 6px' }}>Prompts for your attention, not findings. They don&apos;t affect any score.</p>
        {!shown.length && <p style={{ ...muted, color: 'var(--lv-text-body)' }}>Nothing so far.</p>}
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {shown.slice(0, 40).map((e) => (
            <li key={e.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 13, lineHeight: 1.5, opacity: e.reviewedBy ? 0.65 : 1 }}>
              <div style={{ display: 'flex', gap: 8 }}><span style={{ fontFamily: 'var(--lv-font-mono)', fontSize: 12, color: 'var(--lv-text-muted)' }}>{clockOf(e.at, s.startedAt)}</span><strong style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{e.label}{e.count > 1 ? ` (${e.count} times)` : ''}</strong></div>
              {e.detail && <div style={{ color: 'var(--lv-text-body)', marginTop: 2 }}>{e.detail}</div>}
              {e.advice && e.nudge && <div style={{ color: 'var(--lv-text-muted)', marginTop: 2 }}>{e.advice}</div>}
              {e.nudge && (e.reviewedBy ? <span style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>Seen by {e.reviewedBy}</span> : <button type="button" className="lv-btn lv-btn--ghost lv-btn--sm" style={{ marginLeft: -8 }} onClick={() => void room.act('integrity_seen', { ids: e.ids })}>Mark as seen</button>)}
            </li>
          ))}
        </ul>
        {minor > 0 && <Button size="sm" variant="tertiary" onClick={() => setAll((a) => !a)}>{all ? 'Hide minor signals' : `Show ${minor} minor signal${minor === 1 ? '' : 's'}`}</Button>}
      </section>
    </div>
  )
}
