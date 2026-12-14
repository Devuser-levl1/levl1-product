import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { checkInterviewAllowance } from '@/lib/checkUsage'
import { mergeFacts, sanitizeFacts, type CandidateFacts } from '@/lib/screen/session/facts'
import { competenciesFor } from './competencies'
import { sendLiveEmail, type LiveMailKind } from './emails'
import { LOAD_INCLUDE, auditLive, orgName, participantUrl, tokenFields, type LoadedLive } from './session'
import { DURATIONS, MAX_INTERVIEWERS } from './types'

// ── Scheduling an Interview (server-only) ──────────────────────────────────
// Callers have already checked the session + agency. Recovery rules match
// Screen: resend rotates a link (older ones stop working), a reschedule keeps
// links and updates everyone's calendar, and every change is in the audit trail.

export type ManageError = { ok: false; status: 400 | 402 | 404 | 409; error: string }
const err = (status: ManageError['status'], error: string): ManageError => ({ ok: false, status, error })

export const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
export interface Person { name: string; email: string }
export function sanitizeInterviewers(raw: unknown): Person[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : []).flatMap((r) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    if (!isEmail(o.email)) return []
    const email = o.email.trim().toLowerCase()
    if (seen.has(email)) return []
    seen.add(email)
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : email.split('@')[0]
    return [{ name, email }]
  }).slice(0, MAX_INTERVIEWERS)
}
export const sanitizeMinutes = (v: unknown) => ((DURATIONS as readonly number[]).includes(Number(v)) ? Number(v) : 45)
export function parseStart(v: unknown): Date | null {
  const d = typeof v === 'string' ? new Date(v) : null
  if (!d || isNaN(+d)) return null
  const t = +d - Date.now()
  return t > -10 * 60_000 && t < 180 * 86_400_000 ? d : null   // "now" is fine; not the past, not next year
}

/** Interviewers already booked in an overlapping slot (any position in this agency). */
export async function conflicts(agencyId: string, emails: string[], start: Date, minutes: number, exceptId?: string) {
  if (!emails.length) return []
  const rows = await prisma.liveInterview.findMany({
    where: {
      agencyId, status: { in: ['scheduled', 'live'] }, ...(exceptId ? { id: { not: exceptId } } : {}),
      scheduledAt: { gt: new Date(+start - 3 * 3600_000), lt: new Date(+start + minutes * 60_000) },
      participants: { some: { role: 'interviewer', email: { in: emails } } },
    },
    select: { scheduledAt: true, durationMinutes: true, candidate: { select: { name: true } }, participants: { where: { role: 'interviewer' }, select: { email: true, name: true } } },
  })
  return rows.filter((r) => +r.scheduledAt + r.durationMinutes * 60_000 > +start)
    .flatMap((r) => r.participants.filter((p) => emails.includes(p.email)).map((p) => ({ email: p.email, name: p.name, with: r.candidate.name, at: r.scheduledAt.toISOString() })))
}

/** What the candidate already told us in Screen — the interview's memory starts there. */
async function carriedFacts(candidateId: string): Promise<CandidateFacts> {
  const c = await prisma.candidate.findUnique({
    where: { id: candidateId },
    select: { totalYears: true, currentTitle: true, currentCompany: true, interview: { select: { logistics: { select: { result: true } } } } },
  })
  const r = (c?.interview?.logistics?.result && typeof c.interview.logistics.result === 'object' ? c.interview.logistics.result : {}) as Record<string, unknown>
  const g = (k: string, f: string) => { const o = r[k]; return o && typeof o === 'object' ? (o as Record<string, unknown>)[f] : undefined }
  const auth = g('workAuth', 'status'), days = g('notice', 'noticeDays')
  return mergeFacts(
    sanitizeFacts({ yearsExperience: c?.totalYears, currentRole: c?.currentTitle, currentCompany: c?.currentCompany }),
    sanitizeFacts({
      location: g('location', 'candidateLocation'), workMode: g('location', 'preferredMode'), earliestStart: g('notice', 'earliestStart'),
      noticePeriod: typeof days === 'number' ? `${days} days` : undefined, workAuth: auth === 'unclear' ? undefined : auth,
    }),
  )
}

