import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { summarizeIntegrity } from '@/lib/screen/integrity/summary'
import { episodes } from '@/lib/screen/live/episodes'
import { panelResult } from '@/lib/screen/live/scorecard'
import { LIVE_STATUS_LABEL } from '@/lib/screen/live/types'
import { SOLVE_STATUS_LABEL, DEFENSE_STATUS_LABEL } from '@/lib/screen/solve/config'
import { gateOutcome, inferFunnel, nextStage, sanitizeFunnel, type FunnelConfig, type FunnelMove, type GateOutcome, type StageKey, type StageResult } from './config'

// ── Where each candidate is in the role's funnel (server-only) ─────────────
// Reads the stages' own records — Interview (Screen), SolveSubmission,
// LiveInterview — and never copies a score, so the funnel can't disagree with a
// report. Only the candidate's POSITION in the funnel is stored (CandidateFunnel),
// with who moved them, how and why.

const SELECT = {
  id: true, name: true, email: true, status: true, score: true, recommendation: true,
  report: { select: { insufficientEvidence: true, scoreConfidence: true } },
  interview: { select: { id: true, status: true, terminationReason: true, completedAt: true, scheduledAt: true, attempt: true, reportStatus: true, integrityEvents: { select: { type: true, occurredAt: true, confidence: true, attempt: true } } } },
  solveSubmission: { select: { id: true, status: true, defenseStatus: true, score: true, recommendation: true, submittedAt: true, report: true } },
  liveInterviews: { orderBy: { createdAt: 'desc' }, select: {
    id: true, status: true, round: true, endReason: true, scheduledAt: true, endedAt: true, identityVerdict: true, changeRequest: true, durationMinutes: true,
    participants: { select: { id: true, role: true, name: true, email: true, isLead: true } },
    scorecards: { select: { status: true, overallScore: true, recommendation: true, ratings: true } },
    integrity: { select: { type: true, occurredAt: true, confidence: true } },
  } },
  funnelProgress: true,
} satisfies Prisma.CandidateSelect
type Row = Prisma.CandidateGetPayload<{ select: typeof SELECT }>

