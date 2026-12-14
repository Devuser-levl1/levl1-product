import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'

export const dynamic = 'force-dynamic'

// ── Workspace usage (Screen-scoped, admins only) ────────────────────────────
// GET ?period=month|30d|90d
// Everything is filtered by the caller's agencyId (from the session) and
// excludes demo / sandbox runs. Sources, in order of truth:
//   • Interview + Candidate rows  → Screen interviews: real status, completion,
//                                   report state and pipeline stage
//   • SolveSubmission rows        → Solve take-homes (invitedBy = who sent it)
//   • StageUsageEvent ledger      → metered Solve actions (invites, submissions,
//                                   defends). Only Solve writes to it today.
//   • Agency plan counters        → interviews used vs. the plan's allowance
// Usage only — no prices, costs or margins.

// The ONLY ledger rows customers may see. The same table also holds internal
// cost events (kind 'cost') — select billing kinds explicitly, never "all".
const LEDGER_LABEL: Record<string, string> = { solve_invite: 'Solve invites sent', solve_submission: 'Solve submissions', solve_defense: 'Solve defend interviews', solve_exec: 'Code runs (Solve)', solve_ai: 'AI assistant prompts (Solve)', interview_completed: 'Human-led interviews completed' }

const PERIODS = { month: 'This month', '30d': 'Last 30 days', '90d': 'Last 90 days' } as const
type Period = keyof typeof PERIODS
const DAY = 86400_000
const dayKey = (d: Date) => d.toISOString().slice(0, 10)

function screenOutcome(status: string, reportStatus: string | null, termination: string | null) {
  if (status === 'completed') return reportStatus === 'ready' ? 'Completed · report ready' : reportStatus === 'failed' ? 'Completed · report failed' : 'Completed · report pending'
  if (status === 'in_progress') return 'In progress'
  if (status === 'scheduled') return 'Scheduled'
  if (status === 'cancelled') return 'Cancelled'
  if (status === 'expired') return 'Expired — not taken'
  if (termination === 'TERMINATED_BY_CANDIDATE' || termination === 'CONSENT_WITHDRAWN' || termination === 'ABANDONED') return 'Incomplete — candidate left'
  return 'Invited'
}