async function mailAll(live: LoadedLive, kind: LiveMailKind, only?: (p: LoadedLive['participants'][number]) => boolean) {
  const out: { id: string; role: string; name: string; emailed: boolean; url: string | null }[] = []
  for (const p of live.participants.filter(only ?? (() => true))) {
    const url = participantUrl(p)
    const emailed = url ? await sendLiveEmail({
      kind, to: { name: p.name, email: p.email, role: p.role as 'candidate' | 'interviewer' }, liveId: live.id, sequence: live.rescheduleCount + (kind === 'cancel' ? 1 : 0),
      candidateName: live.candidate.name, positionTitle: live.position.title, company: live.position.company, orgName: orgName(live), agency: live.position.agency,
      interviewers: live.participants.filter((x) => x.role === 'interviewer').map((x) => x.name), start: live.scheduledAt, minutes: live.durationMinutes, url,
    }).catch((e) => { console.error(JSON.stringify({ evt: 'live_email_failed', kind, id: live.id, detail: (e instanceof Error ? e.message : String(e)).slice(0, 160) })); return false }) : false
    out.push({ id: p.id, role: p.role, name: p.name, emailed, url })
  }
  return out
}

const REMINDERS = [{ type: 'live_24h', ms: 24 * 3600_000 }, { type: 'live_15m', ms: 15 * 60_000 }]
/** Reminders carry only the participant id: link and time are read when they are sent. */
async function setReminders(live: LoadedLive) {
  await clearReminders(live)
  const rows = live.participants.flatMap((p) => REMINDERS.map((r) => ({ p, type: r.type, at: new Date(+live.scheduledAt - r.ms) })))
    .filter((r) => +r.at > Date.now())
    .map((r) => ({ to: r.p.email, subject: `Reminder: interview for ${live.position.title}`, type: r.type, scheduledAt: r.at, agencyId: live.agencyId, metadata: { liveParticipantId: r.p.id, liveInterviewId: live.id, startsAt: live.scheduledAt.toISOString() } }))
  if (rows.length) await prisma.scheduledEmail.createMany({ data: rows }).catch((e) => console.error('[live] reminders not set', e instanceof Error ? e.message : e))
}
const clearReminders = (live: { id: string; agencyId: string }) =>
  prisma.scheduledEmail.deleteMany({ where: { agencyId: live.agencyId, status: 'pending', type: { startsWith: 'live_' }, metadata: { path: ['liveInterviewId'], equals: live.id } } }).catch(() => null)

/** Send one due reminder (called by the reminders cron). Skips moved / cancelled interviews. */
export async function sendLiveReminder(email: { type: string; metadata: Prisma.JsonValue }): Promise<void> {
  const m = (email.metadata && typeof email.metadata === 'object' ? email.metadata : {}) as { liveParticipantId?: string; startsAt?: string }
  const p = m.liveParticipantId ? await prisma.liveInterviewParticipant.findUnique({ where: { id: m.liveParticipantId }, select: { id: true, liveInterviewId: true } }) : null
  const live = p ? await prisma.liveInterview.findUnique({ where: { id: p.liveInterviewId }, include: LOAD_INCLUDE }) : null
  if (!live || live.status !== 'scheduled' || live.scheduledAt.toISOString() !== m.startsAt) return
  const who = live.participants.find((x) => x.id === p!.id)
  const url = who && participantUrl(who)
  if (!who || !url) return
  await sendLiveEmail({
    kind: 'reminder', lead: email.type === 'live_15m' ? 'in 15 minutes' : 'tomorrow', to: { name: who.name, email: who.email, role: who.role as 'candidate' | 'interviewer' }, liveId: live.id, sequence: live.rescheduleCount,
    candidateName: live.candidate.name, positionTitle: live.position.title, company: live.position.company, orgName: orgName(live), agency: live.position.agency,
    interviewers: live.participants.filter((x) => x.role === 'interviewer').map((x) => x.name), start: live.scheduledAt, minutes: live.durationMinutes, url,
  })
}

