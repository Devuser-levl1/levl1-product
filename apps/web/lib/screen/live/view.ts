import { prisma } from '@/lib/prisma'
import { decryptJson, decryptString } from '@/lib/screen/privacy/crypto'
import { openText } from '@/lib/screen/privacy/fields'
import { readCapturePolicy } from '@/lib/screen/privacy/policy'
import { readSelection } from '@/lib/screen/rubrics/types'
import { sttKeyterms } from '@/lib/screen/tech-terms'
import { judge0Configured } from '@/lib/screen/workspace/judge0'
import { maxReschedules } from '@/lib/screen/recovery/state'
import { earlierEvidence } from './manage'
import { readBrief, readCoverage } from './copilot'
import { gateFor, openRatings, readDraft } from './scorecard'
import { integrityView } from './integrity'
import { orgName, REOPEN_MS, type LiveParticipant, type LoadedLive } from './session'
import { isRec, PRESENT_MS, toCompetency } from './types'

// ── Who may see what (server-only) ─────────────────────────────────────────
// Two separate builders on purpose. candidateView/candidateTick must NEVER
// include anything from the copilot, the transcript, integrity, the résumé
// analysis or a scorecard. There is no shared "full" object to filter down.

const first = (n: string) => n.trim().split(/\s+/)[0] || n
export const isHere = (p: { lastSeenAt: Date | null; sessionId: string | null }) => !!p.sessionId && !!p.lastSeenAt && Date.now() - +p.lastSeenAt < PRESENT_MS

const common = (l: LoadedLive, me: LiveParticipant) => ({
  me: { id: me.id, name: me.name, isLead: me.isLead },
  status: l.status, positionTitle: l.position.title, company: l.position.company, orgName: orgName(l),
  brand: { logo: l.isDemo ? null : l.position.agency?.logoUrl ?? null, color: l.position.agency?.brandColor ?? '#4F46E5' },
  scheduledAt: l.scheduledAt.toISOString(), durationMinutes: l.durationMinutes, startedAt: l.startedAt?.toISOString() ?? null, endedAt: l.endedAt?.toISOString() ?? null,
  keyterms: sttKeyterms([], l.position.techStack),
  executionAvailable: judge0Configured(),
})

/** The shared surface. Everything in it is visible to everyone in the room. */
export const surfaceView = (l: LoadedLive) => ({
  surface: l.surface, rev: l.surfaceRev, pushRev: l.pushRev, language: l.language, code: openText(l.code) ?? '', board: decryptString(l.board), prompt: l.prompt, lastRun: decryptJson<Record<string, unknown> | null>(l.lastRun, null),
})

export function candidateView(l: LoadedLive, me: LiveParticipant) {
  const policy = readCapturePolicy()
  return {
    ...common(l, me), role: 'candidate' as const,
    firstName: first(l.candidate.name), candidateName: l.candidate.name,
    interviewers: l.participants.filter((p) => p.role === 'interviewer').map((p) => p.name),
    consentGiven: l.consentGiven, withdrawn: !!l.consentWithdrawnAt, checkedIn: !!l.checkinAt, admitted: !!me.admittedAt,
    notice: { mediaRetentionDays: policy.mediaRetentionDays, transcriptRetentionDays: policy.transcriptRetentionDays },
    changeRequested: !!l.changeRequest, canRequestChange: l.status === 'scheduled' && l.rescheduleCount < maxReschedules(),
    surface: surfaceView(l),
  }
}

