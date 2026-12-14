import crypto from 'crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { decryptString, encryptString } from '@/lib/screen/privacy/crypto'
import { appUrl } from '@/lib/screen/app-url'

// ── Interview (Stage 3) links + loading (server-only) ──────────────────────
// Everyone joins with a personal link: a random 32-byte token, looked up by its
// SHA-256 (same model as Solve). The token is also kept ENCRYPTED so a reminder
// can repeat the same link. Every room route resolves the person from the
// token; role and interview always come from that row, never from the request.

if (typeof window !== 'undefined') throw new Error('lib/screen/live/session is server-only')

export const newToken = () => crypto.randomBytes(32).toString('base64url')
export const hashToken = (t: string) => crypto.createHash('sha256').update(`live:${t}`).digest('hex')
const validShape = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{40,64}$/.test(t)

export const tokenFields = () => { const t = newToken(); return { token: t, data: { tokenHash: hashToken(t), tokenEnc: encryptString(t) } } }
export const liveUrl = (token: string) => `${appUrl()}/live/${token}`
export const participantUrl = (p: { tokenEnc: string }) => { const t = decryptString(p.tokenEnc); return t ? liveUrl(t) : null }

/** How long an interviewer's link keeps opening the writeup after the interview. */
export const INTERVIEWER_LINK_DAYS = 14
/** A finished interview can be reopened this long after it ended (ended by mistake). */
export const REOPEN_MS = 30 * 60_000

export const LOAD_INCLUDE = {
  participants: { orderBy: { createdAt: 'asc' as const } },
  candidate: { select: { id: true, name: true, email: true, resumeText: true, currentTitle: true, currentCompany: true, totalYears: true, topSkills: true } },
  position: { select: { id: true, title: true, company: true, jdText: true, techStack: true, mustHaves: true, aiAssistCheck: true, clientId: true, agencyId: true, agency: { select: { name: true, senderName: true, senderEmail: true, resendDomainVerified: true, logoUrl: true, brandColor: true } } } },
} satisfies Prisma.LiveInterviewInclude

export type LoadedLive = Prisma.LiveInterviewGetPayload<{ include: typeof LOAD_INCLUDE }>
export type LiveParticipant = LoadedLive['participants'][number]

export async function loadLive(token: unknown): Promise<{ live: LoadedLive; me: LiveParticipant } | null> {
  if (!validShape(token)) return null
  const p = await prisma.liveInterviewParticipant.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true, liveInterviewId: true } })
  if (!p) return null
  const live = await prisma.liveInterview.findUnique({ where: { id: p.liveInterviewId }, include: LOAD_INCLUDE })
  const me = live?.participants.find((x) => x.id === p.id)
  return live && me ? { live, me } : null
}

export const orgName = (l: LoadedLive) => (l.isDemo ? 'Levl1' : l.position.agency?.senderName || l.position.agency?.name || l.position.company)

/** Append to the interview's audit trail (who did what). */
export async function auditLive(id: string, action: string, actor: string, detail?: Record<string, unknown>) {
  const row = await prisma.liveInterview.findUnique({ where: { id }, select: { auditLog: true } })
  const log = Array.isArray(row?.auditLog) ? row!.auditLog as Prisma.JsonArray : []
  await prisma.liveInterview.update({ where: { id }, data: { auditLog: [...log, { at: new Date().toISOString(), action, actor, ...(detail ? { detail } : {}) }].slice(-200) as Prisma.InputJsonValue } })
    .catch((e) => console.error('[live] audit failed', action, e instanceof Error ? e.message : e))
}

/** Tell every interviewer's browser the panel changed. */
export const bumpPanel = (id: string) => prisma.liveInterview.update({ where: { id }, data: { panelRev: { increment: 1 } }, select: { panelRev: true } }).catch(() => null)