export async function scheduleLive(o: { agencyId: string; actor: string; candidateId: string; start: Date; minutes: number; interviewers: Person[]; sendEmail: boolean; isDemo?: boolean }) {
  if (!o.interviewers.length) return err(400, 'Add at least one interviewer.')
  const c = await prisma.candidate.findFirst({
    where: { id: o.candidateId, position: { agencyId: o.agencyId } },
    select: { id: true, name: true, email: true, isDemo: true, position: { select: { id: true, isDemo: true, rubricSelection: true, mustHaves: true, techStack: true } }, liveInterviews: { select: { round: true, status: true } } },
  })
  if (!c) return err(404, 'Candidate not found.')
  if (!isEmail(c.email)) return err(400, 'This candidate has no valid email address.')
  if (o.interviewers.some((i) => i.email === c.email.toLowerCase())) return err(400, 'An interviewer has the same email address as the candidate.')
  if (c.liveInterviews.some((l) => l.status === 'scheduled' || l.status === 'live')) return err(409, `${c.name} already has an interview scheduled. Reschedule or cancel that one first.`)
  // Same rule as Solve: the interview allowance is for AI-led sessions; only an ended trial blocks this.
  const allowance = await checkInterviewAllowance(o.agencyId)
  if (allowance.reason === 'trial_expired' || allowance.reason === 'agency_not_found') return err(402, allowance.message ?? 'Your plan does not allow this.')

  const people = [
    { role: 'candidate', isLead: false, name: c.name, email: c.email },
    ...o.interviewers.map((i, n) => ({ role: 'interviewer', isLead: n === 0, name: i.name, email: i.email })),
  ]
  const live = await prisma.liveInterview.create({
    data: {
      agencyId: o.agencyId, positionId: c.position.id, candidateId: c.id, isDemo: !!o.isDemo || c.isDemo || c.position.isDemo,
      round: Math.max(0, ...c.liveInterviews.filter((l) => l.status !== 'cancelled').map((l) => l.round)) + 1,
      scheduledAt: o.start, durationMinutes: o.minutes, createdBy: o.actor,
      rubric: competenciesFor(c.position) as unknown as Prisma.InputJsonValue,
      facts: await carriedFacts(c.id) as Prisma.InputJsonValue,
      participants: { create: people.map((p) => ({ ...p, ...tokenFields().data })) },
    },
    include: LOAD_INCLUDE,
  })
  await auditLive(live.id, 'scheduled', o.actor, { at: o.start.toISOString(), interviewers: o.interviewers.map((i) => i.email) })
  await setReminders(live)
  const sent = o.sendEmail ? await mailAll(live, 'invite') : live.participants.map((p) => ({ id: p.id, role: p.role, name: p.name, emailed: false, url: participantUrl(p) }))
  console.info(JSON.stringify({ evt: 'live_scheduled', id: live.id, interviewers: o.interviewers.length, emailed: sent.filter((s) => s.emailed).length }))
  return { ok: true as const, id: live.id, links: sent }
}

const own = (id: string, agencyId: string) => prisma.liveInterview.findFirst({ where: { id, agencyId }, include: LOAD_INCLUDE })

export async function rescheduleLive(id: string, agencyId: string, actor: string, o: { start: Date; minutes?: number; interviewers?: Person[] }) {
  const live = await own(id, agencyId)
  if (!live) return err(404, 'Interview not found.')
  // A cancelled or missed interview can be given a new time; a finished one can't.
  if (!['scheduled', 'cancelled', 'no_show'].includes(live.status)) return err(409, live.status === 'live' ? 'This interview is happening now.' : 'This interview has already taken place.')
  if (live.consentWithdrawnAt) return err(409, 'The candidate withdrew their consent for this interview. Schedule a new one if they agree.')
  const people = o.interviewers
  if (people && !people.length) return err(400, 'Add at least one interviewer.')
  const old = live.participants.filter((p) => p.role === 'interviewer')
  const removed = people ? old.filter((p) => !people.some((x) => x.email === p.email)) : []
  const added = people ? people.filter((x) => !old.some((p) => p.email === x.email)) : []
  if (removed.length) await mailAll(live, 'cancel', (p) => removed.some((r) => r.id === p.id))
  const updated = await prisma.$transaction(async (tx) => {
    if (removed.length) await tx.liveInterviewParticipant.deleteMany({ where: { id: { in: removed.map((r) => r.id) } } })
    for (const a of added) await tx.liveInterviewParticipant.create({ data: { liveInterviewId: id, role: 'interviewer', name: a.name, email: a.email, ...tokenFields().data } })
    if (people) {
      await tx.liveInterviewParticipant.updateMany({ where: { liveInterviewId: id, role: 'interviewer' }, data: { isLead: false } })
      await tx.liveInterviewParticipant.updateMany({ where: { liveInterviewId: id, role: 'interviewer', email: people[0].email }, data: { isLead: true } })
    }
    return tx.liveInterview.update({
      where: { id }, data: { scheduledAt: o.start, ...(o.minutes ? { durationMinutes: o.minutes } : {}), status: 'scheduled', endReason: null, changeRequest: Prisma.DbNull, rescheduleCount: { increment: 1 } }, include: LOAD_INCLUDE,
    })
  })
  await auditLive(id, 'rescheduled', actor, { from: live.scheduledAt.toISOString(), to: o.start.toISOString(), ...(added.length || removed.length ? { added: added.map((a) => a.email), removed: removed.map((r) => r.email) } : {}) })
  await setReminders(updated)
  return { ok: true as const, id, links: await mailAll(updated, 'reschedule') }
}

