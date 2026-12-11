import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { effectiveInterviewMinutes } from '@/lib/screen/session/duration'
import { getSessionFromRequest } from '@/lib/auth'
import { TERMINATION_REASONS } from '@/lib/screen/session/lifecycle'
import { resolveInterviewerVoice } from '@/lib/screen/interviewer-voice'
import { openArray, sealJson } from '@/lib/screen/privacy/fields'
import { purgeMediaFor } from '@/lib/screen/privacy/retention'
import { logWithdrawal } from '@/lib/screen/privacy/consent'
import { readCapturePolicy } from '@/lib/screen/privacy/policy'
import { archiveAttempt, linkKeyError } from '@/lib/screen/recovery/server'
import { recoveryState, retakePolicy, maxSelfRetakes } from '@/lib/screen/recovery/state'
import { ensureReportAutomation, syncCandidateStage } from '@/lib/screen/report/lifecycle'
import { isAdmin } from '@/lib/adminAuth'
import type { NextRequest } from 'next/server'
import { sanitizeFacts } from '@/lib/screen/session/facts'

export const dynamic = 'force-dynamic'

// This route is shared by two audiences:
//   • the CANDIDATE (interview room + slot-booking page) — no session, holds
//     only the interview link. Gets a minimal projection and may only advance
//     the session lifecycle (start → complete).
//   • RECRUITERS (signed in) — full record, but only for their own agency.

// What the candidate-facing pages read. No resume, transcript, scores,
// rubric, question bank, or approver emails.
const PUBLIC_SELECT = {
  id: true, candidateId: true, positionId: true, status: true, isDemo: true,
  scheduledAt: true, startedAt: true, completedAt: true, duration: true,
  agentOnline: true, candidateJoined: true, consentGiven: true, mediaConsentGiven: true, createdAt: true,
  // Recovery (resend / retake / reschedule) + sandbox. inviteKey and
  // sandboxConfig are read server-side and never echoed raw.
  terminationReason: true, attempt: true, isSandbox: true, sandboxConfig: true, inviteKey: true,
  liveState: { select: { lastBeatAt: true } },
  candidate: { select: { id: true, name: true, email: true, status: true, topSkills: true, uploadedAt: true } },
  position: {
    select: {
      id: true, title: true, company: true, department: true, experienceLevel: true, techStack: true,
      status: true, createdAt: true, techLeadApproved: true, hrApproved: true, interviewDuration: true,
      voiceAccent: true,
      agency: { select: { id: true, name: true, logoUrl: true, voiceAccent: true } },
    },
  },
} satisfies Prisma.InterviewSelect

