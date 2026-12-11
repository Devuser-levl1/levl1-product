import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { agencyClient, positionScope } from '@/lib/screen/clients/scope'

export const dynamic = 'force-dynamic'

// ── One client (agency sub-org): its roles, candidates, interviews and usage ──
// Agency first: the client must belong to the caller's agency (404 otherwise),
// and every related query is scoped `position: { agencyId, clientId }` — so a
// position from another agency that points at this client id never shows up.
// Slice 1 resolves candidates / interviews / Solve through Position.clientId.

const LIST_CAP = 500

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const access = recruiterAccess(req)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const agencyId = access.session.agencyId

  const client = await agencyClient(agencyId, params.id)
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 })

  const scope = positionScope(agencyId, client.id)
  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const realInterviews = { isDemo: false, position: scope }
  const realSolves = { agencyId, isDemo: false, position: scope }

  const [positions, candidates, interviews, sentAll, doneAll, sentMonth, doneMonth, solveAll, solveSubAll, solveMonth, solveSubMonth] = await Promise.all([
    prisma.position.findMany({
      where: scope,
      select: { id: true, title: true, status: true, createdAt: true, _count: { select: { candidates: true, interviews: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.candidate.findMany({
      where: { isDemo: false, position: scope },
      select: { id: true, name: true, status: true, score: true, recommendation: true, uploadedAt: true,
        position: { select: { id: true, title: true } }, interview: { select: { id: true, status: true } } },
      orderBy: { uploadedAt: 'desc' },
      take: LIST_CAP,
    }),
    prisma.interview.findMany({
      where: realInterviews,
      select: { id: true, status: true, reportStatus: true, scheduledAt: true, createdAt: true, completedAt: true,
        candidate: { select: { name: true } }, position: { select: { id: true, title: true } } },
      orderBy: { createdAt: 'desc' },
      take: LIST_CAP,
    }),
    prisma.interview.count({ where: realInterviews }),
    prisma.interview.count({ where: { ...realInterviews, status: 'completed' } }),
    prisma.interview.count({ where: { ...realInterviews, createdAt: { gte: monthStart } } }),
    prisma.interview.count({ where: { ...realInterviews, status: 'completed', completedAt: { gte: monthStart } } }),
    prisma.solveSubmission.count({ where: realSolves }),
    prisma.solveSubmission.count({ where: { ...realSolves, submittedAt: { not: null } } }),
    prisma.solveSubmission.count({ where: { ...realSolves, invitedAt: { gte: monthStart } } }),
    prisma.solveSubmission.count({ where: { ...realSolves, submittedAt: { gte: monthStart } } }),
  ])

  return NextResponse.json({
    client: {
      id: client.id, name: client.name, industry: client.industry, website: client.website, status: client.status,
      contactName: client.contactName, contactEmail: client.contactEmail, contactPhone: client.contactPhone,
      managerEmail: client.managerEmail, l2Threshold: client.l2Threshold, createdAt: client.createdAt,
    },
    positions: positions.map((p) => ({ id: p.id, title: p.title, status: p.status, createdAt: p.createdAt, candidates: p._count.candidates, interviews: p._count.interviews })),
    candidates: candidates.map((c) => ({ id: c.id, name: c.name, status: c.status, score: c.score, recommendation: c.recommendation, uploadedAt: c.uploadedAt,
      positionId: c.position.id, positionTitle: c.position.title, interviewId: c.interview?.id ?? null })),
    interviews: interviews.map((i) => ({ id: i.id, status: i.status, reportStatus: i.reportStatus, scheduledAt: i.scheduledAt, createdAt: i.createdAt, completedAt: i.completedAt,
      candidate: i.candidate.name, positionId: i.position.id, positionTitle: i.position.title })),
    // Segmentation only — the agency's plan allowance is the enforced number.
    usage: {
      thisMonth: { screenSent: sentMonth, screenCompleted: doneMonth, solveSent: solveMonth, solveSubmitted: solveSubMonth },
      allTime: { screenSent: sentAll, screenCompleted: doneAll, solveSent: solveAll, solveSubmitted: solveSubAll },
    },
    truncated: candidates.length >= LIST_CAP || interviews.length >= LIST_CAP,
  })
}
