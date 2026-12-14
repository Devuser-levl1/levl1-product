import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { withCost, recordCost } from '@/lib/costs/meter'
import { sttLiveModel } from '@/lib/screen/interview/voice-config'
import { normalizeSpokenTech } from '@/lib/screen/tech-terms'
import { encryptJson, encryptString } from '@/lib/screen/privacy/crypto'
import { openText, sealText } from '@/lib/screen/privacy/fields'
import { analyzePaste } from '@/lib/screen/integrity/paste'
import { readSelection } from '@/lib/screen/rubrics/types'
import { execute, judge0Configured } from '@/lib/screen/workspace/judge0'
import { executionPlan, isWorkspaceLanguage } from '@/lib/screen/workspace/task'
import { ensureReportAutomation } from '@/lib/screen/report/lifecycle'
import { maxReschedules } from '@/lib/screen/recovery/state'
import { iceConfig } from '@/lib/screen/live/ice'
import { earlierEvidence } from '@/lib/screen/live/manage'
import { assist, prepareBrief, readBrief, readCoverage, suggestFor } from '@/lib/screen/live/copilot'
import { analyzeLastAnswer, storeEvents } from '@/lib/screen/live/integrity'
import { endLive } from '@/lib/screen/live/lifecycle'
import { overallOf, runDraft, sanitizeRatings, sealRatings } from '@/lib/screen/live/scorecard'
import { LIVE_NOTICE_VERSION } from '@/lib/screen/live/notice'
import { candidateView, interviewerView, isHere, panelView, surfaceView, utterancesAfter } from '@/lib/screen/live/view'
import { auditLive, bumpPanel, INTERVIEWER_LINK_DAYS, loadLive, REOPEN_MS, type LiveParticipant, type LoadedLive } from '@/lib/screen/live/session'
import { isIdentityVerdict, isRec, isSurface } from '@/lib/screen/live/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// ── Interview room API (Stage 3) ───────────────────────────────────────────
// One personal link per person. The role comes from the link, so a candidate
// can't reach an interviewer action by naming it. `sync` is the heartbeat:
// presence, WebRTC signalling and whatever changed since the last one. Media
// flows browser to browser; if it drops, the interview and its data stay here.

type Body = Record<string, unknown>
type Ctx = { live: LoadedLive; me: LiveParticipant; body: Body; req: NextRequest }
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const ok = (d: Record<string, unknown> = {}) => NextResponse.json({ ok: true, ...d })
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const SID = /^[a-z0-9]{12,40}$/
const MAX_CODE = 64_000, MAX_BOARD = 700_000, MAX_PHOTO = 400_000, MAX_EXEC = 60

const GONE = 'This link is not valid. It may have been replaced by a newer one; please use the most recent email.'
function closed(live: LoadedLive, me: LiveParticipant): string | null {
  if (me.role === 'interviewer' && live.status === 'completed' && live.endedAt && Date.now() - +live.endedAt > INTERVIEWER_LINK_DAYS * 86_400_000) return 'This interview link has expired. The hiring team can still open the interview in Levl1.'
  return null
}

export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  const x = await loadLive(params.token)
  if (!x) return bad(GONE, 404)
  const c = closed(x.live, x.me)
  if (c) return bad(c, 410)
  if (x.me.role === 'candidate') return NextResponse.json(candidateView(x.live, x.me))
  if (x.live.briefStatus === null && ['scheduled', 'live'].includes(x.live.status)) void prepareBrief(x.live)
  return NextResponse.json({ ...(await interviewerView(x.live, x.me)), utterances: await utterancesAfter(x.live.id, 0) })
}