const FLAG = 'Integrity flags to review'
function screenResult(c: Row): StageResult {
  const iv = c.interview
  const base = { score: null, recommendation: null, review: [] as string[], href: null, at: null }
  if (!iv) return { ...base, state: ['invited', 'scheduled'].includes(c.status) ? 'invited' : 'not_started', label: c.status === 'invited' ? 'Invited' : 'Not invited' }
  if (iv.status === 'completed') {
    if (iv.terminationReason === 'CONSENT_WITHDRAWN') return { ...base, state: 'stopped', label: 'Consent withdrawn' }
    if (!c.report) return { ...base, state: 'in_progress', label: iv.reportStatus === 'failed' ? 'Report failed' : 'Report being written' }
    const conf = (c.report.scoreConfidence && typeof c.report.scoreConfidence === 'object' ? c.report.scoreConfidence : {}) as { needsReview?: boolean }
    const flagged = summarizeIntegrity(iv.integrityEvents.filter((e) => e.attempt === iv.attempt)).reviewStatus === 'FLAGGED_FOR_REVIEW'
    const short = iv.terminationReason === 'ABANDONED' || iv.terminationReason === 'TERMINATED_BY_CANDIDATE'
    return {
      state: 'finished', label: short ? 'Ended early' : 'Completed', score: c.report.insufficientEvidence ? null : c.score, recommendation: c.report.insufficientEvidence ? null : c.recommendation,
      review: [...(c.report.insufficientEvidence ? ['Not enough evidence to score'] : []), ...(conf.needsReview ? ['Low-confidence score'] : []), ...(flagged ? [FLAG] : []), ...(short ? ['Ended before the planned finish'] : [])],
      href: `/report/${iv.id}`, at: iv.completedAt?.toISOString() ?? null,
    }
  }
  if (['cancelled', 'expired', 'no_show'].includes(iv.status)) return { ...base, state: 'stopped', label: iv.status === 'no_show' ? 'No-show' : iv.status === 'expired' ? 'Expired' : 'Cancelled' }
  return { ...base, state: iv.status === 'in_progress' ? 'in_progress' : 'invited', label: iv.status === 'in_progress' ? 'In progress' : iv.scheduledAt ? 'Booked' : 'Invited', at: iv.scheduledAt?.toISOString() ?? null }
}
function solveResult(c: Row): StageResult {
  const s = c.solveSubmission
  const base = { score: null, recommendation: null, review: [] as string[], href: s ? `/solve/report/${s.id}` : null, at: s?.submittedAt?.toISOString() ?? null }
  if (!s) return { ...base, state: 'not_started', label: 'Not sent' }
  if (s.status === 'expired') return { ...base, href: null, state: 'stopped', label: 'Expired' }
  if (s.status !== 'completed') return { ...base, href: s.status === 'submitted' ? base.href : null, state: s.status === 'invited' ? 'invited' : 'in_progress', label: s.status === 'submitted' && s.defenseStatus !== 'not_required' ? DEFENSE_STATUS_LABEL[s.defenseStatus] : SOLVE_STATUS_LABEL[s.status] ?? s.status }
  const r = (s.report && typeof s.report === 'object' ? s.report : {}) as { verdict?: { insufficientEvidence?: boolean; needsReview?: boolean }; integrity?: { flags?: unknown[] } }
  return { ...base, state: 'finished', label: 'Evaluated', score: s.score, recommendation: s.recommendation, review: [...(r.verdict?.insufficientEvidence ? ['Not enough work to score'] : []), ...(r.verdict?.needsReview ? ['Low-confidence score'] : []), ...(r.integrity?.flags?.length ? [FLAG] : [])] }
}
function interviewResult(c: Row): StageResult {
  const l = c.liveInterviews.find((x) => x.status !== 'cancelled') ?? c.liveInterviews[0]
  const base = { score: null, recommendation: null, review: [] as string[], href: l ? `/live/review/${l.id}` : null, at: (l?.endedAt ?? l?.scheduledAt)?.toISOString() ?? null }
  if (!l) return { ...base, state: 'not_started', label: 'Not scheduled' }
  if (l.status === 'completed') {
    if (l.endReason === 'consent_withdrawn') return { ...base, state: 'stopped', label: 'Consent withdrawn' }
    const p = panelResult(l.scorecards, l.participants.filter((x) => x.role === 'interviewer').length)
    if (p.submitted < p.expected) return { ...base, state: 'in_progress', label: `Scorecards ${p.submitted} of ${p.expected}` }
    const flagged = summarizeIntegrity(episodes(l.integrity)).reviewStatus === 'FLAGGED_FOR_REVIEW'
    return { ...base, state: 'finished', label: 'Scored', score: p.score, recommendation: p.recommendation, review: [...(p.split ? ['The panel disagrees'] : []), ...(flagged ? [FLAG] : []), ...(l.identityVerdict === 'different' ? ['Identity concern'] : []), ...(p.score === null ? ['No scores entered'] : [])] }
  }
  if (l.status === 'cancelled' || l.status === 'no_show') return { ...base, state: 'stopped', label: LIVE_STATUS_LABEL[l.status] }
  return { ...base, state: l.status === 'live' ? 'in_progress' : 'invited', label: LIVE_STATUS_LABEL[l.status] }
}
const RESULT: Record<StageKey, (c: Row) => StageResult> = { screen: screenResult, solve: solveResult, interview: interviewResult }

export interface FunnelCandidate {
  id: string; name: string; email: string
  stage: StageKey | 'done'; status: 'active' | 'stopped'
  results: Partial<Record<StageKey, StageResult>>
  gate: GateOutcome
  history: FunnelMove[]
  live: { id: string; status: string; scheduledAt: string; durationMinutes: number; changeRequest: { at: string; note: string } | null; interviewers: { name: string; email: string }[] } | null
}
const readHistory = (v: unknown) => (Array.isArray(v) ? v as FunnelMove[] : [])

