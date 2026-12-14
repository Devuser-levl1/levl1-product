import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { openText } from '@/lib/screen/privacy/fields'
import { decryptString } from '@/lib/screen/privacy/crypto'
import { readSelection } from '@/lib/screen/rubrics/types'
import { cancelLive, conflicts, parseStart, rescheduleLive, resendLive, sanitizeInterviewers, sanitizeMinutes } from '@/lib/screen/live/manage'
import { gateFor, openRatings, panelResult, ratingOf, readDraft, runDraft } from '@/lib/screen/live/scorecard'
import { integrityView } from '@/lib/screen/live/integrity'
import { readCoverage } from '@/lib/screen/live/copilot'
import { recordingList } from '@/lib/screen/live/media'
import { auditLive, LOAD_INCLUDE, participantUrl } from '@/lib/screen/live/session'
import { utterancesAfter } from '@/lib/screen/live/view'
import { isRec, toCompetency } from '@/lib/screen/live/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// The hiring team's view of one interview (agency-scoped):
// GET  → scorecards, transcript, recording, integrity, identity, audit trail
// POST { action: reschedule | cancel | no_show | resend | links | retry_draft }
const load = (id: string, agencyId: string) => prisma.liveInterview.findFirst({ where: { id, agencyId }, include: LOAD_INCLUDE })

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const l = await load(params.id, a.session.agencyId)
  if (!l) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const rubrics = readSelection(l.rubric)
  const [cards, notes, integrity, utterances, recordings, screenPhoto] = await Promise.all([
    prisma.liveInterviewScorecard.findMany({ where: { liveInterviewId: l.id }, orderBy: { submittedAt: 'asc' } }),
    prisma.liveInterviewNote.findMany({ where: { liveInterviewId: l.id, deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    integrityView(l.id), utterancesAfter(l.id, 0), recordingList(l.id),
    prisma.interviewVerification.findFirst({ where: { interview: { candidateId: l.candidateId, mediaPurgedAt: null, consentWithdrawnAt: null }, photoUrl: { not: null } }, select: { id: true } }),
  ])
  const people = l.participants.filter((p) => p.role === 'interviewer')
  // Someone on this panel who hasn't scored yet can't read the others' scorecards here either.
  const me = people.find((p) => p.email.toLowerCase() === a.session.email.toLowerCase())
  const held = !!me && people.length > 1 && cards.find((c) => c.participantId === me.id)?.status !== 'submitted'
  const all = panelResult(cards, people.length)
  return NextResponse.json({
    held,
    id: l.id, canEdit: a.canEdit, status: l.status, endReason: l.endReason, round: l.round, scheduledAt: l.scheduledAt, startedAt: l.startedAt, endedAt: l.endedAt, durationMinutes: l.durationMinutes,
    candidate: { id: l.candidateId, name: l.candidate.name, email: l.candidate.email }, position: { id: l.positionId, title: l.position.title, company: l.position.company },
    competencies: rubrics.map(toCompetency), coverage: readCoverage(l.coverage),
    identity: { verdict: l.identityVerdict, by: l.identityBy, at: l.identityAt, checkinName: l.checkinName, hasCheckinPhoto: !!l.checkinPhoto && !l.mediaPurgedAt, hasScreenPhoto: !!screenPhoto },
    consent: { given: l.consentGiven, at: l.consentAt, version: l.consentNoticeVersion, withdrawnAt: l.consentWithdrawnAt },
    result: held ? { ...all, score: null, recommendation: null, split: false, spread: [] } : all,
    // A draft scorecard is private to its author until they submit it.
    scorecards: people.map((p) => {
      const c = cards.find((x) => x.participantId === p.id)
      if (c?.status !== 'submitted') return { name: p.name, email: p.email, status: c ? 'draft' : 'none' }
      if (held) return { name: p.name, email: p.email, status: 'held' }
      const ratings = openRatings(c.ratings), rec = isRec(c.recommendation) ? c.recommendation : null
      return { name: p.name, email: p.email, status: 'submitted', submittedAt: c.submittedAt, overall: c.overallScore, recommendation: rec, summary: openText(c.summary) ?? '', ratings: ratings.map((r) => ({ ...r, rating: ratingOf(r.score) })), gate: gateFor(rubrics, ratings, rec) }
    }),
    draft: { status: l.draftStatus, data: readDraft(l.draft) },
    notes: notes.map((n) => ({ id: n.id, authorName: n.authorName, ai: n.author === 'copilot', edited: n.edited, rubricId: n.rubricId, text: openText(n.text) ?? '', refSeq: n.refSeq })),
    integrity, utterances, recordings,
    work: { language: l.language, code: openText(l.code), board: decryptString(l.board), prompt: l.prompt },
    purged: { media: l.mediaPurgedAt, transcript: l.transcriptPurgedAt },
    people: l.participants.map((p) => ({ id: p.id, role: p.role, name: p.name, email: p.email, joinedAt: p.joinedAt })),
    audit: Array.isArray(l.auditLog) ? l.auditLog : [],
  })
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req, { edit: true })
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const agencyId = a.session.agencyId, actor = a.session.email
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const done = (r: { ok: boolean; status?: number; error?: string }) => NextResponse.json(r.ok ? r : { error: r.error }, { status: r.ok ? 200 : r.status })
  switch (b.action) {
    case 'reschedule': {
      const start = parseStart(b.startsAt), people = b.interviewers === undefined ? undefined : sanitizeInterviewers(b.interviewers), minutes = b.minutes === undefined ? undefined : sanitizeMinutes(b.minutes)
      if (!start) return NextResponse.json({ error: 'Pick a date and time that is not in the past.' }, { status: 400 })
      const l = await load(params.id, agencyId)
      if (!l) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const clash = await conflicts(agencyId, (people ?? l.participants.filter((p) => p.role === 'interviewer')).map((p) => p.email), start, minutes ?? l.durationMinutes, l.id)
      if (clash.length && b.allowConflict !== true) return NextResponse.json({ error: 'conflict', conflicts: clash }, { status: 409 })
      return done(await rescheduleLive(params.id, agencyId, actor, { start, minutes, interviewers: people }))
    }
    case 'cancel': return done(await cancelLive(params.id, agencyId, actor, 'cancelled'))
    case 'no_show': return done(await cancelLive(params.id, agencyId, actor, 'no_show'))
    case 'resend': return done(await resendLive(params.id, agencyId, actor, String(b.participantId ?? '')))
    case 'links': {
      const l = await load(params.id, agencyId)
      if (!l) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      await auditLive(l.id, 'links_copied', actor)
      return NextResponse.json({ links: l.participants.map((p) => ({ id: p.id, role: p.role, name: p.name, url: participantUrl(p) })) })
    }
    case 'retry_draft': {
      if (!await load(params.id, agencyId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      void runDraft(params.id, true)
      return NextResponse.json({ ok: true })
    }
    default: return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  }
}