const ANYONE: Record<string, (c: Ctx) => Promise<NextResponse>> = { join, sync, say, usage, leave }
const CANDIDATE: Record<string, (c: Ctx) => Promise<NextResponse>> = { consent, checkin, work, run, request_change: requestChange, withdraw }
const INTERVIEWER: Record<string, (c: Ctx) => Promise<NextResponse>> = {
  admit, identity, security_code: securityCode, surface: setSurface, run, assist: doAssist, suggest, brief, brief_used: briefUsed, suggestion, note, coverage, integrity_seen: integritySeen, end, reopen, scorecard, draft,
}

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const x = await loadLive(params.token)
    if (!x) return bad(GONE, 404)
    const c = closed(x.live, x.me)
    if (c) return bad(c, 410)
    const body = (await req.json().catch(() => ({}))) as Body
    const action = typeof body.action === 'string' ? body.action : ''
    const own = x.me.role === 'candidate' ? CANDIDATE : INTERVIEWER
    const fn = Object.prototype.hasOwnProperty.call(own, action) ? own[action] : Object.prototype.hasOwnProperty.call(ANYONE, action) ? ANYONE[action] : null
    if (!fn) return bad('Unknown action', 400)
    return await withCost({ subjectId: x.live.id }, () => fn({ ...x, body, req }))
  } catch (e) {
    console.error('[live/t]', e instanceof Error ? e.message : e)
    return bad('Something went wrong. Please try again.', 500)
  }
}

/* ── presence + signalling ───────────────────────────────────────────────── */

async function join({ live, me, body }: Ctx) {
  const sessionId = typeof body.sessionId === 'string' && SID.test(body.sessionId) ? body.sessionId : null
  if (!sessionId) return bad('Invalid session')
  if (!['scheduled', 'live'].includes(live.status)) return bad('This interview is not open.', 409)
  if (me.role === 'candidate' && (!live.consentGiven || live.consentWithdrawnAt || !live.checkinAt)) return bad('Please finish the check-in first.', 409)
  await prisma.liveInterviewParticipant.update({ where: { id: me.id }, data: { sessionId, lastSeenAt: new Date(), joinedAt: me.joinedAt ?? new Date(), connection: { state: 'joining', at: new Date().toISOString() } } })
  if (me.role === 'candidate') await bumpPanel(live.id)
  ensureReportAutomation()   // the in-process safety net runs whenever interviews do
  const ice = await iceConfig()
  console.info(JSON.stringify({ evt: 'live_joined', id: live.id, role: me.role, rejoin: !!me.joinedAt, relay: ice.relay }))
  return ok({ ice: { iceServers: ice.iceServers }, ...(me.role === 'interviewer' ? { relay: ice.relay, relayProblem: ice.relayProblem } : {}) })
}

