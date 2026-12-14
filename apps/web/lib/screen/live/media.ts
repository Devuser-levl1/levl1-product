import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { decryptBytes, decryptString } from '@/lib/screen/privacy/crypto'
import { mediaExpired } from '@/lib/screen/privacy/retention'

// Serving captured media (server-only). Callers have authorised the reader and
// matched the interview. Decrypted on the fly, never cached, refused once expired.

const NO_STORE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const none = () => NextResponse.json({ error: 'No photo' }, { status: 404 })
const jpeg = (enc: string | null | undefined) => {
  const m = decryptString(enc)?.match(/^data:(image\/jpeg);base64,(.+)$/)
  return m ? new NextResponse(new Uint8Array(Buffer.from(m[2], 'base64')), { headers: { 'Content-Type': m[1], ...NO_STORE } }) : none()
}

/** which = checkin (this interview) | screen (the photo from the Screen stage, for a person to compare). */
export async function photoResponse(live: { id: string; candidateId: string; checkinPhoto: string | null; mediaPurgedAt: Date | null; consentWithdrawnAt: Date | null }, which: string | null) {
  if (which === 'screen') {
    const iv = await prisma.interview.findUnique({ where: { candidateId: live.candidateId }, select: { completedAt: true, createdAt: true, consentWithdrawnAt: true, mediaPurgedAt: true, verification: { select: { photoUrl: true } } } })
    return iv?.verification?.photoUrl && !mediaExpired(iv) ? jpeg(iv.verification.photoUrl) : none()
  }
  return live.checkinPhoto && !live.mediaPurgedAt && !live.consentWithdrawnAt ? jpeg(live.checkinPhoto) : none()
}

export const recordingList = async (liveId: string) =>
  (await prisma.liveInterviewRecording.findMany({ where: { liveInterviewId: liveId, expiresAt: { gt: new Date() } }, orderBy: { startedAt: 'asc' }, select: { id: true, speaker: true, participantId: true, startedAt: true, durationMs: true } }))
    .map((r) => ({ ...r, startedAt: r.startedAt.toISOString() }))

export async function recordingResponse(liveId: string, id: string) {
  const r = await prisma.liveInterviewRecording.findFirst({ where: { id, liveInterviewId: liveId, expiresAt: { gt: new Date() } }, select: { data: true, mimeType: true } })
  const bytes = r && decryptBytes(r.data)
  return bytes ? new NextResponse(new Uint8Array(bytes), { headers: { 'Content-Type': r.mimeType, 'Content-Length': String(bytes.byteLength), ...NO_STORE } }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