export async function GET(req: Request, { params }: { params: { id: string } }) {
  try {
    const session = getSessionFromRequest(req)
    if (session) {
      const interview = await prisma.interview.findFirst({
        where: { id: params.id, position: { agencyId: session.agencyId } },
        include: {
          candidate: {
            select: { id: true, name: true, email: true, status: true, topSkills: true, uploadedAt: true, resumeText: true, currentTitle: true, currentCompany: true },
          },
          position: {
            include: {
              questionSet: true,
              agency: { select: { id: true, name: true, logoUrl: true, voiceAccent: true } },
            },
          },
        },
      })
      // Captured data is stored encrypted — hand recruiters the decrypted arrays
      // (the Candidates "Generate report" action posts these straight back).
      if (interview) return NextResponse.json(withEffectiveDuration({
        ...interview,
        transcript: openArray(interview.transcript),
        questionResponses: openArray(interview.questionResponses),
      }))
      // Signed-in users can also be candidates opening their own link (or a
      // demo run) — fall through to the public projection.
    }
    const interview = await prisma.interview.findUnique({ where: { id: params.id }, select: PUBLIC_SELECT })
    if (!interview) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // A re-issued link supersedes older ones (legacy links without a key stay valid).
    const keyErr = linkKeyError(interview.inviteKey, req)
    if (keyErr) return NextResponse.json(keyErr, { status: 410 })
    const { inviteKey: _k, sandboxConfig, liveState, ...rest } = interview
    void _k
    const state = recoveryState({ status: interview.status, terminationReason: interview.terminationReason, lastBeatAt: liveState?.lastBeatAt, startedAt: interview.startedAt })
    const selfRetakesUsed = state === 'interrupted' || state === 'terminated'
      ? await prisma.interviewAttempt.count({ where: { interviewId: interview.id, retakeMode: 'self' } }) : 0
    return NextResponse.json(withEffectiveDuration({
      ...rest,
      recovery: { state, selfRetake: retakePolicy() === 'self' && selfRetakesUsed < maxSelfRetakes() },
      // Sandbox only: the candidate context the admin seeded (same facts state the engine keeps).
      ...(interview.isSandbox ? { sandbox: {
        facts: sanitizeFacts((sandboxConfig as { facts?: unknown } | null)?.facts),
        label: (sandboxConfig as { label?: string } | null)?.label ?? null,
        // "demo" length: run the public demo's room flow (no logistics / culture-fit).
        demoFlow: (sandboxConfig as { length?: string } | null)?.length === 'demo',
      } } : {}),
      // Interviewer test harness: only for a sandbox run opened by a platform admin.
      ...(interview.isSandbox && (sandboxConfig as { harness?: unknown } | null)?.harness && isAdmin(req as NextRequest) ? { harness: (sandboxConfig as { harness: Record<string, unknown> }).harness } : {}),
    }))
  } catch (err) {
    console.error('GET /api/interviews/[id] error:', err)
    return NextResponse.json({ error: 'Failed to fetch interview' }, { status: 500 })
  }
}

// The interview room's timer + start screen read these — serve the length the
// session will actually run (production envelope; demos keep their own).
function withEffectiveDuration<T extends { isDemo: boolean; duration: number; position: { interviewDuration: number; voiceAccent: string | null; agency: { voiceAccent: string } | null } }>(iv: T): T & { interviewer: { name: string; voiceKey: string | null }; privacy: { mediaRetentionDays: number; transcriptRetentionDays: number } } {
  const minutes = effectiveInterviewMinutes({ isDemo: iv.isDemo, interviewDuration: iv.position.interviewDuration })
  // Voice + matching name the room should use (position override → account → env default).
  const v = resolveInterviewerVoice(iv.position.voiceAccent, iv.position.agency?.voiceAccent)
  // Captured-data notice: retention periods come from the same policy the purge enforces.
  const policy = readCapturePolicy()
  return { ...iv, duration: minutes, position: { ...iv.position, interviewDuration: minutes }, interviewer: { name: v.name, voiceKey: v.key },
    privacy: { mediaRetentionDays: policy.mediaRetentionDays, transcriptRetentionDays: policy.transcriptRetentionDays } }
}

const TERMINATIONS = new Set<string>(Object.values(TERMINATION_REASONS))
const RECRUITER_STATUSES = new Set(['scheduled', 'in_progress', 'completed', 'cancelled', 'expired', 'no_show'])