async function sync({ live, me, body }: Ctx) {
  // A newer tab / device took over this link: the old one stops, no tug of war.
  if (!me.sessionId || body.sessionId !== me.sessionId) return NextResponse.json({ replaced: true }, { status: 409 })
  const conn = (body.connection && typeof body.connection === 'object' ? body.connection : {}) as Body
  await prisma.liveInterviewParticipant.update({ where: { id: me.id }, data: { lastSeenAt: new Date(), connection: { state: text(conn.state, 20) || 'new', relay: conn.relay === true, at: new Date().toISOString() } } })

  const inRoom = (p: LiveParticipant) => p.role === 'interviewer' || !!p.admittedAt
  const meIn = inRoom(me)
  const open = live.status === 'scheduled' || live.status === 'live'
  const peers = open && meIn ? live.participants.filter((p) => p.id !== me.id && inRoom(p) && isHere(p)) : []

  const out = Array.isArray(body.signals) ? body.signals.slice(0, 60) : []
  if (out.length && peers.length) {
    const to = new Set(peers.map((p) => p.sessionId))
    const rows = out.flatMap((s) => {
      const o = (s && typeof s === 'object' ? s : {}) as Body
      return typeof o.to === 'string' && to.has(o.to) && o.payload && typeof o.payload === 'object' && JSON.stringify(o.payload).length < 60_000
        ? [{ liveInterviewId: live.id, toSession: o.to, fromSession: me.sessionId!, payload: o.payload as Prisma.InputJsonValue }] : []
    })
    if (rows.length) await prisma.liveInterviewSignal.createMany({ data: rows })
  }
  const afterSignal = Math.max(0, Number(body.afterSignal) || 0)
  const signals = meIn ? await prisma.liveInterviewSignal.findMany({ where: { toSession: me.sessionId, id: { gt: afterSignal } }, orderBy: { id: 'asc' }, take: 200, select: { id: true, fromSession: true, payload: true } }) : []
  // Delivered (the browser acknowledges by asking for what comes after).
  if (afterSignal) void prisma.liveInterviewSignal.deleteMany({ where: { toSession: me.sessionId, id: { lte: afterSignal } } }).catch(() => null)

  const base = {
    status: live.status, startedAt: live.startedAt?.toISOString() ?? null, now: new Date().toISOString(), admitted: meIn,
    peers: peers.map((p) => ({ sessionId: p.sessionId, id: p.id, name: p.name, role: p.role, isLead: p.isLead })),
    signals: signals.map((s) => ({ id: s.id, from: s.fromSession, payload: s.payload })),
  }
  if (me.role === 'candidate') {
    return NextResponse.json({ ...base, ...(meIn && Number(body.pushRev) !== live.pushRev ? { surface: surfaceView(live) } : {}) })
  }
  const cand = live.participants.find((p) => p.role === 'candidate')
  return NextResponse.json({
    ...base,
    candidate: { here: !!cand && isHere(cand), waiting: !!cand && isHere(cand) && !cand.admittedAt, admitted: !!cand?.admittedAt, checkedIn: !!live.checkinAt, connection: (cand?.connection as { state?: string } | null)?.state ?? null },
    utterances: await utterancesAfter(live.id, Math.max(0, Number(body.afterSeq) || 0)),
    ...(Number(body.surfaceRev) !== live.surfaceRev ? { surface: surfaceView(live) } : {}),
    ...(Number(body.panelRev) !== live.panelRev ? { panel: await panelView(live, me) } : {}),
  })
}

async function leave({ live, me, body }: Ctx) {
  if (body.sessionId === me.sessionId) await prisma.liveInterviewParticipant.update({ where: { id: me.id }, data: { sessionId: null } })
  if (me.role === 'candidate') await bumpPanel(live.id)
  return ok()
}

/* ── speech + metering ───────────────────────────────────────────────────── */

async function say({ live, me, body }: Ctx) {
  // The last words often arrive just after End is pressed.
  const open = live.status === 'live' || (live.status === 'completed' && !!live.endedAt && Date.now() - +live.endedAt < 60_000)
  if (!open || live.consentWithdrawnAt || (me.role === 'candidate' && !me.admittedAt)) return ok({ stored: 0 })
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 30).flatMap((i) => {
    const o = (i && typeof i === 'object' ? i : {}) as Body
    const t = normalizeSpokenTech(text(o.text, 6000)), s = Date.parse(String(o.startedAt)), e = Date.parse(String(o.endedAt))
    if (!t || typeof o.id !== 'string' || !/^[a-z0-9-]{6,60}$/i.test(o.id)) return []
    const now = Date.now(), end = Number.isFinite(e) && Math.abs(now - e) < 3600_000 ? e : now
    return [{ liveInterviewId: live.id, participantId: me.id, clientId: o.id, speaker: me.role, name: me.name, text: encryptString(t), words: t.split(/\s+/).filter(Boolean).length, startedAt: new Date(Number.isFinite(s) && s <= end && end - s < 1800_000 ? s : end), endedAt: new Date(end) }]
  })
  if (!items.length) return ok({ stored: 0 })
  const r = await prisma.liveInterviewUtterance.createMany({ data: items, skipDuplicates: true })   // retries are safe
  if (me.role === 'interviewer' && r.count) {
    const first = await prisma.liveInterviewUtterance.findFirst({ where: { liveInterviewId: live.id, clientId: items[0].clientId }, select: { seq: true } })
    if (first) void analyzeLastAnswer(live, first.seq)
  }
  return ok({ stored: r.count })
}

