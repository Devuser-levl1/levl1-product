import { prisma } from '@/lib/prisma'
import { recoveryState } from '@/lib/screen/recovery/state'
import { getDemoPersona } from '@/lib/screen/demo/personas'
import { INTERNAL_AGENCY_NAMES } from '@/lib/screen/sandbox/run'

// ── Internal admin console: read models (server) ───────────────────────────
// Every query here is REAL data only: demo-gallery and sandbox runs are
// isDemo=true and excluded; internal agencies (demo / sandbox) are not
// customers. Nothing here writes.

const DAY = 86_400_000
const since = (days: number) => new Date(Date.now() - days * DAY)
const real = { isDemo: false } as const
const customerAgency = { name: { notIn: INTERNAL_AGENCY_NAMES } }

export interface FunnelStep { key: string; label: string; count: number }

// ── Overview ────────────────────────────────────────────────────────────────
export async function overview(days = 30) {
  const from = since(days)
  const screenWin = { ...real, createdAt: { gte: from } }
  const solveWin = { ...real, invitedAt: { gte: from } }
  const [
    sInvited, sScheduled, sStarted, sCompleted, sReported,
    vInvited, vStarted, vSubmitted, vDefended, vReported,
    completedRows, reportFailed, reportMissing,
    demoLeads, requests, activeAccounts, totalAccounts, recent,
  ] = await Promise.all([
    prisma.interview.count({ where: screenWin }),
    prisma.interview.count({ where: { ...screenWin, OR: [{ scheduledAt: { not: null } }, { startedAt: { not: null } }] } }),
    prisma.interview.count({ where: { ...screenWin, startedAt: { not: null } } }),
    prisma.interview.count({ where: { ...screenWin, status: 'completed' } }),
    prisma.interview.count({ where: { ...screenWin, status: 'completed', candidate: { report: { isNot: null } } } }),
    prisma.solveSubmission.count({ where: solveWin }),
    prisma.solveSubmission.count({ where: { ...solveWin, startedAt: { not: null } } }),
    prisma.solveSubmission.count({ where: { ...solveWin, submittedAt: { not: null } } }),
    prisma.solveSubmission.count({ where: { ...solveWin, submittedAt: { not: null }, defenseStatus: { in: ['completed', 'not_required'] } } }),
    prisma.solveSubmission.count({ where: { ...solveWin, reportStatus: 'ready' } }),
    prisma.interview.findMany({ where: { ...real, status: 'completed', completedAt: { gte: from } }, select: { completedAt: true } }),
    prisma.interview.count({ where: { ...real, status: 'completed', reportStatus: 'failed', candidate: { report: null } } }),
    prisma.interview.count({ where: { ...real, status: 'completed', completedAt: { lt: new Date(Date.now() - 15 * 60_000) }, candidate: { report: null }, OR: [{ terminationReason: null }, { terminationReason: { not: 'CONSENT_WITHDRAWN' } }] } }),
    prisma.demoLead.count({ where: { createdAt: { gte: from } } }),
    prisma.demoRequest.count({ where: { createdAt: { gte: from } } }),
    prisma.agency.count({ where: { ...customerAgency, positions: { some: { interviews: { some: { ...real, createdAt: { gte: from } } } } } } }),
    prisma.agency.count({ where: customerAgency }),
    prisma.interview.findMany({
      where: { ...real, status: 'completed' }, orderBy: { completedAt: 'desc' }, take: 8,
      select: { id: true, completedAt: true, reportStatus: true, terminationReason: true, candidate: { select: { name: true, report: { select: { overallScore: true, recommendation: true } } } }, position: { select: { title: true, agency: { select: { name: true } } } } },
    }),
  ])

  // Completed Screen sessions per day (IST calendar days), oldest → newest.
  const key = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)
  const buckets = new Map<string, number>()
  for (let i = days - 1; i >= 0; i--) buckets.set(key(new Date(Date.now() - i * DAY)), 0)
  for (const r of completedRows) if (r.completedAt) { const k = key(r.completedAt); if (buckets.has(k)) buckets.set(k, (buckets.get(k) ?? 0) + 1) }

  return {
    days,
    kpis: {
      screenCompleted: sCompleted,
      completionRate: sStarted ? Math.round((sCompleted / sStarted) * 100) : null,
      reportIssues: reportMissing,
      reportFailed,
      solveSubmitted: vSubmitted,
      leads: demoLeads + requests, demoLeads, requests,
      activeAccounts, totalAccounts,
    },
    funnels: {
      screen: [
        { key: 'invited', label: 'Invited', count: sInvited },
        { key: 'scheduled', label: 'Scheduled', count: sScheduled },
        { key: 'started', label: 'Started', count: sStarted },
        { key: 'completed', label: 'Completed', count: sCompleted },
        { key: 'reported', label: 'Report ready', count: sReported },
      ] as FunnelStep[],
      solve: [
        { key: 'invited', label: 'Invited', count: vInvited },
        { key: 'started', label: 'Started', count: vStarted },
        { key: 'submitted', label: 'Submitted', count: vSubmitted },
        { key: 'defended', label: 'Defended', count: vDefended },
        { key: 'reported', label: 'Report ready', count: vReported },
      ] as FunnelStep[],
    },
    trend: Array.from(buckets.entries()).map(([day, completed]) => ({ day, completed })),
    recent: recent.map((r) => ({
      id: r.id, candidate: r.candidate.name, role: r.position.title, account: r.position.agency?.name ?? '—',
      score: r.candidate.report?.overallScore ?? null, recommendation: r.candidate.report?.recommendation ?? null,
      reportStatus: r.candidate.report ? 'ready' : r.reportStatus ?? 'pending', ended: r.terminationReason, at: r.completedAt,
    })),
  }
}