export async function GET(req: NextRequest) {
  const access = recruiterAccess(req, { admin: true })
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const agencyId = access.session.agencyId

  const p = new URL(req.url).searchParams.get('period') as Period | null
  const period: Period = p && p in PERIODS ? p : '30d'
  const now = new Date()
  const since = period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getTime() - (period === '90d' ? 90 : 30) * DAY)

  const interviewWhere = { isDemo: false, position: { agencyId }, createdAt: { gte: since } }
  const [agency, interviews, solves, ledger, members, clients] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { accountType: true, plan: true, interviewsUsed: true, interviewsLimit: true, trialLimit: true, trialExpiresAt: true, currentPeriodEnd: true } }),
    prisma.interview.findMany({
      where: interviewWhere,
      select: { id: true, status: true, reportStatus: true, terminationReason: true, createdAt: true, completedAt: true,
        position: { select: { id: true, title: true, clientId: true } }, candidate: { select: { id: true, name: true, status: true, recommendation: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    }),
    prisma.solveSubmission.findMany({
      where: { agencyId, isDemo: false, invitedAt: { gte: since } },
      select: { id: true, status: true, invitedAt: true, submittedAt: true, invitedBy: true, position: { select: { title: true, clientId: true } }, candidate: { select: { name: true } } },
      orderBy: { invitedAt: 'desc' },
      take: 5000,
    }),
    prisma.stageUsageEvent.groupBy({ by: ['stage', 'kind'], where: { agencyId, kind: { in: Object.keys(LEDGER_LABEL) }, isDemo: false, createdAt: { gte: since } }, _sum: { units: true }, _count: { _all: true } }),
    prisma.user.findMany({ where: { agencyId }, select: { email: true, name: true } }),
    prisma.client.findMany({ where: { agencyId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  if (!agency) return NextResponse.json({ error: 'Workspace not found.' }, { status: 404 })

  // ── Screen
  const sCompleted = interviews.filter((i) => i.status === 'completed')
  const sIncomplete = interviews.filter((i) => i.status !== 'completed' && (i.status === 'expired' || i.status === 'cancelled' || !!i.terminationReason && i.terminationReason !== 'COMPLETED'))
  const sOpen = interviews.length - sCompleted.length - sIncomplete.length

  // ── Solve
  const vSubmitted = solves.filter((s) => !!s.submittedAt)
  const vExpired = solves.filter((s) => s.status === 'expired')

  // ── Trend (per day, completions)
  const days: { day: string; screen: number; solve: number }[] = []
  for (let t = new Date(dayKey(since)).getTime(); t <= now.getTime(); t += DAY) days.push({ day: dayKey(new Date(t)), screen: 0, solve: 0 })
  const idx = new Map(days.map((d, i) => [d.day, i]))
  const bump = (at: Date | null, f: 'screen' | 'solve') => { const k = at ? idx.get(dayKey(at)) : undefined; if (k !== undefined) days[k][f]++ }
  for (const i of sCompleted) bump(i.completedAt, 'screen')
  for (const s of vSubmitted) bump(s.submittedAt, 'solve')

  // ── By role (position)
  const roles = new Map<string, { role: string; screenSent: number; screenCompleted: number; solveSent: number; solveSubmitted: number }>()
  const roleRow = (title: string) => roles.get(title) ?? roles.set(title, { role: title, screenSent: 0, screenCompleted: 0, solveSent: 0, solveSubmitted: 0 }).get(title)!
  for (const i of interviews) { const r = roleRow(i.position.title); r.screenSent++; if (i.status === 'completed') r.screenCompleted++ }
  for (const s of solves) { const r = roleRow(s.position.title); r.solveSent++; if (s.submittedAt) r.solveSubmitted++ }

  // ── By client (agency sub-org). Segmentation only — the agency total above is
  // the enforced allowance. Slice 1 resolves the client through Position.clientId.
  const NO_CLIENT = '__none'
  const byClientMap = new Map<string, { clientId: string | null; client: string; screenSent: number; screenCompleted: number; solveSent: number; solveSubmitted: number }>()
  for (const c of clients) byClientMap.set(c.id, { clientId: c.id, client: c.name, screenSent: 0, screenCompleted: 0, solveSent: 0, solveSubmitted: 0 })
  const clientRow = (id: string | null) => {
    const key = id && byClientMap.has(id) ? id : NO_CLIENT
    return byClientMap.get(key) ?? byClientMap.set(key, { clientId: null, client: 'No client assigned', screenSent: 0, screenCompleted: 0, solveSent: 0, solveSubmitted: 0 }).get(key)!
  }
  for (const i of interviews) { const r = clientRow(i.position.clientId); r.screenSent++; if (i.status === 'completed') r.screenCompleted++ }
  for (const s of solves) { const r = clientRow(s.position.clientId); r.solveSent++; if (s.submittedAt) r.solveSubmitted++ }

  // ── By team member — only Solve records who sent it (invitedBy = email).
  const nameOf = new Map(members.map((m) => [m.email.toLowerCase(), m.name]))
  const byMember = new Map<string, { member: string; solveSent: number; solveSubmitted: number }>()
  for (const s of solves) {
    const key = (s.invitedBy ?? 'unknown').toLowerCase()
    const r = byMember.get(key) ?? byMember.set(key, { member: nameOf.get(key) ?? (key === 'unknown' ? 'Unknown' : key), solveSent: 0, solveSubmitted: 0 }).get(key)!
    r.solveSent++; if (s.submittedAt) r.solveSubmitted++
  }

  // ── Allowance (plan counters; enterprise = unlimited)
  const limit = agency.plan === 'enterprise' ? null : agency.plan === 'trial' ? agency.trialLimit : agency.interviewsLimit

  return NextResponse.json({
    period, periodLabel: PERIODS[period], since: since.toISOString(),
    allowance: {
      plan: agency.plan, used: agency.interviewsUsed, limit,
      remaining: limit === null ? null : Math.max(0, limit - agency.interviewsUsed),
      renewsAt: agency.plan === 'trial' ? agency.trialExpiresAt : agency.currentPeriodEnd,
      basis: agency.plan === 'trial' ? 'trial' : 'billing period',
    },
    screen: { sent: interviews.length, completed: sCompleted.length, incomplete: sIncomplete.length, open: sOpen,
      reportsReady: sCompleted.filter((i) => i.reportStatus === 'ready').length },
    solve: { sent: solves.length, submitted: vSubmitted.length, expired: vExpired.length, open: solves.length - vSubmitted.length - vExpired.length },
    ledger: ledger.map((l) => ({ stage: l.stage, kind: l.kind, label: LEDGER_LABEL[l.kind] ?? l.kind, events: l._count._all, units: l._sum.units ?? 0 })),
    trend: days,
    byRole: Array.from(roles.values()).sort((a, b) => b.screenSent + b.solveSent - a.screenSent - a.solveSent).slice(0, 25),
    byMember: Array.from(byMember.values()).sort((a, b) => b.solveSent - a.solveSent),
    // Company accounts have no clients → null (the page hides the section).
    byClient: agency.accountType === 'company' ? null : Array.from(byClientMap.values())
      .sort((a, b) => (a.clientId === null ? 1 : 0) - (b.clientId === null ? 1 : 0) || b.screenSent + b.solveSent - a.screenSent - a.solveSent || a.client.localeCompare(b.client)),
    memberAttribution: { screen: false, solve: true },
    recent: [
      ...interviews.slice(0, 60).map((i) => ({ id: i.id, product: 'Screen', candidate: i.candidate.name, candidateId: i.candidate.id, role: i.position.title, by: null as string | null,
        at: i.createdAt, completedAt: i.completedAt, status: screenOutcome(i.status, i.reportStatus, i.terminationReason), stage: i.candidate.status, recommendation: i.candidate.recommendation })),
      ...solves.slice(0, 60).map((s) => ({ id: s.id, product: 'Solve', candidate: s.candidate.name, candidateId: null, role: s.position.title,
        by: s.invitedBy ? nameOf.get(s.invitedBy.toLowerCase()) ?? s.invitedBy : null,
        at: s.invitedAt, completedAt: s.submittedAt, status: s.submittedAt ? 'Submitted' : s.status === 'expired' ? 'Expired — not taken' : s.status === 'started' ? 'In progress' : 'Invited', stage: null, recommendation: null })),
    ].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 80),
  })
}