async function usage({ live, body }: Ctx) {
  // Transcription and relayed video run browser → provider, so only the browser
  // knows the amounts. Internal metering only; capped per report.
  const secs = Math.min(30 * 60, Math.max(0, Number(body.audioSecs) || 0))
  const gb = Math.min(5, Math.max(0, Number(body.relayBytes) || 0) / 1e9)
  const model = typeof body.model === 'string' && /^[a-z0-9_]{3,64}$/.test(body.model) ? body.model : sttLiveModel()
  if (secs) recordCost('live_transcription', [{ provider: 'elevenlabs', model, metric: 'stt_live_seconds', quantity: secs, quality: 'client_reported' }])
  if (gb) recordCost('video_relay', [{ provider: 'twilio', metric: 'relay_gb', quantity: gb, quality: 'client_reported' }])
  if (typeof body.problem === 'string') console.error(JSON.stringify({ evt: 'live_client_problem', id: live.id, detail: body.problem.slice(0, 200) }))
  return ok()
}

/* ── candidate ───────────────────────────────────────────────────────────── */

async function consent({ live, req }: Ctx) {
  if (live.status !== 'scheduled' && live.status !== 'live') return bad('This interview is no longer open.', 409)
  if (live.consentWithdrawnAt) return bad('You withdrew your consent for this interview. Contact the hiring team if you change your mind.', 409)
  const at = new Date(), log = Array.isArray(live.consentLog) ? live.consentLog as Prisma.JsonArray : []
  await prisma.liveInterview.update({
    where: { id: live.id },
    data: {
      ...(live.consentGiven ? {} : { consentGiven: true, consentAt: at, consentNoticeVersion: LIVE_NOTICE_VERSION }),
      consentLog: [...log, { kind: 'live_interview', at: at.toISOString(), noticeVersion: LIVE_NOTICE_VERSION, surface: 'lobby', userAgent: (req.headers.get('user-agent') ?? '').slice(0, 300) }].slice(-20) as Prisma.InputJsonValue,
    },
  })
  console.info('[consent] acknowledged', JSON.stringify({ liveInterviewId: live.id, kind: 'live_interview', noticeVersion: LIVE_NOTICE_VERSION }))
  return ok()
}

async function checkin({ live, body }: Ctx) {
  if (!live.consentGiven || live.consentWithdrawnAt) return bad('Please confirm the notice first.', 409)
  if (live.status !== 'scheduled' && live.status !== 'live') return bad('This interview is no longer open.', 409)
  const name = text(body.name, 120), photo = typeof body.photo === 'string' ? body.photo : null
  if (!name) return bad('Please type your full name.')
  if (photo && (!photo.startsWith('data:image/jpeg;base64,') || photo.length > MAX_PHOTO)) return bad('That photo could not be used. Please take it again.')
  // Rejoining after a drop keeps the first photo unless a new one is taken.
  await prisma.liveInterview.update({ where: { id: live.id }, data: { checkinName: name, checkinAt: live.checkinAt ?? new Date(), ...(photo ? { checkinPhoto: encryptString(photo) } : {}), panelRev: { increment: 1 } } })
  return ok()
}

async function work({ live, me, body }: Ctx) {
  if (live.status !== 'live' || !me.admittedAt) return bad('Not in the interview', 409)
  // The interviewer changed the surface since this browser last looked: their change wins.
  if (Number(body.pushRev) !== live.pushRev) return NextResponse.json({ error: 'stale', surface: surfaceView(live) }, { status: 409 })
  const data: Prisma.LiveInterviewUpdateInput = {}
  if (typeof body.code === 'string' && live.surface === 'code') { if (body.code.length > MAX_CODE) return bad('That is too much code to save.', 413); data.code = sealText(body.code) ?? '' }
  if (isWorkspaceLanguage(body.language)) data.language = body.language
  if (typeof body.board === 'string' && live.surface === 'board') { if (!body.board.startsWith('data:image/png;base64,') || body.board.length > MAX_BOARD) return bad('The drawing is too large to save.', 413); data.board = encryptString(body.board) }
  if (Object.keys(data).length) await prisma.liveInterview.updateMany({ where: { id: live.id, pushRev: live.pushRev }, data: { ...data, surfaceRev: { increment: 1 } } as Prisma.LiveInterviewUpdateManyMutationInput })
  const p = (body.paste && typeof body.paste === 'object' ? body.paste : null) as Body | null
  if (p) {
    const n = (v: unknown) => Math.max(0, Math.min(1e6, Number(v) || 0))
    const flag = analyzePaste({ largestPasteChars: n(p.size), totalPastedChars: n(p.total), pasteCount: n(p.count), typedChars: n(p.typed), answerLength: n(p.length), precedingBlurMs: typeof p.blurMs === 'number' ? p.blurMs : null })
    if (flag) await storeEvents(live, [{ type: flag.type, occurredAt: new Date().toISOString(), confidence: flag.confidence, detail: flag.rationale, meta: flag.meta }])
  }
  return ok()
}

