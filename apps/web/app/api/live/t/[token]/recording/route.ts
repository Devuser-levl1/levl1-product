import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { encryptBytes } from '@/lib/screen/privacy/crypto'
import { readCapturePolicy } from '@/lib/screen/privacy/policy'
import { loadLive } from '@/lib/screen/live/session'
import { checkSecondVoice } from '@/lib/screen/live/integrity'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// One short audio segment of ONE person's own microphone. Segments arrive during
// the call, so a crash loses at most the last one. The candidate's segments are
// also checked for a second voice as they arrive.
const MAX_BYTES = 3 * 1024 * 1024, MAX_SEGMENTS = 240, GRACE_MS = 10 * 60_000

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const x = await loadLive(params.token)
    if (!x) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { live, me } = x
    if (process.env.RECORDING_RETENTION_DISABLED === 'true') return NextResponse.json({ ok: true, stored: false })
    if (!live.consentGiven || live.consentWithdrawnAt || (me.role === 'candidate' && !me.admittedAt)) return NextResponse.json({ ok: true, stored: false })
    const open = live.status === 'live' || (live.status === 'completed' && !!live.endedAt && Date.now() - +live.endedAt < GRACE_MS)
    if (!open) return NextResponse.json({ error: 'not_live' }, { status: 409 })
    const q = req.nextUrl.searchParams
    const clientId = q.get('id') ?? '', startedAt = new Date(q.get('startedAt') ?? ''), durationMs = Math.round(Number(q.get('ms')) || 0)
    if (!/^[a-z0-9-]{6,60}$/i.test(clientId) || isNaN(+startedAt) || durationMs < 500 || durationMs > 10 * 60_000) return NextResponse.json({ error: 'Invalid segment' }, { status: 400 })
    const buf = await req.arrayBuffer()
    if (!buf.byteLength || buf.byteLength > MAX_BYTES) return NextResponse.json({ error: 'Invalid size' }, { status: 413 })
    if (await prisma.liveInterviewRecording.count({ where: { liveInterviewId: live.id, participantId: me.id } }) >= MAX_SEGMENTS) return NextResponse.json({ error: 'limit' }, { status: 429 })
    const mimeType = (req.headers.get('content-type') || 'audio/webm').split(';')[0].slice(0, 60)
    const r = await prisma.liveInterviewRecording.createMany({
      data: [{ liveInterviewId: live.id, participantId: me.id, speaker: me.role, clientId, mimeType, sizeBytes: buf.byteLength, data: new Uint8Array(encryptBytes(Buffer.from(buf))), startedAt, durationMs, expiresAt: new Date(Date.now() + readCapturePolicy().mediaRetentionDays * 86_400_000) }],
      skipDuplicates: true,
    })
    if (r.count && me.role === 'candidate') void checkSecondVoice(live, buf, mimeType, startedAt, durationMs)
    return NextResponse.json({ ok: true, stored: r.count === 1 })
  } catch (e) {
    console.error('[live/recording]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'recording_failed' }, { status: 500 })
  }
}
