'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Pause, Play } from 'lucide-react'
import { Alert, Badge, Button, LoadingBlock, Page, TabPanel, Tabs } from '@/components/screen/ui'
import { LANGUAGE_LABEL, type WorkspaceLanguage } from '@/lib/screen/workspace/task'
import { TIER_INFO } from '@/lib/screen/rubrics/types'
import { LIVE_STATUS_LABEL, scaleLabel, type Competency, type Coverage, type LiveDraft } from '@/lib/screen/live/types'
import type { PanelResult } from '@/lib/screen/live/scorecard'
import type { LiveIntegrityView } from '@/lib/screen/live/integrity'
import type { UtteranceView } from '@/lib/screen/live/view'
import { PRODUCTS } from '@/config/site'
import { clockOf, h3, muted, RecBadge } from './parts'

// ── Review of one human-led interview (hiring team) ────────────────────────
// The people's verdict first, each score with its reason and its transcript
// moment; then the transcript with sound. Integrity sits apart from scores.

interface Card { name: string; email: string; status: 'none' | 'draft' | 'held' | 'submitted'; overall?: number | null; recommendation?: string | null; summary?: string; ratings?: { rubricId: string; score: number | null; note: string; refs: number[]; rating: string }[]; gate?: { failedMust: string[]; weakMust: string[]; unassessedMust: string[] } }
interface Rec { id: string; speaker: string; participantId: string; startedAt: string; durationMs: number }
interface Data {
  id: string; canEdit: boolean; held: boolean; status: string; endReason: string | null; round: number; scheduledAt: string; startedAt: string | null; endedAt: string | null
  candidate: { id: string; name: string; email: string }; position: { id: string; title: string; company: string }
  competencies: Competency[]; coverage: Coverage; result: PanelResult; scorecards: Card[]
  identity: { verdict: string | null; by: string | null; checkinName: string | null; hasCheckinPhoto: boolean; hasScreenPhoto: boolean }
  consent: { given: boolean; at: string | null; version: string | null; withdrawnAt: string | null }
  draft: { status: string | null; data: LiveDraft | null }
  notes: { id: string; authorName: string; ai: boolean; rubricId: string | null; text: string; refSeq: number | null }[]
  integrity: LiveIntegrityView; utterances: UtteranceView[]; recordings: Rec[]
  work: { language: string; code: string | null; board: string | null; prompt: string | null }
  purged: { media: string | null; transcript: string | null }
  audit: { at: string; action: string; actor: string; detail?: Record<string, unknown> }[]
}
const ACTION: Record<string, string> = { scheduled: 'Scheduled', rescheduled: 'Moved', cancelled: 'Cancelled', no_show: 'Marked as no-show', link_resent: 'New link sent', links_copied: 'Links viewed', change_requested: 'Asked for another time', started: 'Let the candidate in', identity_checked: 'Checked identity', security_code_matched: 'Confirmed the security code', security_code_mismatch: 'Reported a security code mismatch', surface: 'Changed the shared screen', ended: 'Ended the interview', reopened: 'Reopened the interview', scorecard_submitted: 'Submitted a scorecard', consent_withdrawn: 'Withdrew consent' }
const IDENTITY: Record<string, string> = { confirmed: 'Same person confirmed', unsure: 'The interviewer wasn\'t sure', different: 'The interviewer reported a different person' }