async function run({ live, me, body }: Ctx) {
  if (live.status !== 'live' || (me.role === 'candidate' && !me.admittedAt)) return bad('Not in the interview', 409)
  if (!judge0Configured()) return bad('Running code isn\'t available right now. You can still talk through it.', 503)
  // The candidate runs what's on their screen; an interviewer runs the last saved copy.
  const code = me.role === 'candidate' && typeof body.code === 'string' ? body.code : openText(live.code) ?? ''
  if (!code.trim()) return bad('There is no code to run yet.')
  if (code.length > MAX_CODE) return bad('That is too much code to run.', 413)
  const language = me.role === 'candidate' && isWorkspaceLanguage(body.language) ? body.language : isWorkspaceLanguage(live.language) ? live.language : 'python'
  const claim = await prisma.liveInterview.updateMany({ where: { id: live.id, execCount: { lt: MAX_EXEC } }, data: { execCount: { increment: 1 } } })
  if (!claim.count) return bad('You\'ve reached the run limit for this interview.', 429)
  const r = await execute({ language, ...executionPlan(language, code, text(body.stdin, 8000)) })
  const result = { at: new Date().toISOString(), by: me.name, status: r.status, statusText: r.statusText, output: (r.compileOutput || r.stderr || r.stdout || '').slice(0, 6000), timeSec: r.timeSec }
  await prisma.liveInterview.update({ where: { id: live.id }, data: { lastRun: encryptJson(result), surfaceRev: { increment: 1 } } })
  return ok({ result })
}

async function requestChange({ live, body }: Ctx) {
  if (live.status !== 'scheduled') return bad('This interview can no longer be moved.', 409)
  if (live.rescheduleCount >= maxReschedules()) return bad('This interview has already been moved several times. Please contact the hiring team.', 409)
  const note = text(body.note, 500)
  if (!note) return bad('Tell the team which times work for you.')
  const first = !live.changeRequest
  await prisma.liveInterview.update({ where: { id: live.id }, data: { changeRequest: { at: new Date().toISOString(), note } } })
  await auditLive(live.id, 'change_requested', 'candidate')
  if (first) await prisma.notification.create({ data: { agencyId: live.agencyId, type: 'live_change_requested', title: 'Candidate asked for another time', body: `${live.candidate.name} asked to move their interview for ${live.position.title}.`, link: `/positions/${live.positionId}?tab=funnel` } }).catch(() => {})
  return ok()
}

async function withdraw({ live }: Ctx) {
  await endLive(live.id, 'consent_withdrawn')
  await auditLive(live.id, 'consent_withdrawn', 'candidate')
  return ok()
}

/* ── interviewer ─────────────────────────────────────────────────────────── */

