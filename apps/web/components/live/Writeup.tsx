'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { Alert, Button, Field, LoadingBlock, Textarea, useConfirm } from '@/components/screen/ui'
import { ScreenLogo } from '@/components/screen/brand/ScreenLogo'
import { ConfidenceTag } from '@/components/interviews/report/report-visuals'
import { TIER_INFO } from '@/lib/screen/rubrics/types'
import { REC_LABEL, RECOMMENDATIONS, scaleLabel, type LiveRecommendation, type Rating } from '@/lib/screen/live/types'
import type { InterviewerData } from './LivePage'
import { clockOf, h3, muted, RecBadge } from './parts'

// ── The interviewer's scorecard ────────────────────────────────────────────
// Scores start EMPTY. Each competency shows the evidence gathered (transcript
// moments + notes) and, on request, the AI's draft reading of it. The person
// enters the score and the reason; nothing is pre-filled or overruled.

export function Writeup({ token, view: v, reload }: { token: string; view: InterviewerData; reload: () => Promise<void> }) {
  const p = v.panel, done = p.scorecard.status === 'submitted'
  const [ratings, setRatings] = useState<Record<string, Rating>>(() => Object.fromEntries(v.competencies.map((c) => [c.rubricId, p.scorecard.ratings.find((r) => r.rubricId === c.rubricId) ?? { rubricId: c.rubricId, score: null, note: '', refs: [] }])))
  const [rec, setRec] = useState<LiveRecommendation | null>((p.scorecard.recommendation as LiveRecommendation | null) ?? null)
  const [summary, setSummary] = useState(p.scorecard.summary)
  const [showDraft, setShowDraft] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<'saved' | 'saving' | 'offline'>('saved')
  const [confirm, confirmEl] = useConfirm()
  const touched = useRef(false)

  const post = (body: Record<string, unknown>) => fetch(`/api/live/t/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const payload = useMemo(() => ({ action: 'scorecard', ratings: Object.values(ratings), recommendation: rec, summary }), [ratings, rec, summary])
  // Saved as you type, so closing the tab loses nothing.
  useEffect(() => {
    if (!touched.current || done) return
    setSaved('saving')
    const t = setTimeout(() => { post(payload).then((r) => setSaved(r.ok ? 'saved' : 'offline')).catch(() => setSaved('offline')) }, 900)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, done])
  // The draft is written just after the interview ends.
  useEffect(() => { if (p.draft.status === 'ready' || p.draft.status === 'failed' || done) return; const iv = setInterval(() => void reload(), 6000); return () => clearInterval(iv) }, [p.draft.status, done, reload])

  const set = (id: string, x: Partial<Rating>) => { touched.current = true; setRatings((r) => ({ ...r, [id]: { ...r[id], ...x } })) }
  const u = new Map(v.utterances.map((x) => [x.seq, x]))
  const Quote = ({ seq }: { seq: number }) => { const x = u.get(seq); return x ? <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--lv-text-body)' }}><span style={{ fontFamily: 'var(--lv-font-mono)', fontSize: 12, color: 'var(--lv-text-muted)' }}>{clockOf(x.at, v.startedAt)}</span> {x.text}</p> : null }
  const mustLow = v.competencies.filter((c) => c.tier === 'must' && ratings[c.rubricId]?.score !== null && ratings[c.rubricId]!.score! < 3)
  const mustMissing = v.competencies.filter((c) => c.tier === 'must' && ratings[c.rubricId]?.score === null)
  const positive = rec === 'yes' || rec === 'strong_yes'

  const submit = async () => {
    if (!(await confirm({ title: 'Submit your scorecard?', description: `${positive && (mustLow.length || mustMissing.length) ? 'You\'re recommending someone with an unmet or unassessed must-have. Make sure your summary explains why. ' : ''}The hiring team will see it.${p.panel.length ? ' You\'ll then be able to read the other interviewers\' scorecards.' : ''}`, confirmLabel: 'Submit' }))) return
    setBusy(true); setError(null)
    try { const r = await post({ ...payload, submit: true }), j = await r.json().catch(() => ({})); if (!r.ok) setError(j.error ?? 'That didn\'t save. Try again.'); else await reload() } catch { setError('We couldn\'t reach Levl1. Your draft is kept; try again.') }
    setBusy(false)
  }
  const reopen = async () => { const r = await post({ action: 'reopen' }); if (r.ok) await reload(); else setError((await r.json().catch(() => ({}))).error ?? 'That didn\'t work.') }
  const withdrawn = v.status === 'completed' && !v.utterances.length && !v.startedAt

  return (
    <div style={{ minHeight: '100vh', background: 'var(--lv-bg)' }}>
      {confirmEl}
      <header style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 24px', borderBottom: '1px solid var(--lv-border)', background: 'var(--lv-surface)' }}>
        <ScreenLogo height={22} tone="dark" />
        <span style={{ flex: 1 }} />
        {!done && <span role="status" style={{ fontSize: 12, color: saved === 'offline' ? 'var(--lv-warning)' : 'var(--lv-text-muted)' }}>{saved === 'saving' ? 'Saving…' : saved === 'offline' ? 'Not saved yet. Check your connection.' : touched.current ? 'Draft saved' : ''}</span>}
        {!done && !withdrawn && <Button loading={busy} onClick={submit}>Submit scorecard</Button>}
      </header>
      <main style={{ maxWidth: 860, margin: '0 auto', padding: '28px 24px 80px', display: 'grid', gap: 28 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{done ? 'Your scorecard is in' : `How did ${v.candidate.name.split(' ')[0]} do?`}</h1>
          <p style={{ ...muted, fontSize: 14, marginTop: 6 }}>{v.candidate.name}, {v.positionTitle} at {v.company}. {done ? 'Thank you. The hiring team can see it now.' : 'Score what they showed you, with the strongest reasonable reading of their words. Correct but brief is a 4 or 5, not a 1. Leave a competency blank if it never came up.'}</p>
          {v.canReopen && !done && <div style={{ marginTop: 8, marginLeft: -8 }}><Button size="sm" variant="tertiary" onClick={reopen}>Ended by mistake? Reopen the interview</Button></div>}
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {done && <Alert tone="success" title={<>Your recommendation: {REC_LABEL[p.scorecard.recommendation as LiveRecommendation]}{p.scorecard.overall !== null ? `, ${p.scorecard.overall} out of 100` : ''}</>}>{p.scorecard.gate?.capped ? `For the hiring team: ${p.scorecard.gate.reasons.filter((r) => !r.startsWith('+')).join(' ')}` : 'You can close this page.'}</Alert>}
        {done && p.panel.map((x) => <section key={x.name} style={{ display: 'grid', gap: 6 }}><h2 style={h3}>{x.name}</h2>{x.card ? <><p style={{ margin: 0, fontSize: 14 }}><RecBadge rec={x.card.recommendation} /> {x.card.overall !== null && <span style={{ color: 'var(--lv-text-muted)' }}>{x.card.overall} out of 100</span>}</p><p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text-body)' }}>{x.card.summary}</p></> : <p style={muted}>Hasn&apos;t submitted yet.</p>}</section>)}
        {p.integrity.reviewStatus === 'FLAGGED_FOR_REVIEW' && !done && <Alert tone="info">Some moments were marked for the hiring team to review. Score only what the candidate showed you; those checks are handled separately.</Alert>}
        {!done && p.draft.status !== 'ready' && (p.draft.status === 'failed' ? <Alert tone="warning" action={<Button size="sm" variant="secondary" onClick={async () => { await post({ action: 'draft' }); await reload() }}>Try again</Button>}>We couldn&apos;t prepare the AI&apos;s reading of the transcript. You can score without it.</Alert> : <LoadingBlock label="Gathering evidence from the transcript. You can start now." />)}
        {!done && p.draft.data?.caveats.map((c) => <Alert key={c} tone="info">{c}</Alert>)}

        {v.competencies.map((c) => {
          const r = ratings[c.rubricId], d = p.draft.data?.ratings.find((x) => x.rubricId === c.rubricId)
          const notes = p.notes.filter((n) => n.rubricId === c.rubricId)
          const refs = Array.from(new Set([...(d?.refs ?? []), ...(p.coverage[c.rubricId]?.refs ?? []), ...notes.flatMap((n) => (n.refSeq ? [n.refSeq] : []))])).filter((s) => u.get(s)?.speaker === 'candidate').sort((a, b) => a - b).slice(0, 6)
          return (
            <section key={c.rubricId} aria-label={c.name} style={{ borderTop: '1px solid var(--lv-border)', paddingTop: 20, display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{c.name}</h2>
                <span style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{TIER_INFO[c.tier].label}</span>
              </div>
              <p style={muted}><strong style={{ fontWeight: 600 }}>Strong:</strong> {c.strong} <strong style={{ fontWeight: 600 }}>Weak:</strong> {c.weak}</p>
              {(refs.length > 0 || notes.length > 0) && <div style={{ display: 'grid', gap: 8 }}>
                <h3 style={{ ...h3, fontSize: 12, color: 'var(--lv-text)' }}>What they said</h3>
                {refs.map((s) => <Quote key={s} seq={s} />)}
                {notes.filter((n) => n.author !== 'copilot' || !refs.length).map((n) => <p key={n.id} style={{ margin: 0, fontSize: 13, color: 'var(--lv-text-body)' }}>{n.text} <span style={{ color: 'var(--lv-text-muted)' }}>{n.author === 'copilot' ? 'AI note' : `${n.authorName}'s note`}</span></p>)}
              </div>}
              {done ? <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text-body)' }}><strong style={{ color: 'var(--lv-text)' }}>{r?.score ?? 'Not assessed'}{r?.score !== null ? ` out of 10, ${scaleLabel(r!.score!).toLowerCase()}` : ''}</strong>{r?.note ? `. ${r.note}` : ''}</p> : <>
                <div role="radiogroup" aria-label={`Score for ${c.name}`} style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                  {Array.from({ length: 11 }, (_, n) => <button key={n} type="button" role="radio" aria-checked={r?.score === n} title={scaleLabel(n)} onClick={() => set(c.rubricId, { score: r?.score === n ? null : n, refs: r?.refs.length ? r.refs : refs })} className={`lv-btn lv-btn--sm ${r?.score === n ? 'lv-btn--primary' : 'lv-btn--secondary'}`} style={{ minWidth: 36, padding: 0 }}>{n}</button>)}
                  <span style={{ fontSize: 13, color: 'var(--lv-text-muted)', marginLeft: 6 }}>{r && r.score !== null ? scaleLabel(r.score) : 'Not assessed'}</span>
                </div>
                <Field label="Why"><Textarea rows={2} value={r?.note ?? ''} maxLength={2000} placeholder="What they showed, then what was missing" onChange={(e) => set(c.rubricId, { note: e.target.value })} /></Field>
                {d && (showDraft[c.rubricId]
                  ? <div style={{ background: 'var(--lv-surface-sunken)', borderRadius: 6, padding: 12, display: 'grid', gap: 6, fontSize: 13, lineHeight: 1.55, color: 'var(--lv-text-body)' }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><strong style={{ color: 'var(--lv-text)' }}>AI reading: {d.score === null ? 'not enough evidence to score' : `around ${d.score} out of 10`}</strong>{d.confidence && <ConfidenceTag level={d.confidence} />}</div>
                      {d.demonstrated && <span>{d.demonstrated}</span>}{d.gap && <span><strong style={{ fontWeight: 600 }}>Gap:</strong> {d.gap}</span>}
                      {d.demonstrated && <div><Button size="sm" variant="secondary" onClick={() => set(c.rubricId, { note: [r?.note, d.demonstrated, d.gap].filter(Boolean).join(' '), refs: d.refs })}>Copy into my notes</Button></div>}
                    </div>
                  : <div style={{ marginLeft: -8 }}><Button size="sm" variant="tertiary" onClick={() => setShowDraft((x) => ({ ...x, [c.rubricId]: true }))}>{r?.score === null ? 'Show the AI\'s reading (score it yourself first if you can)' : 'Compare with the AI\'s reading'}</Button></div>)}
              </>}
            </section>
          )
        })}

        {!done && !withdrawn && <section style={{ borderTop: '1px solid var(--lv-border)', paddingTop: 20, display: 'grid', gap: 14 }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>Your recommendation</h2>
          <div role="radiogroup" aria-label="Your recommendation" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{RECOMMENDATIONS.map((x) => <button key={x} type="button" role="radio" aria-checked={rec === x} className={`lv-btn ${rec === x ? 'lv-btn--primary' : 'lv-btn--secondary'}`} onClick={() => { touched.current = true; setRec(x) }}>{REC_LABEL[x]}</button>)}</div>
          {positive && mustLow.length > 0 && <Alert tone="warning">You scored {mustLow.map((c) => c.name).join(', ')} below the must-have bar. If you still recommend them, say why in your summary.</Alert>}
          {positive && !mustLow.length && mustMissing.length > 0 && <Alert tone="warning">{mustMissing.map((c) => c.name).join(', ')} {mustMissing.length === 1 ? 'is a must-have' : 'are must-haves'} you haven&apos;t scored.</Alert>}
          <Field label="Summary for the hiring team"><Textarea rows={5} value={summary} maxLength={6000} placeholder="What they bring, your main concern, and what you'd want to know next" onChange={(e) => { touched.current = true; setSummary(e.target.value) }} /></Field>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button loading={busy} onClick={submit}>Submit scorecard</Button></div>
        </section>}
        {done && <p style={{ ...muted, display: 'flex', gap: 6, alignItems: 'center' }}><CheckCircle2 size={15} color="var(--lv-success)" aria-hidden="true" />This link keeps working for 14 days after the interview.</p>}
      </main>
    </div>
  )
}
