import { prisma } from '@/lib/prisma'
import { positionScope } from '@/lib/screen/clients/scope'
import { readSelection } from '@/lib/screen/rubrics/types'
import type { FunnelMove } from '@/lib/screen/funnel/config'
import { readCoverage } from './copilot'
import { panelResult } from './scorecard'

// ── How interviews are being run + calibration (Stage 3, server-only) ──────
// About the PROCESS, not the candidates: is the rubric being covered, who does
// the talking, how fast are scorecards in, where do panels disagree, who scores
// harder or softer than peers. Numbers come straight from stored records.
//
// Honest by construction:
//   • nothing is claimed on tiny samples — it says "not enough data yet"
//   • "harder / softer" compares the same rubric, is measured per interview
//     (ten scores from one conversation aren't ten data points), and must be
//     clearly bigger than the normal scatter before it's shown at all
//   • interviewers see different candidates, so a lean is a prompt to compare
//     notes, not proof of bias. Structure reduces bias; nothing here removes it.

export const MIN_INTERVIEWS = 4      // per interviewer, before any lean is shown
export const MIN_PEER_INTERVIEWS = 4 // peers on the same rubrics
export const LEAN_POINTS = 1         // out of 10
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
const median = (x: number[]) => { const s = [...x].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null }

export interface ScoreRow { interviewId: string; interviewer: string; rubricId: string; score: number }
export interface Lean { interviewer: string; interviews: number; comparable: number; lean: number | null; direction: 'harder' | 'softer' | 'in_line' | 'not_enough' }

/** Each interviewer against peers on the SAME rubrics. Pure, so it can be tested. */
export function interviewerLeans(rows: ScoreRow[]): Lean[] {
  const who = Array.from(new Set(rows.map((r) => r.interviewer)))
  return who.map((name) => {
    const mine = rows.filter((r) => r.interviewer === name), peers = rows.filter((r) => r.interviewer !== name)
    const interviews = new Set(mine.map((r) => r.interviewId)).size
    // Average each interview's gaps first: one interview = one observation.
    const per = new Map<string, number[]>(), peerIds = new Set<string>()
    for (const r of mine) {
      const same = peers.filter((p) => p.rubricId === r.rubricId)
      if (!same.length) continue
      same.forEach((p) => peerIds.add(p.interviewId))
      per.set(r.interviewId, [...(per.get(r.interviewId) ?? []), r.score - mean(same.map((p) => p.score))])
    }
    const obs = Array.from(per.values()).map(mean)
    if (obs.length < MIN_INTERVIEWS || peerIds.size < MIN_PEER_INTERVIEWS) return { interviewer: name, interviews, comparable: obs.length, lean: null, direction: 'not_enough' as const }
    const m = mean(obs), sd = Math.sqrt(obs.reduce((a, o) => a + (o - m) ** 2, 0) / (obs.length - 1)), se = sd / Math.sqrt(obs.length)
    const clear = Math.abs(m) >= LEAN_POINTS && Math.abs(m) > 2 * se
    return { interviewer: name, interviews, comparable: obs.length, lean: Math.round(m * 10) / 10, direction: clear ? (m < 0 ? 'harder' as const : 'softer' as const) : 'in_line' as const }
  }).sort((a, b) => Math.abs(b.lean ?? 0) - Math.abs(a.lean ?? 0) || b.interviews - a.interviews)
}

