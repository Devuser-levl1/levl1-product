'use client'

import { useEffect, useState } from 'react'
import { Video as VideoIcon } from 'lucide-react'
import { Alert, Button, Card, LoadingBlock, Page } from '@/components/screen/ui'
import { ScreenLogo } from '@/components/screen/brand/ScreenLogo'
import { PRODUCTS } from '@/config/site'
import { DeviceCheck, useDevices } from './devices'
import type { InterviewerData } from './LivePage'
import { BriefCard, CoverageList, h3, muted } from './parts'

// ── Interviewer, before the call ───────────────────────────────────────────
// The questions come first: what to ask THIS person and why. Scores from
// earlier stages are deliberately not shown, so they can't anchor a judgment.

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })

export function InterviewerPrep({ token, view: v, reload, onEnter }: { token: string; view: InterviewerData; reload: () => Promise<void>; onEnter: (s: MediaStream | null) => void }) {
  const open = v.status === 'scheduled' || v.status === 'live'
  const d = useDevices(open)
  const [tab, setTab] = useState<'questions' | 'resume'>('questions')
  const b = v.panel.brief
  // Questions are usually ready already; if not, pick them up when they are.
  useEffect(() => { if (!open || b.status === 'ready' || b.status === 'failed') return; const iv = setInterval(() => void reload(), 4000); return () => clearInterval(iv) }, [open, b.status, reload])
  const retry = async () => { await fetch(`/api/live/t/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'brief' }) }).catch(() => null); await reload() }
  const name = (id: string | null) => v.competencies.find((c) => c.rubricId === id)?.name
  const who = [v.candidate.title, v.candidate.company && `at ${v.candidate.company}`].filter(Boolean).join(' ')

  if (!open) return <Page style={{ maxWidth: 640 }}><Alert tone="info" title={v.status === 'cancelled' ? 'This interview was cancelled' : 'The candidate didn\'t join'}>The hiring team can give it a new time. You&apos;ll get an email if they do.</Alert></Page>
  return (
    <div style={{ minHeight: '100vh', background: 'var(--lv-bg)' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 24px', borderBottom: '1px solid var(--lv-border)', background: 'var(--lv-surface)' }}>
        <ScreenLogo height={24} tone="dark" /><span style={{ fontSize: 13, color: 'var(--lv-text-muted)' }}>{PRODUCTS.liveInterview.name} for {v.orgName}</span>
      </header>
      <div className="lv-prep" style={{ maxWidth: 1120, margin: '0 auto', padding: '28px 24px 64px', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 360px', gap: 32, alignItems: 'start' }}>
        <main style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: 26, fontWeight: 600, margin: 0, color: 'var(--lv-text)' }}>{v.candidate.name}</h1>
          <p style={{ ...muted, fontSize: 14, marginTop: 4 }}>{who}{who && v.candidate.years != null ? ', ' : ''}{v.candidate.years != null ? `${v.candidate.years} years` : ''}{who || v.candidate.years != null ? '. ' : ''}Interviewing for {v.positionTitle} at {v.company}.</p>
          {b.data?.summary && <p style={{ fontSize: 15, lineHeight: 1.6, color: 'var(--lv-text-body)', margin: '16px 0 0', maxWidth: '68ch' }}>{b.data.summary}</p>}
          <div role="tablist" aria-label="Preparation" style={{ display: 'flex', gap: 4, margin: '22px 0 4px' }}>
            {([['questions', 'Questions for this candidate'], ['resume', 'Résumé']] as const).map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`lv-btn lv-btn--sm ${tab === k ? 'lv-btn--secondary' : 'lv-btn--ghost'}`}>{l}</button>)}
          </div>
          {tab === 'questions' && (b.data
            ? <ul style={{ margin: 0, padding: 0, maxWidth: '72ch' }}>{b.data.questions.map((q) => <BriefCard key={q.id} q={q} name={name(q.rubricId)} />)}</ul>
            : b.status === 'failed'
              ? <Alert tone="warning" title="We couldn't prepare the questions" action={<Button size="sm" variant="secondary" onClick={retry}>Try again</Button>} style={{ marginTop: 12 }}>You can still run the interview. Suggestions during the call work separately.</Alert>
              : <LoadingBlock label="Reading the résumé against the role…" />)}
          {tab === 'resume' && (v.candidate.resume
            ? <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'var(--lv-font-sans)', fontSize: 14, lineHeight: 1.6, color: 'var(--lv-text-body)', margin: '12px 0 0' }}>{v.candidate.resume}</pre>
            : <p style={{ ...muted, marginTop: 12 }}>No résumé text is on file for this candidate.</p>)}
        </main>
        <aside style={{ display: 'grid', gap: 20, position: 'sticky', top: 20 }}>
          <Card title={v.status === 'live' ? 'The interview is in progress' : when(v.scheduledAt)} subtitle={`${v.durationMinutes} minutes${v.panel.panel.length ? `, with ${v.panel.panel.map((p) => p.name).join(', ')}` : ''}`}>
            <DeviceCheck d={d} />
            <div style={{ marginTop: 14 }}><Button fullWidth leftIcon={<VideoIcon size={16} aria-hidden="true" />} disabled={!d.stream && !d.problem} onClick={() => onEnter(d.release())}>{v.status === 'live' ? 'Go back in' : 'Open the room'}</Button></div>
            <p style={{ ...muted, fontSize: 12, marginTop: 10 }}>The conversation is audio recorded and transcribed, including you. The candidate agrees to this before joining.</p>
          </Card>
          <section>
            <h2 style={h3}>What to cover</h2>
            <CoverageList items={v.competencies} coverage={{}} />
          </section>
          {(v.earlier.screen || v.earlier.solve) && (
            <section style={{ display: 'grid', gap: 8 }}>
              <h2 style={h3}>Still open from earlier stages</h2>
              {[...(v.earlier.screen?.open ?? []), ...(v.earlier.solve?.open ?? [])].slice(0, 6).map((x) => <p key={x} style={{ ...muted, color: 'var(--lv-text-body)' }}>{x}</p>)}
              {![...(v.earlier.screen?.open ?? []), ...(v.earlier.solve?.open ?? [])].length && <p style={muted}>Nothing was left open.</p>}
              <p style={{ ...muted, fontSize: 12 }}>Earlier scores are hidden so your judgment stays your own. The hiring team compares them afterwards.</p>
            </section>
          )}
        </aside>
      </div>
      <style>{`@media (max-width: 900px) { .lv-prep { grid-template-columns: minmax(0, 1fr) !important; } .lv-prep aside { position: static !important; order: -1; } }`}</style>
    </div>
  )
}