export function LiveReview({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'scores' | 'transcript' | 'checks' | 'history'>('scores')
  const [seek, setSeek] = useState<{ at: string; n: number } | null>(null)
  const load = useCallback(async () => {
    const r = await fetch(`/api/live/interviews/${id}`, { cache: 'no-store' }).catch(() => null)
    const j = await r?.json().catch(() => ({}))
    if (r?.status === 401) { window.location.href = `/signin?next=${encodeURIComponent(`/live/review/${id}`)}`; return }
    if (!r?.ok) { setError(j?.error ?? 'We couldn\'t load this interview.'); return }
    setD(j as Data)
  }, [id])
  useEffect(() => { void load() }, [load])
  const u = useMemo(() => new Map((d?.utterances ?? []).map((x) => [x.seq, x])), [d])
  if (!d) return <Page>{error ? <Alert tone="danger">{error}</Alert> : <LoadingBlock label="Loading the interview…" />}</Page>
  const res = d.result, done = d.status === 'completed'
  const goTo = (seq: number) => { const x = u.get(seq); if (!x) return; setTab('transcript'); setSeek({ at: x.at, n: Date.now() }) }
  const headline = d.endReason === 'consent_withdrawn' ? 'The candidate withdrew their consent' : !done ? `This interview is ${LIVE_STATUS_LABEL[d.status]?.toLowerCase() ?? d.status}` : !res.submitted ? 'Waiting for scorecards' : d.held ? 'Submit your own scorecard first' : res.split ? 'The panel disagrees' : null

  return (
    <Page style={{ maxWidth: 980 }}>
      <Link href={`/positions/${d.position.id}?tab=funnel`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--lv-text-muted)', textDecoration: 'none', marginBottom: 12 }}><ArrowLeft size={14} aria-hidden="true" /> {d.position.title}</Link>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h1 className="lv-page-title" style={{ margin: 0 }}>{d.candidate.name}</h1>
        {!d.held && !res.split && <RecBadge rec={res.recommendation} />}{!d.held && res.score !== null && <span style={{ fontSize: 15, color: 'var(--lv-text-muted)' }}>{res.score} out of 100</span>}
      </div>
      <p style={{ ...muted, margin: '6px 0 0' }}>{PRODUCTS.liveInterview.name}{d.round > 1 ? `, round ${d.round}` : ''}, {new Date(d.startedAt ?? d.scheduledAt).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}{d.startedAt && d.endedAt ? `, ${Math.round((Date.parse(d.endedAt) - Date.parse(d.startedAt)) / 60_000)} minutes` : ''}. {done && `${res.submitted} of ${res.expected} scorecard${res.expected === 1 ? '' : 's'} in.`}</p>
      {error && <Alert tone="danger" style={{ marginTop: 12 }}>{error}</Alert>}
      {headline && <Alert tone={res.split || d.endReason === 'consent_withdrawn' ? 'warning' : 'info'} title={headline} style={{ marginTop: 16 }}>{d.endReason === 'consent_withdrawn' ? 'The recording and photo were deleted.' : d.held ? 'You were on this panel. The others\' scores open once yours is in, so each view stays independent.' : res.split ? 'Interviewers reached opposite recommendations. Talk it through before deciding; no combined verdict is shown.' : done ? 'Interviewers get their scorecard from the same link they used to join.' : null}</Alert>}
      {d.identity.verdict === 'different' && <Alert tone="danger" title="Possible identity problem" style={{ marginTop: 12 }}>{d.identity.by} reported that this may not be the person from the earlier stage. Compare the photos under Checks before deciding.</Alert>}
      <div style={{ marginTop: 20 }}><Tabs label="Interview review" idPrefix="rev" value={tab} onChange={setTab} items={[{ key: 'scores', label: 'Scorecards' }, { key: 'transcript', label: 'Transcript and work' }, { key: 'checks', label: 'Checks' }, { key: 'history', label: 'History' }]} /></div>
      <TabPanel tabKey={tab} idPrefix="rev">
        <div style={{ paddingTop: 20 }}>
          {tab === 'scores' && <Scores d={d} goTo={goTo} u={u} />}
          {tab === 'transcript' && <TranscriptTab d={d} seek={seek} />}
          {tab === 'checks' && <ChecksTab d={d} onSeek={(at) => { setTab('transcript'); setSeek({ at, n: Date.now() }) }} />}
          {tab === 'history' && <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{[...d.audit].reverse().map((a, i) => <li key={i} style={{ display: 'flex', gap: 14, padding: '9px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 13 }}><span style={{ color: 'var(--lv-text-muted)', width: 130, flexShrink: 0 }}>{new Date(a.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span><span style={{ color: 'var(--lv-text)' }}>{ACTION[a.action] ?? a.action}<span style={{ color: 'var(--lv-text-muted)' }}> by {a.actor}</span></span></li>)}</ul>}
        </div>
      </TabPanel>
    </Page>
  )
}

const Moment = ({ x, from, onClick }: { x: UtteranceView; from: string | null; onClick: () => void }) => <button type="button" onClick={onClick} title={x.text.slice(0, 300)} style={{ background: 'none', border: 'none', padding: '2px 0', fontFamily: 'var(--lv-font-mono)', fontSize: 12, color: 'var(--lv-brand-text)', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 2 }}>{clockOf(x.at, from)}</button>

function Scores({ d, goTo, u }: { d: Data; goTo: (s: number) => void; u: Map<number, UtteranceView> }) {
  const cards = d.scorecards.filter((c) => c.status === 'submitted')
  return (
    <div style={{ display: 'grid', gap: 28 }}>
      {d.scorecards.filter((c) => c.status !== 'submitted').map((c) => <p key={c.email} style={muted}>{c.name} {c.status === 'held' ? 'has submitted a scorecard.' : c.status === 'draft' ? 'has started a scorecard.' : 'hasn\'t started a scorecard.'}</p>)}
      {cards.map((c) => (
        <section key={c.email} style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><h2 style={{ fontSize: 17, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{c.name}</h2><RecBadge rec={c.recommendation} />{c.overall != null && <span style={{ ...muted }}>{c.overall} out of 100</span>}</div>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: 'var(--lv-text-body)', maxWidth: '75ch', whiteSpace: 'pre-wrap' }}>{c.summary}</p>
          {!!c.gate && (c.recommendation === 'yes' || c.recommendation === 'strong_yes') && (c.gate.failedMust.length > 0 || c.gate.weakMust.length > 0 || c.gate.unassessedMust.length > 0) && <Alert tone="warning">Recommended with {[c.gate.failedMust.length && `${c.gate.failedMust.join(', ')} not met`, c.gate.weakMust.length && `${c.gate.weakMust.join(', ')} only partly met`, c.gate.unassessedMust.length && `${c.gate.unassessedMust.join(', ')} not assessed`].filter(Boolean).join('; ')}. {c.gate.failedMust.length + c.gate.weakMust.length + c.gate.unassessedMust.length > 1 ? 'These are must-haves' : 'This is a must-have'} for the role.</Alert>}
        </section>
      ))}
      {cards.length > 0 && <section>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>By competency</h2>
        {d.competencies.map((c) => {
          const gap = d.result.spread.find((s) => s.rubricId === c.rubricId)
          return (
            <div key={c.rubricId} style={{ padding: '14px 0', borderBottom: '1px solid var(--lv-border)', display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}><strong style={{ fontSize: 14, color: 'var(--lv-text)' }}>{c.name}</strong><span style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{TIER_INFO[c.tier].label}</span>{gap && <Badge tone="warning">Scored {gap.min} and {gap.max}</Badge>}</div>
              {cards.map((k) => { const r = k.ratings?.find((x) => x.rubricId === c.rubricId); return (
                <div key={k.email} style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text-body)' }}>
                  {cards.length > 1 && <span style={{ color: 'var(--lv-text-muted)' }}>{k.name}: </span>}
                  <strong style={{ color: 'var(--lv-text)' }}>{r?.score == null ? 'Not assessed' : `${r.score} out of 10, ${scaleLabel(r.score).toLowerCase()}`}</strong>{r?.note ? `. ${r.note}` : ''} {r?.refs.map((s) => u.get(s)).filter((x): x is UtteranceView => !!x).map((x) => <span key={x.seq} style={{ marginLeft: 8 }}><Moment x={x} from={d.startedAt} onClick={() => goTo(x.seq)} /></span>)}
                </div>) })}
            </div>
          )
        })}
      </section>}
      {d.draft.data?.summary && !d.held && <section style={{ display: 'grid', gap: 6 }}><h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>AI summary of the conversation</h2><p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: 'var(--lv-text-body)', maxWidth: '75ch' }}>{d.draft.data.summary}</p><p style={{ ...muted, fontSize: 12 }}>Written from the transcript to save you time. It isn&apos;t a score and didn&apos;t set one.</p></section>}
    </div>
  )
}

/** Everyone's own-microphone segments, lined up on one clock and played together. */
function usePlayer(id: string, recs: Rec[]) {
  const t0 = recs.length ? Math.min(...recs.map((r) => Date.parse(r.startedAt))) : 0
  const t1 = recs.length ? Math.max(...recs.map((r) => Date.parse(r.startedAt) + r.durationMs)) : 0
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(t0)
  const at = useRef(t0), els = useRef(new Map<string, HTMLAudioElement>())
  const quiet = () => els.current.forEach((a) => a.pause())
  useEffect(() => {
    if (!playing) { quiet(); return }
    let last = performance.now()
    const iv = setInterval(() => {
      const n = performance.now(); at.current += n - last; last = n
      if (at.current >= t1) { setPlaying(false); at.current = t0; setPos(t0); return }
      for (const r of recs) {
        const s = Date.parse(r.startedAt), into = at.current - s
        if (into < -3000 || into > r.durationMs) { els.current.get(r.id)?.pause(); continue }
        let a = els.current.get(r.id)
        if (!a) { a = new Audio(`/api/live/interviews/${id}/recording/${r.id}`); a.preload = 'auto'; els.current.set(r.id, a) }
        if (into >= 0) { if (Math.abs(a.currentTime * 1000 - into) > 400 && a.readyState > 0) a.currentTime = into / 1000; if (a.paused) void a.play().catch(() => {}) }
      }
      setPos(at.current)
    }, 250)
    return () => clearInterval(iv)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, id])
  useEffect(() => { const m = els.current; return () => { m.forEach((a) => a.pause()); m.clear() } }, [])
  const seek = (ms: number, play = true) => { at.current = Math.min(t1, Math.max(t0, ms)); quiet(); setPos(at.current); if (play) setPlaying(true) }
  return { t0, t1, pos, playing, toggle: () => setPlaying((p) => !p), seek }
}

function TranscriptTab({ d, seek }: { d: Data; seek: { at: string; n: number } | null }) {
  const pl = usePlayer(d.id, d.recordings)
  const has = d.recordings.length > 0
  const now = has ? d.utterances.filter((x) => Date.parse(x.at) <= pl.pos + 300).pop()?.seq : undefined
  const target = seek ? d.utterances.find((x) => x.at === seek.at)?.seq ?? d.utterances.filter((x) => x.at <= seek.at).pop()?.seq : undefined
  useEffect(() => { if (!seek) return; document.getElementById(`u-${target}`)?.scrollIntoView({ block: 'center' }); if (has) pl.seek(Date.parse(seek.at), false) // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek])
  const mmss = (ms: number) => clockOf(new Date(ms).toISOString(), new Date(pl.t0).toISOString())
  return (
    <div style={{ display: 'grid', gap: 24 }}>
      {has ? (
        <div style={{ position: 'sticky', top: 0, zIndex: 2, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', background: 'var(--lv-bg)' }}>
          <Button variant="secondary" iconOnly aria-label={pl.playing ? 'Pause' : 'Play the recording'} onClick={pl.toggle}>{pl.playing ? <Pause size={16} /> : <Play size={16} />}</Button>
          <input type="range" aria-label="Position in the recording" min={pl.t0} max={pl.t1} step={500} value={pl.pos} onChange={(e) => pl.seek(Number(e.target.value), pl.playing)} style={{ flex: 1, accentColor: 'var(--lv-brand)' }} />
          <span style={{ fontFamily: 'var(--lv-font-mono)', fontSize: 12, color: 'var(--lv-text-muted)' }}>{mmss(pl.pos)} / {mmss(pl.t1)}</span>
        </div>
      ) : <p style={muted}>{d.purged.media ? 'The recording has been deleted under your retention policy.' : 'There is no recording for this interview.'}</p>}
      {(d.work.prompt || d.work.code || d.work.board) && <section style={{ display: 'grid', gap: 8 }}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>What they worked on</h2>
        {d.work.prompt && <p style={{ margin: 0, fontSize: 14, whiteSpace: 'pre-wrap', color: 'var(--lv-text-body)' }}>{d.work.prompt}</p>}
        {d.work.code && <><p style={{ ...muted, fontSize: 12 }}>{LANGUAGE_LABEL[d.work.language as WorkspaceLanguage] ?? d.work.language}</p><pre style={{ margin: 0, padding: 14, borderRadius: 6, background: 'var(--lv-surface-sunken)', fontFamily: 'var(--lv-font-mono)', fontSize: 12.5, lineHeight: 1.55, overflowX: 'auto', maxHeight: 420, color: 'var(--lv-text)' }}>{d.work.code}</pre></>}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.work.board && <img src={d.work.board} alt="The candidate's whiteboard" style={{ width: '100%', border: '1px solid var(--lv-border)', borderRadius: 6, background: '#fff' }} />}
      </section>}
      <section>
        <h2 style={{ ...h3, fontSize: 16, marginBottom: 8, color: 'var(--lv-text)' }}>Transcript</h2>
        {!d.utterances.length && <p style={muted}>{d.purged.transcript ? 'The transcript has been deleted under your retention policy.' : 'Nothing was transcribed.'}</p>}
        {d.utterances.map((x) => (
          <div key={x.seq} id={`u-${x.seq}`} style={{ display: 'flex', gap: 14, padding: '8px 10px', margin: '0 -10px', borderRadius: 6, background: x.seq === target || (pl.playing && x.seq === now) ? 'var(--lv-brand-soft)' : undefined }}>
            <button type="button" disabled={!has} onClick={() => pl.seek(Date.parse(x.at))} aria-label={`Play from ${clockOf(x.at, d.startedAt)}`} style={{ background: 'none', border: 'none', padding: 0, alignSelf: 'flex-start', flexShrink: 0, minWidth: 42, textAlign: 'left', fontFamily: 'var(--lv-font-mono)', fontSize: 12, lineHeight: '22px', color: has ? 'var(--lv-brand-text)' : 'var(--lv-text-muted)', cursor: has ? 'pointer' : 'default' }}>{clockOf(x.at, d.startedAt)}</button>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: x.speaker === 'candidate' ? 'var(--lv-text)' : 'var(--lv-text-muted)' }}><strong style={{ fontWeight: 600 }}>{x.name}:</strong> {x.text}</p>
          </div>
        ))}
      </section>
    </div>
  )
}

function ChecksTab({ d, onSeek }: { d: Data; onSeek: (at: string) => void }) {
  const list = d.integrity.events.filter((e) => e.nudge)
  const Photo = ({ which, label }: { which: string; label: string }) => (
    <figure style={{ margin: 0, width: 200 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/live/interviews/${d.id}/photo?which=${which}`} alt={label} style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: 6, background: 'var(--lv-surface-sunken)' }} /><figcaption style={{ ...muted, fontSize: 12, marginTop: 4 }}>{label}</figcaption>
    </figure>)
  return (
    <div style={{ display: 'grid', gap: 28 }}>
      <section style={{ display: 'grid', gap: 10 }}>
        <h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>Identity</h2>
        <p style={{ ...muted, color: 'var(--lv-text-body)' }}>{d.identity.verdict ? `${IDENTITY[d.identity.verdict]}${d.identity.by ? ` (${d.identity.by})` : ''}.` : 'Nobody confirmed the candidate\'s identity in this interview.'}{d.identity.checkinName ? ` They checked in as “${d.identity.checkinName}”.` : ''}</p>
        {(d.identity.hasScreenPhoto || d.identity.hasCheckinPhoto) && <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>{d.identity.hasScreenPhoto && <Photo which="screen" label={`At ${PRODUCTS.screen.name}`} />}{d.identity.hasCheckinPhoto && <Photo which="checkin" label="At this interview" />}</div>}
      </section>
      <section>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><h2 style={{ ...h3, fontSize: 16, color: 'var(--lv-text)' }}>Integrity</h2><Badge tone={d.integrity.reviewStatus === 'CLEAN' ? 'success' : 'warning'}>{d.integrity.reviewStatus === 'CLEAN' ? 'Nothing to review' : 'Worth a review'}</Badge></div>
        <p style={{ ...muted, margin: '6px 0 4px', maxWidth: '75ch' }}>These are prompts for a person to look at, kept separate from every score. Most have ordinary explanations.</p>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{list.map((e) => <li key={e.id} style={{ display: 'flex', gap: 14, padding: '10px 0', borderBottom: '1px solid var(--lv-border)', fontSize: 14, lineHeight: 1.55 }}><button type="button" onClick={() => onSeek(e.at)} style={{ background: 'none', border: 'none', padding: 0, alignSelf: 'flex-start', flexShrink: 0, minWidth: 42, textAlign: 'left', lineHeight: '22px', fontFamily: 'var(--lv-font-mono)', fontSize: 12, color: 'var(--lv-brand-text)', cursor: 'pointer' }}>{clockOf(e.at, d.startedAt)}</button><span><strong style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{e.label}</strong>{e.detail ? `. ${e.detail}` : ''}{e.reviewedBy && <span style={{ color: 'var(--lv-text-muted)' }}> Seen live by {e.reviewedBy}.</span>}</span></li>)}</ul>
      </section>
      <p style={{ ...muted, fontSize: 12 }}>{d.consent.given ? `Consent given ${new Date(d.consent.at!).toLocaleString()}, notice ${d.consent.version}.` : 'The candidate has not given consent.'}</p>
    </div>
  )
}