export async function liveInsights(o: { agencyId: string; clientId?: string | null; days: number; named: boolean }) {
  const since = new Date(Date.now() - o.days * 86_400_000)
  const position = positionScope(o.agencyId, o.clientId)
  const real = { position, isDemo: false }
  const [rows, moves, screens, screensDone, solves, solvesDone] = await Promise.all([
    prisma.liveInterview.findMany({
      where: { agencyId: o.agencyId, ...real, scheduledAt: { gte: since, lte: new Date() } }, orderBy: { scheduledAt: 'desc' }, take: 1000,
      select: { id: true, status: true, endReason: true, durationMinutes: true, startedAt: true, endedAt: true, rescheduleCount: true, coverage: true, rubric: true, identityVerdict: true, candidate: { select: { name: true } }, position: { select: { title: true } }, participants: { where: { role: 'interviewer' }, select: { id: true } }, scorecards: { select: { status: true, overallScore: true, recommendation: true, ratings: true, submittedAt: true, interviewerName: true, interviewerEmail: true } } },
    }),
    prisma.candidateFunnel.findMany({ where: { agencyId: o.agencyId, candidate: { isDemo: false, position } }, select: { history: true, status: true, stage: true } }),
    prisma.interview.count({ where: { ...real, createdAt: { gte: since } } }),
    prisma.interview.count({ where: { ...real, createdAt: { gte: since }, status: 'completed' } }),
    prisma.solveSubmission.count({ where: { agencyId: o.agencyId, ...real, invitedAt: { gte: since } } }),
    prisma.solveSubmission.count({ where: { agencyId: o.agencyId, ...real, invitedAt: { gte: since }, submittedAt: { not: null } } }),
  ])
  const done = rows.filter((r) => r.status === 'completed' && r.endReason !== 'consent_withdrawn' && r.startedAt && r.endedAt)
  const ids = done.map((r) => r.id)
  const [talk, sugg] = ids.length ? await Promise.all([
    prisma.liveInterviewUtterance.groupBy({ by: ['liveInterviewId', 'speaker'], where: { liveInterviewId: { in: ids } }, _sum: { words: true } }),
    prisma.liveInterviewSuggestion.groupBy({ by: ['status'], where: { liveInterviewId: { in: ids } }, _count: { _all: true } }),
  ]) : [[], []]

  // Rubric coverage: a competency counts as assessed when someone scored it or the candidate gave real evidence.
  const comp = new Map<string, { name: string; tier: string; asked: number; assessed: number }>()
  const mustShare: number[] = []
  for (const r of done) {
    const rubrics = readSelection(r.rubric), cov = readCoverage(r.coverage)
    const scored = new Set(r.scorecards.filter((c) => c.status === 'submitted').flatMap((c) => (Array.isArray(c.ratings) ? c.ratings as { rubricId?: string; score?: unknown }[] : []).filter((x) => typeof x.score === 'number').map((x) => x.rubricId)))
    const hit = (id: string) => scored.has(id) || cov[id]?.depth === 'evidenced'
    for (const x of rubrics) { const k = comp.get(x.rubricId) ?? { name: x.subSkill, tier: x.tier, asked: 0, assessed: 0 }; k.asked++; if (hit(x.rubricId)) k.assessed++; comp.set(x.rubricId, k) }
    const must = rubrics.filter((x) => x.tier === 'must')
    if (must.length) mustShare.push(must.filter((x) => hit(x.rubricId)).length / must.length)
  }
  const competencies = Array.from(comp.values()).map((c) => ({ ...c, share: c.assessed / c.asked })).sort((a, b) => a.share - b.share || b.asked - a.asked)

  const talkShare = done.flatMap((r) => { const w = (s: string) => talk.find((t) => t.liveInterviewId === r.id && t.speaker === s)?._sum.words ?? 0; const t = w('interviewer') + w('candidate'); return t > 150 ? [w('interviewer') / t] : [] })
  const mins = done.map((r) => (+r.endedAt! - +r.startedAt!) / 60_000)
  const cards = done.flatMap((r) => r.scorecards.filter((c) => c.status === 'submitted').map((c) => ({ ...c, r })))
  const expected = done.reduce((a, r) => a + r.participants.length, 0)
  const hours = cards.flatMap((c) => (c.submittedAt ? [Math.max(0, (+c.submittedAt - +c.r.endedAt!) / 3600_000)] : []))
  const overdue = done.filter((r) => Date.now() - +r.endedAt! > 24 * 3600_000).reduce((a, r) => a + r.participants.length - r.scorecards.filter((c) => c.status === 'submitted').length, 0)

  // Calibration
  const scoreRows: ScoreRow[] = cards.flatMap((c) => (Array.isArray(c.ratings) ? c.ratings as { rubricId?: string; score?: unknown }[] : []).flatMap((x) => (typeof x.score === 'number' && x.rubricId ? [{ interviewId: c.r.id, interviewer: c.interviewerEmail, rubricId: x.rubricId, score: x.score }] : [])))
  const nameOf = new Map(cards.map((c) => [c.interviewerEmail, c.interviewerName]))
  const leans = interviewerLeans(scoreRows).map((l) => ({ ...l, name: nameOf.get(l.interviewer) ?? l.interviewer }))
  const panels = done.filter((r) => r.scorecards.filter((c) => c.status === 'submitted').length > 1)
  const divergent = panels.flatMap((r) => {
    const p = panelResult(r.scorecards, r.participants.length)
    if (!p.split && !p.spread.length) return []
    const nm = new Map(readSelection(r.rubric).map((x) => [x.rubricId, x.subSkill]))
    return [{ id: r.id, candidate: r.candidate.name, position: r.position.title, split: p.split, gaps: p.spread.slice(0, 3).map((s) => ({ name: nm.get(s.rubricId) ?? s.rubricId, min: s.min, max: s.max })) }]
  })

  const history = moves.flatMap((m) => (Array.isArray(m.history) ? m.history as unknown as FunnelMove[] : [])).filter((h) => new Date(h.at) >= since)
  const stages = (['screen', 'solve', 'interview'] as const).map((k) => {
    const out = history.filter((h) => h.from === k)
    const [started, finished] = k === 'screen' ? [screens, screensDone] : k === 'solve' ? [solves, solvesDone] : [rows.filter((r) => r.status !== 'cancelled').length, done.length]
    return { key: k, started, finished, advanced: out.filter((h) => h.to !== 'stopped' && (['screen', 'solve', 'interview', 'done'].indexOf(h.to) > ['screen', 'solve', 'interview', 'done'].indexOf(k))).length, stopped: out.filter((h) => h.to === 'stopped').length, byGate: out.filter((h) => h.how === 'score').length }
  })

  // Where the process is weak, in words, only when there's enough to say it.
  const n = done.length, pc = (x: number) => `${Math.round(x * 100)}%`
  const attention: { text: string; href?: string }[] = []
  if (n >= 3) {
    const missed = competencies.filter((c) => c.tier === 'must' && c.asked >= 3 && c.share < 0.7)
    if (missed.length) attention.push({ text: `Must-haves are being skipped: ${missed.slice(0, 3).map((c) => `${c.name} was assessed in ${c.assessed} of ${c.asked} interviews`).join('; ')}.` })
    if (talkShare.length >= 3 && mean(talkShare) > 0.5) attention.push({ text: `Interviewers do ${pc(mean(talkShare))} of the talking. Candidates need most of the time for you to gather evidence.` })
    if (overdue) attention.push({ text: `${overdue} scorecard${overdue === 1 ? ' is' : 's are'} more than a day late. Memory fades fast, and late scorecards are less reliable.` })
    const unchecked = done.filter((r) => !r.identityVerdict).length
    if (unchecked / n > 0.3) attention.push({ text: `Identity wasn't confirmed in ${unchecked} of ${n} interviews.` })
    const over = done.filter((r, i) => mins[i] > r.durationMinutes + 10).length
    if (over / n > 0.4) attention.push({ text: `${over} of ${n} interviews ran more than 10 minutes over. Plan fewer topics or book longer.` })
  }
  const noShow = rows.filter((r) => r.status === 'no_show').length
  if (rows.length >= 5 && noShow / rows.length > 0.2) attention.push({ text: `${noShow} of ${rows.length} candidates didn't show up.` })
  if (divergent.length) attention.push({ text: `${divergent.length} panel${divergent.length === 1 ? '' : 's'} disagreed sharply. Compare notes before deciding.` })

  return {
    days: o.days, named: o.named,
    volume: { booked: rows.filter((r) => r.status !== 'cancelled').length, completed: n, noShow, cancelled: rows.filter((r) => r.status === 'cancelled').length, moved: rows.filter((r) => r.rescheduleCount > 0).length },
    run: { medianMinutes: median(mins), plannedMinutes: median(done.map((r) => r.durationMinutes)), mustCoverage: mustShare.length ? mean(mustShare) : null, talkShare: talkShare.length ? mean(talkShare) : null, scorecardsIn: cards.length, scorecardsExpected: expected, medianHoursToScore: median(hours), suggestions: { shown: sugg.reduce((a, s) => a + s._count._all, 0), used: sugg.find((s) => s.status === 'used')?._count._all ?? 0 } },
    competencies: competencies.slice(0, 20), stages, attention,
    calibration: {
      panels: panels.length, divergent,
      // Names only for workspace admins; everyone else sees that a spread exists, not who.
      interviewers: o.named ? leans.map(({ interviewer: _e, ...l }) => { void _e; return l }) : null,
      summary: { compared: leans.filter((l) => l.direction !== 'not_enough').length, harder: leans.filter((l) => l.direction === 'harder').length, softer: leans.filter((l) => l.direction === 'softer').length, minInterviews: MIN_INTERVIEWS },
    },
  }
}
export type LiveInsights = Awaited<ReturnType<typeof liveInsights>>
