import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { readCapturePolicy } from '@/lib/screen/privacy/policy'
import { recordStageUsage } from '@/lib/screen/solve/usage'
import { runDraft } from './scorecard'

// ── Interview end, safety net and retention (server-only) ──────────────────
// A dropped connection never ends an interview: only a person pressing End, the
// candidate withdrawing consent, or the safety net long after everyone left.

const DAY = 86_400_000
export type EndReason = 'ended' | 'abandoned' | 'consent_withdrawn'

export async function endLive(id: string, reason: EndReason): Promise<boolean> {
  const now = new Date()
  const flipped = await prisma.liveInterview.updateMany({ where: { id, status: { in: ['live', ...(reason === 'consent_withdrawn' ? ['scheduled'] : [])] } }, data: { status: 'completed', endedAt: now, endReason: reason, panelRev: { increment: 1 }, ...(reason === 'consent_withdrawn' ? { consentWithdrawnAt: now } : {}) } })
  if (!flipped.count) return false
  await prisma.liveInterviewSignal.deleteMany({ where: { liveInterviewId: id } }).catch(() => null)
  if (reason === 'consent_withdrawn') await purgeLiveMedia(id)
  const l = await prisma.liveInterview.findUnique({ where: { id }, select: { agencyId: true, isDemo: true, startedAt: true, candidate: { select: { name: true } }, position: { select: { title: true } } } })
  if (!l) return true
  console.info(JSON.stringify({ evt: 'live_ended', id, reason, minutes: l.startedAt ? Math.round((+now - +l.startedAt) / 60_000) : 0 }))
  if (l.startedAt) await recordStageUsage({ agencyId: l.agencyId, stage: 'interview', kind: 'interview_completed', refId: id, isDemo: l.isDemo })
  await prisma.notification.create({
    data: {
      agencyId: l.agencyId, type: 'live_interview_ended', title: reason === 'consent_withdrawn' ? 'Candidate withdrew consent' : 'Interview finished',
      body: reason === 'consent_withdrawn' ? `${l.candidate.name} withdrew consent during the interview for ${l.position.title}. The recording and photo were deleted.` : `${l.candidate.name}'s interview for ${l.position.title} has finished. Waiting for scorecards.`,
      link: `/live/review/${id}`,
    },
  }).catch(() => {})
  // Give everyone's last words a moment to arrive. If this process stops first, the sweep does it.
  if (reason !== 'consent_withdrawn') setTimeout(() => void runDraft(id), 12_000)
  return true
}

export async function purgeLiveMedia(id: string) {
  await prisma.$transaction([
    prisma.liveInterviewRecording.deleteMany({ where: { liveInterviewId: id } }),
    prisma.liveInterview.update({ where: { id }, data: { checkinPhoto: null, mediaPurgedAt: new Date() } }),
  ])
}

let running = false
/**
 * Safety net (runs with the Screen report automation + cron, and when the
 * Interviews page opens):
 *   • live but empty for 30 min after the planned end → ended as abandoned
 *   • writeup drafts that never ran / failed
 *   • stale signalling rows, retention (same windows as Screen)
 */
export async function runLiveSweep(opts: { agencyId?: string } = {}) {
  if (running) return { skipped: true }
  running = true
  try {
    const now = Date.now()
    const live = await prisma.liveInterview.findMany({ where: { ...(opts.agencyId ? { agencyId: opts.agencyId } : {}), status: 'live' }, select: { id: true, startedAt: true, durationMinutes: true, participants: { select: { lastSeenAt: true } } }, take: 50 })
    let ended = 0
    for (const l of live) {
      const seen = Math.max(0, ...l.participants.map((p) => (p.lastSeenAt ? +p.lastSeenAt : 0)))
      const plannedEnd = l.startedAt ? +l.startedAt + l.durationMinutes * 60_000 : 0
      if (now - seen > 30 * 60_000 && now > plannedEnd && await endLive(l.id, 'abandoned')) ended++
    }
    const drafts = await prisma.liveInterview.findMany({
      where: { ...(opts.agencyId ? { agencyId: opts.agencyId } : {}), status: 'completed', endReason: { not: 'consent_withdrawn' }, transcriptPurgedAt: null, draftAttempts: { lt: 3 }, endedAt: { gt: new Date(now - 7 * DAY) }, OR: [{ draftStatus: null }, { draftStatus: 'failed', draftUpdatedAt: { lt: new Date(now - 3 * 60_000) } }, { draftStatus: 'generating', draftUpdatedAt: { lt: new Date(now - 5 * 60_000) } }] },
      select: { id: true }, take: 3,
    })
    for (const d of drafts) await runDraft(d.id)
    await prisma.liveInterviewSignal.deleteMany({ where: { createdAt: { lt: new Date(now - 10 * 60_000) } } })
    const purged = await runLiveRetention(now)
    return { skipped: false, ended, drafts: drafts.length, purged }
  } finally { running = false }
}

/** Media and transcript-class data deleted on the same schedule as Screen. Scores and verdicts stay. */
export async function runLiveRetention(now = Date.now()) {
  const p = readCapturePolicy()
  const before = (days: number): Prisma.LiveInterviewWhereInput => { const c = new Date(now - days * DAY); return { OR: [{ endedAt: { lt: c } }, { endedAt: null, scheduledAt: { lt: c } }] } }
  await prisma.liveInterviewRecording.deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
  const media = await prisma.liveInterview.findMany({ where: { mediaPurgedAt: null, ...before(p.mediaRetentionDays) }, select: { id: true }, take: 50 })
  for (const m of media) await purgeLiveMedia(m.id)
  const text = await prisma.liveInterview.findMany({ where: { transcriptPurgedAt: null, ...before(p.transcriptRetentionDays) }, select: { id: true }, take: 50 })
  for (const { id } of text) {
    const said = await prisma.liveInterviewIntegrityEvent.findMany({ where: { liveInterviewId: id, type: { in: ['second_voice', 'ai_assisted_answer'] } }, select: { id: true, meta: true } })
    await prisma.$transaction([
      prisma.liveInterviewUtterance.deleteMany({ where: { liveInterviewId: id } }),
      prisma.liveInterviewSuggestion.deleteMany({ where: { liveInterviewId: id } }),
      prisma.liveInterviewNote.deleteMany({ where: { liveInterviewId: id } }),
      ...said.map((e) => { const meta = { ...((e.meta && typeof e.meta === 'object' ? e.meta : {}) as Record<string, unknown>) }; delete meta.transcriptEnc; return prisma.liveInterviewIntegrityEvent.update({ where: { id: e.id }, data: { detail: 'Words removed under the retention policy', meta: meta as Prisma.InputJsonValue } }) }),
      prisma.liveInterview.update({ where: { id }, data: { code: null, board: null, lastRun: Prisma.DbNull, brief: Prisma.DbNull, draft: Prisma.DbNull, transcriptPurgedAt: new Date(now) } }),
    ])
  }
  return { media: media.length, transcripts: text.length }
}