/** No stored position yet: they're at the first stage they haven't finished (else the first with any activity). */
function startStage(cfg: FunnelConfig, results: Partial<Record<StageKey, StageResult>>): StageKey {
  let at = cfg.stages[0].key
  for (const s of cfg.stages) if (results[s.key] && results[s.key]!.state !== 'not_started') at = s.key   // furthest stage with activity
  return at
}

export async function loadFunnel(positionId: string, agencyId: string) {
  const p = await prisma.position.findFirst({
    where: { id: positionId, agencyId },
    select: { id: true, title: true, company: true, funnel: true, clientId: true, solveAssignment: { select: { enabled: true, task: true } }, _count: { select: { liveInterviews: true } } },
  })
  if (!p) return null
  const saved = sanitizeFunnel(p.funnel)
  const cfg = saved ?? inferFunnel({ solveEnabled: !!p.solveAssignment?.enabled, hasInterview: p._count.liveInterviews > 0 })
  const rows = await prisma.candidate.findMany({ where: { positionId }, select: SELECT, orderBy: { uploadedAt: 'desc' }, take: 500 })
  const candidates = rows.map((c) => view(c, cfg))
  return { position: p, configured: !!saved, config: cfg, candidates }
}

function view(c: Row, cfg: FunnelConfig): FunnelCandidate {
  const results = Object.fromEntries(cfg.stages.map((s) => [s.key, RESULT[s.key](c)])) as Partial<Record<StageKey, StageResult>>
  const f = c.funnelProgress
  const known = f && (f.stage === 'done' || cfg.stages.some((s) => s.key === f.stage))   // the role's stages may have changed since
  const stage = known ? f!.stage as StageKey | 'done' : startStage(cfg, results)
  const gate = stage === 'done' ? 'waiting' : gateOutcome(results[stage], cfg.stages.find((s) => s.key === stage)!.gate)
  const l = c.liveInterviews.find((x) => x.status === 'scheduled' || x.status === 'live')
  return {
    id: c.id, name: c.name, email: c.email, stage, status: f?.status === 'stopped' ? 'stopped' : 'active', results, gate, history: readHistory(f?.history),
    live: l ? { id: l.id, status: l.status, scheduledAt: l.scheduledAt.toISOString(), durationMinutes: l.durationMinutes, changeRequest: (l.changeRequest as { at: string; note: string } | null) ?? null, interviewers: [...l.participants].filter((x) => x.role === 'interviewer').sort((a, b) => Number(b.isLead) - Number(a.isLead)).map((x) => ({ name: x.name, email: x.email })) } : null,
  }
}

async function record(c: FunnelCandidate, o: { positionId: string; agencyId: string; to: StageKey | 'done'; status: 'active' | 'stopped'; move: FunnelMove }) {
  const history = [...c.history, o.move].slice(-100) as unknown as Prisma.InputJsonValue
  await prisma.candidateFunnel.upsert({
    where: { candidateId: c.id },
    update: { stage: o.to, status: o.status, history, positionId: o.positionId, agencyId: o.agencyId },
    create: { candidateId: c.id, positionId: o.positionId, agencyId: o.agencyId, stage: o.to, status: o.status, history },
  })
}