export async function interviewerView(l: LoadedLive, me: LiveParticipant) {
  const [ev, screenPhoto] = await Promise.all([
    earlierEvidence(l.candidateId),
    prisma.interview.findUnique({ where: { candidateId: l.candidateId }, select: { mediaPurgedAt: true, consentWithdrawnAt: true, completedAt: true, verification: { select: { photoUrl: true, nameConfirmed: true } } } }),
  ])
  return {
    ...common(l, me), role: 'interviewer' as const,
    candidate: { name: l.candidate.name, title: l.candidate.currentTitle, company: l.candidate.currentCompany, years: l.candidate.totalYears, skills: l.candidate.topSkills, resume: l.candidate.resumeText },
    competencies: readSelection(l.rubric).map(toCompetency),
    round: l.round,
    earlier: { screen: ev.screen, solve: ev.solve, code: ev.code.map((c) => c.key) },
    identity: {
      hasScreenPhoto: !!screenPhoto?.verification?.photoUrl && !screenPhoto.mediaPurgedAt && !screenPhoto.consentWithdrawnAt, screenAt: screenPhoto?.completedAt?.toISOString() ?? null,
      hasCheckinPhoto: !!l.checkinPhoto, checkinName: l.checkinName, verdict: l.identityVerdict, by: l.identityBy,
    },
    surface: surfaceView(l),
    panel: await panelView(l, me),
    canReopen: l.status === 'completed' && l.endReason !== 'consent_withdrawn' && !!l.endedAt && Date.now() - +l.endedAt < REOPEN_MS,
  }
}

/** Everything in the interviewer's side panel that changes during the call. */
export async function panelView(l: LoadedLive, me: LiveParticipant) {
  const rubrics = readSelection(l.rubric)
  const [suggestions, notes, integrity, cards] = await Promise.all([
    prisma.liveInterviewSuggestion.findMany({ where: { liveInterviewId: l.id }, orderBy: { createdAt: 'desc' }, take: 40 }),
    prisma.liveInterviewNote.findMany({ where: { liveInterviewId: l.id, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 300 }),
    integrityView(l.id),
    prisma.liveInterviewScorecard.findMany({ where: { liveInterviewId: l.id } }),
  ])
  const mine = cards.find((c) => c.participantId === me.id)
  const ratings = mine ? openRatings(mine.ratings) : []
  // Independent judgment: another panellist's scorecard opens only after yours is in.
  const others = cards.filter((c) => c.participantId !== me.id)
  return {
    rev: l.panelRev,
    brief: { status: l.briefStatus, data: readBrief(l.brief) },
    coverage: readCoverage(l.coverage),
    suggestions: suggestions.map((s) => ({ id: s.id, kind: s.kind, text: openText(s.text) ?? '', why: openText(s.why) ?? '', rubricId: s.rubricId, refSeq: s.refSeq, status: s.status, at: s.createdAt.toISOString() })),
    notes: notes.map((n) => ({ id: n.id, author: n.author, authorName: n.authorName, mine: n.author === me.id, rubricId: n.rubricId, text: openText(n.text) ?? '', refSeq: n.refSeq, edited: n.edited, at: n.createdAt.toISOString() })),
    integrity,
    identityVerdict: l.identityVerdict,
    draft: { status: l.draftStatus, data: readDraft(l.draft), error: l.draftStatus === 'failed' ? 'The draft could not be prepared.' : null },
    scorecard: { status: mine?.status ?? 'none', ratings, recommendation: mine?.recommendation ?? null, summary: openText(mine?.summary ?? null) ?? '', overall: mine?.overallScore ?? null, gate: mine ? gateFor(rubrics, ratings, isRec(mine.recommendation) ? mine.recommendation : null) : null },
    panel: l.participants.filter((p) => p.role === 'interviewer' && p.id !== me.id).map((p) => {
      const c = others.find((x) => x.participantId === p.id)
      return { name: p.name, submitted: c?.status === 'submitted', card: mine?.status === 'submitted' && c?.status === 'submitted' ? { recommendation: c.recommendation, overall: c.overallScore, ratings: openRatings(c.ratings), summary: openText(c.summary) ?? '' } : null }
    }),
  }
}

export async function utterancesAfter(liveId: string, after: number) {
  const rows = await prisma.liveInterviewUtterance.findMany({ where: { liveInterviewId: liveId, seq: { gt: after } }, orderBy: { seq: 'asc' }, take: 400 })
  return rows.map((r) => ({ seq: r.seq, speaker: r.speaker, name: r.name, text: openText(r.text) ?? '', at: r.startedAt.toISOString(), endAt: r.endedAt.toISOString() }))
}
export type CandidateView = ReturnType<typeof candidateView>
export type InterviewerView = Awaited<ReturnType<typeof interviewerView>>
export type PanelView = Awaited<ReturnType<typeof panelView>>
export type UtteranceView = Awaited<ReturnType<typeof utterancesAfter>>[number]
export type SurfaceView = ReturnType<typeof surfaceView>