async function admit({ live, me }: Ctx) {
  const cand = live.participants.find((p) => p.role === 'candidate')
  if (!cand || !['scheduled', 'live'].includes(live.status)) return bad('This interview is not open.', 409)
  if (!live.consentGiven || !live.checkinAt || !isHere(cand)) return bad('The candidate isn\'t in the waiting room yet.', 409)
  const now = new Date()
  await prisma.$transaction([
    prisma.liveInterviewParticipant.update({ where: { id: cand.id }, data: { admittedAt: cand.admittedAt ?? now } }),
    prisma.liveInterview.update({ where: { id: live.id }, data: { status: 'live', startedAt: live.startedAt ?? now, panelRev: { increment: 1 } } }),
  ])
  await auditLive(live.id, 'started', me.email)
  return ok()
}

async function identity({ live, me, body }: Ctx) {
  if (!isIdentityVerdict(body.verdict)) return bad('Choose one of the options.')
  await prisma.liveInterview.update({ where: { id: live.id }, data: { identityVerdict: body.verdict, identityBy: me.email, identityAt: new Date(), panelRev: { increment: 1 } } })
  await auditLive(live.id, 'identity_checked', me.email, { verdict: body.verdict })
  // "Different person" is serious: tell the hiring team now. It still rejects nobody.
  if (body.verdict === 'different') await prisma.notification.create({ data: { agencyId: live.agencyId, type: 'live_identity_concern', title: 'Identity concern in an interview', body: `${me.name} reported that the person interviewing as ${live.candidate.name} may not be the candidate who took the earlier stage. Review before deciding.`, link: `/live/review/${live.id}` } }).catch(() => {})
  return ok()
}

async function securityCode({ live, me, body }: Ctx) {
  const other = live.participants.find((p) => p.id === body.with)
  if (!other || other.id === me.id || live.status === 'completed') return bad('Unknown person')
  // The code itself never comes here: the point is that the server can't vouch for it.
  await auditLive(live.id, body.ok === true ? 'security_code_matched' : 'security_code_mismatch', me.email, { with: other.name })
  if (body.ok !== true) console.error(JSON.stringify({ evt: 'live_security_code_mismatch', id: live.id }))
  return ok()
}

async function setSurface({ live, me, body }: Ctx) {
  if (live.status !== 'live' && live.status !== 'scheduled') return bad('This interview is over.', 409)
  const data: Prisma.LiveInterviewUpdateInput = {}
  if (isSurface(body.surface)) data.surface = body.surface
  if (body.prompt !== undefined) data.prompt = text(body.prompt, 4000) || null
  if (isWorkspaceLanguage(body.language)) data.language = body.language
  if (body.load === 'solve' || body.load === 'screen') {
    const src = (await earlierEvidence(live.candidateId)).code.find((c) => c.key === body.load)
    const code = src && openText(src.code)
    if (!src || !code) return bad('That earlier work isn\'t available any more.', 404)
    data.surface = 'code'; data.code = encryptString(code.slice(0, MAX_CODE)); if (isWorkspaceLanguage(src.language)) data.language = src.language
  } else if (body.load === 'blank') data.code = ''
  if (!Object.keys(data).length) return bad('Nothing to change.')
  const l = await prisma.liveInterview.update({ where: { id: live.id }, data: { ...data, pushRev: { increment: 1 }, surfaceRev: { increment: 1 } } })
  await auditLive(live.id, 'surface', me.email, { surface: l.surface, ...(body.load ? { loaded: body.load } : {}) })
  return ok({ surface: surfaceView({ ...live, surface: l.surface, surfaceRev: l.surfaceRev, pushRev: l.pushRev, language: l.language, code: l.code, board: l.board, prompt: l.prompt, lastRun: l.lastRun }) })
}

async function doAssist({ live }: Ctx) {
  if (live.status !== 'live') return ok({ ran: false })
  const r = await assist(live)
  return ok({ ...r })
}

async function suggest({ live, body }: Ctx) {
  if (!['scheduled', 'live'].includes(live.status)) return bad('This interview is over.', 409)
  const recent = await prisma.liveInterviewSuggestion.count({ where: { liveInterviewId: live.id, kind: 'requested' } })
  if (recent >= 60) return bad('That\'s a lot of suggestions for one interview. Use your own from here.', 429)
  const made = await suggestFor(live, { rubricId: text(body.rubricId, 60) || undefined, topic: text(body.topic, 200) || undefined }).catch((e) => { console.error(JSON.stringify({ evt: 'live_suggest_failed', id: live.id, detail: (e instanceof Error ? e.message : String(e)).slice(0, 160) })); return null })
  if (made === null) return bad('The assistant isn\'t responding. Carry on; you can try again.', 502)
  return made ? ok() : bad('No useful question came back. Try wording it differently.', 422)
}