export type MoveResult = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string }
/** A person moves a candidate: on, back, stop or resume. Going past an unmet bar needs a reason, kept on record. */
export async function moveCandidate(o: { positionId: string; agencyId: string; candidateId: string; action: 'advance' | 'back' | 'stop' | 'resume'; note: string; by: string }): Promise<MoveResult> {
  const f = await loadFunnel(o.positionId, o.agencyId)
  const c = f?.candidates.find((x) => x.id === o.candidateId)
  if (!f || !c) return { ok: false, status: 404, error: 'Candidate not found.' }
  const at = new Date().toISOString(), note = o.note ? { note: o.note } : {}
  const go = (to: StageKey | 'done', status: 'active' | 'stopped') => record(c, { positionId: o.positionId, agencyId: o.agencyId, to, status, move: { at, from: c.stage, to: status === 'stopped' ? 'stopped' : to, by: o.by, how: 'manual', ...note } })
  if (o.action === 'stop') { if (!o.note) return { ok: false, status: 400, error: 'Add a short reason. It is kept with the candidate.' }; await go(c.stage, 'stopped'); return { ok: true } }
  if (o.action === 'resume') { await go(c.stage, 'active'); return { ok: true } }
  if (c.status === 'stopped') return { ok: false, status: 409, error: 'This candidate was stopped. Resume them first.' }
  if (o.action === 'back') {
    const i = c.stage === 'done' ? f.config.stages.length : f.config.stages.findIndex((s) => s.key === c.stage)
    if (i < 1) return { ok: false, status: 409, error: 'They are already at the first stage.' }
    await go(f.config.stages[i - 1].key, 'active'); return { ok: true }
  }
  if (c.stage === 'done') return { ok: false, status: 409, error: 'They have finished every stage.' }
  if (['waiting', 'below', 'review'].includes(c.gate) && !o.note) return { ok: false, status: 400, error: c.gate === 'below' ? 'They are below the score you set for this stage. Add a short reason to move them on anyway.' : c.gate === 'review' ? `This result needs a look first (${c.results[c.stage]?.review.join(', ').toLowerCase() || 'no score'}). Add a short reason to move them on.` : 'They haven\'t finished this stage. Add a short reason to move them on anyway.' }
  await go(nextStage(f.config, c.stage), 'active')
  return { ok: true }
}

/** Apply score gates. Moves the POSITION only: invitations are always sent by a person. */
export async function applyGates(f: NonNullable<Awaited<ReturnType<typeof loadFunnel>>>, agencyId: string): Promise<string[]> {
  const moved: string[] = []
  if (!f.configured) return moved
  for (const c of f.candidates) {
    if (c.status !== 'active' || c.stage === 'done' || c.gate !== 'met') continue
    // Sent back by a person after this result? Then a person decides again.
    const back = [...c.history].reverse().find((h) => h.to === c.stage)
    const r = c.results[c.stage]!
    if (back && back.how === 'manual' && r.at && back.at > r.at) continue
    const to = nextStage(f.config, c.stage), min = f.config.stages.find((s) => s.key === c.stage)!.gate.minScore
    await record(c, { positionId: f.position.id, agencyId, to, status: 'active', move: { at: new Date().toISOString(), from: c.stage, to, by: 'Score gate', how: 'score', note: `${r.score} is at or above ${min}` } })
    moved.push(c.id)
  }
  if (moved.length) {
    console.info(JSON.stringify({ evt: 'funnel_gates_applied', positionId: f.position.id, moved: moved.length }))
    await prisma.notification.create({ data: { agencyId, type: 'funnel_advanced', title: moved.length === 1 ? 'Candidate moved on' : `${moved.length} candidates moved on`, body: `${moved.length === 1 ? `${f.candidates.find((c) => c.id === moved[0])?.name} met` : `${moved.length} candidates met`} the score set for ${f.position.title} and moved to the next stage. Send the next invitation when you're ready.`, link: `/positions/${f.position.id}?tab=funnel` } }).catch(() => {})
  }
  return moved
}

/** Background pass: roles with a score gate, recently active. Part of the report automation tick. */
export async function runFunnelGates(limit = 20) {
  const rows = await prisma.position.findMany({ where: { isDemo: false, agencyId: { not: null }, status: { notIn: ['closed', 'archived'] }, funnel: { path: ['auto'], equals: true } }, select: { id: true, agencyId: true }, orderBy: { updatedAt: 'desc' }, take: limit })
  let moved = 0
  for (const p of rows) { const f = await loadFunnel(p.id, p.agencyId!); if (f) moved += (await applyGates(f, p.agencyId!)).length }
  return { positions: rows.length, moved }
}