const isoDate = (v: unknown) => (typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v) : undefined)

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const session = getSessionFromRequest(req)

    const current = await prisma.interview.findUnique({
      where: { id: params.id },
      select: { status: true, isDemo: true, isSandbox: true, startedAt: true, terminationReason: true, consentGiven: true, mediaConsentGiven: true, consentWithdrawnAt: true, position: { select: { agencyId: true } } },
    })
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const isRecruiter = !!session && current.position.agencyId === session.agencyId

    // Lifecycle fields the candidate's interview room writes.
    const data: Prisma.InterviewUpdateInput = {}
    if (typeof body.status === 'string') {
      // Captured-data privacy: a session can't START (and so can't capture
      // audio / camera signals) without BOTH consents. Demo runs carry their
      // own consent from the demo gate.
      if (!isRecruiter && body.status === 'in_progress' && current.status !== 'in_progress'
        && !current.isDemo && !(current.consentGiven && current.mediaConsentGiven)) {
        return NextResponse.json({ error: 'consent_required' }, { status: 403 })
      }
      if (isRecruiter ? RECRUITER_STATUSES.has(body.status) : candidateTransitionOk(current.status, body.status)) {
        data.status = body.status
      } else {
        return NextResponse.json({ error: 'Invalid status transition' }, { status: 400 })
      }
    }
    // A (re)start begins a NEW attempt (retakes reuse the same Interview row):
    // clear the previous attempt's outcome + report pipeline state, so the new
    // report is generated, tracked and retried from scratch — not hidden behind
    // the old one.
    if (data.status === 'in_progress' && current.status !== 'in_progress') {
      // Attempt history: a session that already ran (e.g. reset by a recruiter
      // and started again) is ARCHIVED first — never silently overwritten.
      if (current.startedAt && !current.isDemo) {
        await archiveAttempt(params.id, { actor: isRecruiter ? session!.email : 'candidate', mode: 'recruiter', reason: 'Interview was reset and started again', keepVerification: true })
      }
      Object.assign(data, { completedAt: null, terminationReason: null, reportStatus: null, reportError: null, reportAttempts: 0, reportUpdatedAt: null })
    }
    if (body.startedAt !== undefined) data.startedAt = isoDate(body.startedAt)
    // Completion is written ONCE: the room now persists it the moment wrap-up
    // begins and again at the very end — the first time + reason stand.
    const alreadyDone = current.status === 'completed' && !isRecruiter
    if (alreadyDone) { delete body.completedAt; if (current.terminationReason) delete body.terminationReason }
    if (body.completedAt !== undefined) data.completedAt = isoDate(body.completedAt)
    if (body.consentWithdrawnAt !== undefined) data.consentWithdrawnAt = isoDate(body.consentWithdrawnAt)
    if (typeof body.terminationReason === 'string' && TERMINATIONS.has(body.terminationReason)) data.terminationReason = body.terminationReason
    if (typeof body.candidateJoined === 'boolean') data.candidateJoined = body.candidateJoined
    // Fixpack 6 #3: the room persists per-question responses at the end so the
    // report can be (re)generated server-side without the candidate's tab.
    // Encrypted at rest (candidate answers are transcript-class data).
    if (Array.isArray(body.questionResponses)) data.questionResponses = sealJson(body.questionResponses.slice(0, 200))

    // Recruiter-only fields.
    if (isRecruiter) {
      if (body.scheduledAt !== undefined) data.scheduledAt = body.scheduledAt === null ? null : isoDate(body.scheduledAt)
      if (typeof body.duration === 'number' && body.duration > 0) data.duration = Math.round(body.duration)
      if (typeof body.agentOnline === 'boolean') data.agentOnline = body.agentOnline
    }

    const interview = await prisma.interview.update({
      where: { id: params.id },
      data,
      select: { id: true, status: true, startedAt: true, completedAt: true, terminationReason: true },
    })
    // Interview state → candidate pipeline stage + report (server-side, never
    // dependent on the candidate's tab). Report generation itself is started by
    // the room and guaranteed by the in-process safety net (lifecycle.ts).
    if (data.status && data.status !== current.status && (!current.isDemo || current.isSandbox)) {
      await syncCandidateStage(params.id, data.status as string, (data.completedAt as Date | undefined) ?? new Date())
    }
    ensureReportAutomation()
    // Consent withdrawn → captured media is deleted now, not at the next purge.
    if (data.consentWithdrawnAt && !current.consentWithdrawnAt) {
      await purgeMediaFor(params.id).catch((e) => console.error('[interviews/patch] media purge on withdrawal failed:', e instanceof Error ? e.message : e))
      await logWithdrawal(params.id, req.headers.get('user-agent'))
    }
    return NextResponse.json(interview)
  } catch (err) {
    console.error('PATCH /api/interviews/[id] error:', err)
    return NextResponse.json({ error: 'Failed to update interview' }, { status: 500 })
  }
}

// A candidate can only move their session forward: start it, then finish it.
// A completed session can't be reopened from the candidate side.
function candidateTransitionOk(from: string, to: string): boolean {
  if (to === from) return true
  if (to === 'in_progress') return from === 'scheduled' || from === 'pending' || from === 'invited'
  if (to === 'completed') return from !== 'completed'
  return false
}