// ── Screen sessions ─────────────────────────────────────────────────────────
export async function screenSessions(opts: { days?: number } = {}) {
  const rows = await prisma.interview.findMany({
    where: { ...real, ...(opts.days ? { createdAt: { gte: since(opts.days) } } : {}) },
    orderBy: { createdAt: 'desc' }, take: 400,
    select: {
      id: true, status: true, createdAt: true, scheduledAt: true, startedAt: true, completedAt: true, terminationReason: true, attempt: true, reportStatus: true, reportError: true,
      liveState: { select: { lastBeatAt: true } },
      candidate: { select: { name: true, status: true, report: { select: { overallScore: true, recommendation: true } } } },
      position: { select: { title: true, agency: { select: { id: true, name: true } } } },
    },
  })
  const flags = rows.length ? await prisma.interviewIntegrityEvent.groupBy({ by: ['interviewId', 'attempt'], where: { interviewId: { in: rows.map((r) => r.id) } }, _count: { _all: true } }) : []
  const flagOf = new Map(flags.map((f) => [`${f.interviewId}:${f.attempt}`, f._count._all]))
  return rows.map((r) => ({
    id: r.id, candidate: r.candidate.name, stage: r.candidate.status, role: r.position.title,
    account: r.position.agency?.name ?? '—', accountId: r.position.agency?.id ?? null,
    status: r.status, state: recoveryState({ status: r.status, terminationReason: r.terminationReason, lastBeatAt: r.liveState?.lastBeatAt, startedAt: r.startedAt }),
    ended: r.terminationReason, attempt: r.attempt,
    report: r.candidate.report ? { score: r.candidate.report.overallScore, recommendation: r.candidate.report.recommendation } : null,
    reportStatus: r.candidate.report ? 'ready' : r.reportStatus, reportError: r.reportError,
    integrityEvents: flagOf.get(`${r.id}:${r.attempt}`) ?? 0,
    createdAt: r.createdAt, scheduledAt: r.scheduledAt, startedAt: r.startedAt, completedAt: r.completedAt,
  }))
}

// ── Solve submissions ───────────────────────────────────────────────────────
export async function solveSubmissions() {
  const rows = await prisma.solveSubmission.findMany({
    where: real, orderBy: { invitedAt: 'desc' }, take: 400,
    select: { id: true, agencyId: true, status: true, invitedAt: true, startedAt: true, submittedAt: true, autoSubmitted: true, submissionQuality: true, aiPromptCount: true, defenseStatus: true, score: true, recommendation: true, reportStatus: true, reportError: true,
      candidate: { select: { name: true } }, position: { select: { title: true } } },
  })
  const agencies = await prisma.agency.findMany({ where: { id: { in: Array.from(new Set(rows.map((r) => r.agencyId))) } }, select: { id: true, name: true } })
  const nameOf = new Map(agencies.map((a) => [a.id, a.name]))
  return rows.map((r) => ({
    id: r.id, candidate: r.candidate.name, role: r.position.title, account: nameOf.get(r.agencyId) ?? '—',
    status: r.status, invitedAt: r.invitedAt, startedAt: r.startedAt, submittedAt: r.submittedAt, autoSubmitted: r.autoSubmitted,
    quality: r.submissionQuality, aiPrompts: r.aiPromptCount, defense: r.defenseStatus,
    score: r.score, recommendation: r.recommendation, reportStatus: r.reportStatus, reportError: r.reportError,
  }))
}