export async function cancelLive(id: string, agencyId: string, actor: string, as: 'cancelled' | 'no_show') {
  const live = await own(id, agencyId)
  if (!live) return err(404, 'Interview not found.')
  if (live.status !== 'scheduled') return err(409, 'Only a scheduled interview can be changed this way.')
  if (as === 'no_show' && +live.scheduledAt > Date.now()) return err(409, 'The interview time hasn\'t come yet.')
  await prisma.liveInterview.update({ where: { id }, data: { status: as } })
  await clearReminders(live)
  await auditLive(id, as, actor)
  return { ok: true as const, id, links: as === 'cancelled' ? await mailAll(live, 'cancel') : [] }
}

/** Re-issue one person's link: the old one stops working immediately. */
export async function resendLive(id: string, agencyId: string, actor: string, participantId: string) {
  const live = await own(id, agencyId)
  const p = live?.participants.find((x) => x.id === participantId)
  if (!live || !p) return err(404, 'Interview not found.')
  if (live.status !== 'scheduled' && live.status !== 'live' && !(live.status === 'completed' && p.role === 'interviewer')) return err(409, 'This interview is over, so there is no link to send.')
  await prisma.liveInterviewParticipant.update({ where: { id: p.id }, data: { ...tokenFields().data, sessionId: null } })
  await auditLive(id, 'link_resent', actor, { to: p.email })
  const fresh = await own(id, agencyId)
  return { ok: true as const, id, links: await mailAll(fresh!, 'resend', (x) => x.id === p.id) }
}

/** The interviewer-side view of earlier stages: what was found, never the numbers
 *  (seeing another score first pulls an interviewer's own judgment towards it). */
export async function earlierEvidence(candidateId: string) {
  const c = await prisma.candidate.findUnique({
    where: { id: candidateId },
    select: {
      report: { select: { insufficientEvidence: true, strengthAreas: true, concernAreas: true, rubricAssessment: true, l2Recommendation: true } },
      interview: { select: { status: true, completedAt: true, workSample: { select: { language: true, code: true } } } },
      solveSubmission: { select: { status: true, submittedAt: true, language: true, code: true, purgedAt: true, report: true } },
    },
  })
  const strs = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? String((x as Record<string, unknown>).area ?? (x as Record<string, unknown>).title ?? (x as Record<string, unknown>).text ?? (x as Record<string, unknown>).detail ?? '') : '')).filter(Boolean).slice(0, 6).map((s) => s.slice(0, 240))
  const open = (r: unknown) => {
    const items = r && typeof r === 'object' ? (r as { items?: unknown }).items : null
    return (Array.isArray(items) ? items : []).flatMap((i) => (i && typeof i === 'object' && ['not_met', 'partial', 'not_assessed'].includes(String((i as { rating?: string }).rating)) ? [`${(i as { subSkill?: string }).subSkill}: ${String((i as { rating?: string }).rating).replace(/_/g, ' ')}${(i as { evidence?: string }).evidence ? ` (${String((i as { evidence?: string }).evidence).slice(0, 160)})` : ''}`] : [])).slice(0, 8)
  }
  const rep = c?.report, sv = c?.solveSubmission
  const srep = (sv?.report && typeof sv.report === 'object' ? sv.report : null) as { strengths?: unknown; concerns?: unknown; rubric?: unknown } | null
  return {
    screen: c?.interview?.status === 'completed' && rep && !rep.insufficientEvidence ? { at: c.interview.completedAt?.toISOString() ?? null, strengths: strs(rep.strengthAreas), concerns: strs(rep.concernAreas), open: open(rep.rubricAssessment) } : null,
    solve: sv?.status === 'completed' && srep ? { at: sv.submittedAt?.toISOString() ?? null, strengths: strs(srep.strengths), concerns: strs(srep.concerns), open: open(srep.rubric) } : null,
    code: [
      ...(sv?.code && !sv.purgedAt ? [{ key: 'solve' as const, language: sv.language, code: sv.code }] : []),
      ...(c?.interview?.workSample?.code ? [{ key: 'screen' as const, language: c.interview.workSample.language, code: c.interview.workSample.code }] : []),
    ],
  }
}
export type EarlierEvidence = Awaited<ReturnType<typeof earlierEvidence>>