async function brief({ live }: Ctx) {
  if (!['scheduled', 'live'].includes(live.status)) return bad('This interview is over.', 409)
  if (live.briefStatus === 'ready') return ok()
  void prepareBrief(live, true)
  return ok()
}

async function briefUsed({ live, body }: Ctx) {
  const b = readBrief(live.brief)
  if (!b) return bad('Not ready', 409)
  await prisma.liveInterview.update({ where: { id: live.id }, data: { brief: encryptJson({ ...b, questions: b.questions.map((q) => (q.id === body.id ? { ...q, used: body.used !== false } : q)) }), panelRev: { increment: 1 } } })
  return ok()
}

async function suggestion({ live, body }: Ctx) {
  const status = body.status === 'used' || body.status === 'dismissed' ? body.status : 'new'
  await prisma.liveInterviewSuggestion.updateMany({ where: { id: text(body.id, 40), liveInterviewId: live.id }, data: { status } })
  await bumpPanel(live.id)
  return ok()
}

async function note({ live, me, body }: Ctx) {
  const id = text(body.id, 40), t = text(body.text, 2000)
  const ids = new Set(readSelection(live.rubric).map((r) => r.rubricId))
  const rubricId = typeof body.rubricId === 'string' && ids.has(body.rubricId) ? body.rubricId : null
  if (body.delete === true) await prisma.liveInterviewNote.updateMany({ where: { id, liveInterviewId: live.id, author: { in: [me.id, 'copilot'] } }, data: { deletedAt: new Date() } })
  else if (!t) return bad('Write something first.')
  // Interviewers may correct the AI's notes and their own, not each other's.
  else if (id) await prisma.liveInterviewNote.updateMany({ where: { id, liveInterviewId: live.id, author: { in: [me.id, 'copilot'] } }, data: { text: sealText(t)!, edited: true, ...(body.rubricId !== undefined ? { rubricId } : {}) } })
  else {
    const last = await prisma.liveInterviewUtterance.findFirst({ where: { liveInterviewId: live.id }, orderBy: { seq: 'desc' }, select: { seq: true } })
    await prisma.liveInterviewNote.create({ data: { liveInterviewId: live.id, author: me.id, authorName: me.name, rubricId, text: sealText(t)!, refSeq: live.status === 'live' ? last?.seq ?? null : null } })
  }
  await bumpPanel(live.id)
  return ok()
}

async function coverage({ live, body }: Ctx) {
  const id = text(body.rubricId, 60)
  if (!readSelection(live.rubric).some((r) => r.rubricId === id)) return bad('Unknown competency')
  const c = readCoverage(live.coverage)
  if (body.covered === true) c[id] = { depth: 'evidenced', refs: c[id]?.refs ?? [], manual: true }
  else if (c[id]) c[id] = { depth: 'touched', refs: c[id].refs, manual: true }
  await prisma.liveInterview.update({ where: { id: live.id }, data: { coverage: c as unknown as Prisma.InputJsonValue, panelRev: { increment: 1 } } })
  return ok()
}

async function integritySeen({ live, me, body }: Ctx) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).filter((x): x is string => typeof x === 'string').slice(0, 200)
  await prisma.liveInterviewIntegrityEvent.updateMany({ where: { id: { in: ids }, liveInterviewId: live.id, reviewedBy: null }, data: { reviewedBy: me.name } })
  await bumpPanel(live.id)
  return ok()
}

async function end({ live, me }: Ctx) {
  if (!await endLive(live.id, 'ended')) return bad('This interview isn\'t running.', 409)
  await auditLive(live.id, 'ended', me.email)
  return ok()
}