// ── Accounts (customer agencies) with per-stage usage ───────────────────────
export async function accounts() {
  const list = await prisma.agency.findMany({
    where: customerAgency, orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, plan: true, trialExpiresAt: true, interviewsUsed: true, interviewsLimit: true, createdAt: true, users: { select: { lastLoginAt: true } }, _count: { select: { positions: true } } },
  })
  const ids = list.map((a) => a.id)
  const from = since(30)
  const [screen30, screenAll, solveAll] = await Promise.all([
    Promise.all(ids.map((id) => prisma.interview.count({ where: { ...real, status: 'completed', completedAt: { gte: from }, position: { agencyId: id } } }))),
    Promise.all(ids.map((id) => prisma.interview.count({ where: { ...real, status: 'completed', position: { agencyId: id } } }))),
    prisma.solveSubmission.groupBy({ by: ['agencyId'], where: { ...real, agencyId: { in: ids }, submittedAt: { not: null } }, _count: { _all: true } }),
  ])
  const solveOf = new Map(solveAll.map((g) => [g.agencyId, g._count._all]))
  return list.map((a, i) => ({
    id: a.id, name: a.name, plan: a.plan, trialExpiresAt: a.trialExpiresAt, createdAt: a.createdAt,
    users: a.users.length, positions: a._count.positions,
    lastActive: a.users.map((u) => u.lastLoginAt).filter(Boolean).sort((x, y) => (y as Date).getTime() - (x as Date).getTime())[0] ?? null,
    usage: { screenCompleted30: screen30[i], screenCompleted: screenAll[i], solveSubmitted: solveOf.get(a.id) ?? 0, interviewsUsed: a.interviewsUsed, interviewsLimit: a.interviewsLimit },
  }))
}

// ── Leads ───────────────────────────────────────────────────────────────────
export async function leads() {
  const [demo, requests] = await Promise.all([
    prisma.demoLead.findMany({ orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.demoRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 1000 }),
  ])
  return {
    demo: demo.map((l) => {
      const solve = l.personaSlug.startsWith('solve:')
      const slug = solve ? l.personaSlug.slice(6) : l.personaSlug
      const role = getDemoPersona(slug)?.title   // Solve demos use the same role personas
      return { id: l.id, name: l.name, email: l.email, product: solve ? 'Solve' : 'Screen', role: role ?? slug, marketingConsent: l.marketingConsent, at: l.createdAt }
    }),
    requests: requests.map((r) => ({ id: r.id, name: r.name, email: r.email, company: r.company, role: r.role, teamSize: r.teamSize, message: r.message, at: r.createdAt })),
  }
}

// ── Report health (Screen + Solve) ──────────────────────────────────────────
export async function reportHealth() {
  const stale = new Date(Date.now() - 15 * 60_000)
  const [screen, solve] = await Promise.all([
    prisma.interview.findMany({
      where: { ...real, status: 'completed', candidate: { report: null }, OR: [{ reportStatus: 'failed' }, { completedAt: { lt: stale } }], NOT: { terminationReason: 'CONSENT_WITHDRAWN' } },
      orderBy: { completedAt: 'desc' }, take: 200,
      select: { id: true, candidateId: true, completedAt: true, terminationReason: true, reportStatus: true, reportError: true, reportAttempts: true, reportUpdatedAt: true, candidate: { select: { name: true } }, position: { select: { title: true, agency: { select: { name: true } } } } },
    }),
    prisma.solveSubmission.findMany({
      where: { ...real, submittedAt: { not: null }, OR: [{ reportStatus: 'failed' }, { reportStatus: null, submittedAt: { lt: stale } }, { reportStatus: 'generating', reportUpdatedAt: { lt: stale } }] },
      orderBy: { submittedAt: 'desc' }, take: 200,
      select: { id: true, submittedAt: true, reportStatus: true, reportError: true, reportAttempts: true, candidate: { select: { name: true } }, position: { select: { title: true } } },
    }),
  ])
  return {
    screen: screen.map((r) => ({ id: r.id, candidateId: r.candidateId, candidate: r.candidate.name, role: r.position.title, account: r.position.agency?.name ?? '—', completedAt: r.completedAt, ended: r.terminationReason, status: r.reportStatus ?? 'missing', error: r.reportError, attempts: r.reportAttempts, updatedAt: r.reportUpdatedAt })),
    solve: solve.map((r) => ({ id: r.id, candidate: r.candidate.name, role: r.position.title, submittedAt: r.submittedAt, status: r.reportStatus ?? 'missing', error: r.reportError, attempts: r.reportAttempts })),
  }
}

// ── Support inbox ───────────────────────────────────────────────────────────
export async function supportInbox() {
  const [tickets, feedback] = await Promise.all([
    prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, take: 300 }),
    prisma.feedback.findMany({ orderBy: { createdAt: 'desc' }, take: 300 }),
  ])
  return {
    tickets: tickets.map((t) => ({ id: t.id, number: t.ticketNumber, type: t.issueType, subject: t.subject, description: t.description, email: t.userEmail, status: t.status, at: t.createdAt })),
    feedback: feedback.map((f) => ({ id: f.id, rating: f.rating, comment: f.comment, page: f.page, at: f.createdAt })),
  }
}
