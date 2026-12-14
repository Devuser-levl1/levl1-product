import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { positionScope } from '@/lib/screen/clients/scope'
import { summarizeIntegrity } from '@/lib/screen/integrity/summary'
import { episodes } from '@/lib/screen/live/episodes'
import { panelResult } from '@/lib/screen/live/scorecard'
import { conflicts, parseStart, sanitizeInterviewers, sanitizeMinutes, scheduleLive } from '@/lib/screen/live/manage'
import { prepareBrief } from '@/lib/screen/live/copilot'
import { LOAD_INCLUDE } from '@/lib/screen/live/session'
import { runLiveSweep } from '@/lib/screen/live/lifecycle'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// GET ?clientId=  → every human-led interview in the agency (optionally one client)
//                   + people who can be picked as interviewers
// POST { candidateId, startsAt, minutes, interviewers: [{ name, email }], sendEmail, allowConflict }
export async function GET(req: NextRequest) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const agencyId = a.session.agencyId
  void runLiveSweep({ agencyId }).catch(() => null)
  const clientId = req.nextUrl.searchParams.get('clientId') || undefined
  const [rows, team, past] = await Promise.all([
    prisma.liveInterview.findMany({
      where: { agencyId, position: positionScope(agencyId, clientId === 'none' ? null : clientId) }, orderBy: { scheduledAt: 'desc' }, take: 300,
      select: {
        id: true, status: true, endReason: true, round: true, scheduledAt: true, durationMinutes: true, startedAt: true, endedAt: true, changeRequest: true, identityVerdict: true, isDemo: true,
        candidate: { select: { id: true, name: true, email: true } }, position: { select: { id: true, title: true, company: true, clientId: true } },
        participants: { select: { id: true, role: true, name: true, email: true, isLead: true } }, scorecards: { select: { status: true, overallScore: true, recommendation: true, ratings: true } }, integrity: { select: { type: true, occurredAt: true, confidence: true } },
      },
    }),
    prisma.user.findMany({ where: { agencyId, disabledAt: null }, select: { name: true, email: true }, orderBy: { name: 'asc' }, take: 100 }),
    prisma.liveInterviewParticipant.findMany({ where: { role: 'interviewer', liveInterview: { agencyId } }, distinct: ['email'], select: { name: true, email: true }, take: 100 }),
  ])
  const people = new Map([...past, ...team].map((p) => [p.email.toLowerCase(), { name: p.name, email: p.email.toLowerCase() }]))
  return NextResponse.json({
    canEdit: a.canEdit, people: Array.from(people.values()).sort((x, y) => x.name.localeCompare(y.name)),
    interviews: rows.map(({ scorecards, integrity, participants, ...r }) => ({
      ...r, interviewers: participants.filter((p) => p.role === 'interviewer').map(({ id, name, email, isLead }) => ({ id, name, email, isLead })), candidateParticipantId: participants.find((p) => p.role === 'candidate')?.id ?? null,
      result: panelResult(scorecards, participants.filter((p) => p.role === 'interviewer').length), flagged: summarizeIntegrity(episodes(integrity)).reviewStatus === 'FLAGGED_FOR_REVIEW' || r.identityVerdict === 'different',
    })),
  })
}

export async function POST(req: NextRequest) {
  const a = recruiterAccess(req, { edit: true })
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const start = parseStart(b.startsAt), interviewers = sanitizeInterviewers(b.interviewers), minutes = sanitizeMinutes(b.minutes)
  if (!start) return NextResponse.json({ error: 'Pick a date and time that is not in the past.' }, { status: 400 })
  if (typeof b.candidateId !== 'string') return NextResponse.json({ error: 'Pick a candidate.' }, { status: 400 })
  const clash = await conflicts(a.session.agencyId, interviewers.map((i) => i.email), start, minutes)
  if (clash.length && b.allowConflict !== true) return NextResponse.json({ error: 'conflict', conflicts: clash }, { status: 409 })
  const r = await scheduleLive({ agencyId: a.session.agencyId, actor: a.session.email, candidateId: b.candidateId, start, minutes, interviewers, sendEmail: b.sendEmail !== false })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  // Résumé questions are ready before the interviewer opens the link.
  void prisma.liveInterview.findUnique({ where: { id: r.id }, include: LOAD_INCLUDE }).then((l) => l && prepareBrief(l)).catch(() => null)
  return NextResponse.json(r)
}