async function reopen({ live, me }: Ctx) {
  if (live.status !== 'completed' || live.endReason === 'consent_withdrawn' || !live.endedAt || Date.now() - +live.endedAt > REOPEN_MS) return bad('This interview can\'t be reopened.', 409)
  await prisma.liveInterview.update({ where: { id: live.id }, data: { status: 'live', endedAt: null, endReason: null, draftStatus: null, draftAttempts: 0, panelRev: { increment: 1 } } })
  await auditLive(live.id, 'reopened', me.email)
  return ok()
}

async function scorecard({ live, me, body }: Ctx) {
  if (!['live', 'completed'].includes(live.status)) return bad('You can score once the interview has started.', 409)
  const rubrics = readSelection(live.rubric)
  const seqs = new Set((await prisma.liveInterviewUtterance.findMany({ where: { liveInterviewId: live.id, speaker: 'candidate' }, select: { seq: true } })).map((u) => u.seq))
  const existing = await prisma.liveInterviewScorecard.findUnique({ where: { participantId: me.id } })
  if (existing?.status === 'submitted') {
    // Correcting a mistake is fine until it could be influenced by someone else's scores.
    if (body.unlock !== true) return bad('Your scorecard is already submitted.', 409)
    if (await prisma.liveInterviewScorecard.count({ where: { liveInterviewId: live.id, status: 'submitted', participantId: { not: me.id } } })) return bad('Another interviewer\'s scorecard is already open to you, so yours can\'t be changed. Tell the hiring team if something is wrong.', 409)
  }
  const ratings = sanitizeRatings(body.ratings, rubrics, seqs)
  const recommendation = isRec(body.recommendation) ? body.recommendation : null
  const summary = text(body.summary, 6000)
  const submit = body.submit === true
  if (submit) {
    if (live.status !== 'completed') return bad('End the interview before submitting your scorecard.', 409)
    if (!recommendation) return bad('Choose your recommendation.')
    if (rubrics.length && !ratings.some((r) => r.score !== null)) return bad('Score at least one competency, or mark what you saw in your notes.')
    const bare = ratings.filter((r) => r.score !== null && !r.note && !r.refs.length)
    if (bare.length) return bad(`Every score needs a reason. Add a note or a transcript moment for: ${bare.map((b) => rubrics.find((r) => r.rubricId === b.rubricId)?.subSkill).join(', ')}.`)
    if (!summary) return bad('Add a short summary for the hiring team.')
  }
  const data = {
    ratings: sealRatings(ratings) as unknown as Prisma.InputJsonValue, recommendation, summary: sealText(summary), overallScore: overallOf(rubrics, ratings),
    interviewerEmail: me.email, interviewerName: me.name, status: submit ? 'submitted' : 'draft', submittedAt: submit ? new Date() : null,
  }
  await prisma.liveInterviewScorecard.upsert({ where: { participantId: me.id }, update: data, create: { liveInterviewId: live.id, participantId: me.id, ...data } })
  if (submit) {
    await auditLive(live.id, 'scorecard_submitted', me.email)
    const left = live.participants.filter((p) => p.role === 'interviewer').length - await prisma.liveInterviewScorecard.count({ where: { liveInterviewId: live.id, status: 'submitted' } })
    await prisma.notification.create({ data: { agencyId: live.agencyId, type: 'live_scorecard', title: left ? 'Scorecard submitted' : 'All scorecards are in', body: `${me.name} submitted a scorecard for ${live.candidate.name} (${live.position.title})${left ? `. ${left} still to come` : ''}.`, link: `/live/review/${live.id}` } }).catch(() => {})
  }
  if (submit) await bumpPanel(live.id)
  return ok({ overall: data.overallScore })
}

async function draft({ live }: Ctx) {
  if (live.status !== 'completed') return bad('The draft is prepared after the interview.', 409)
  if (live.draftAttempts > 6) return bad('The draft keeps failing. Please score without it.', 429)
  void runDraft(live.id, true)
  return ok()
}
