import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { recordingResponse } from '@/lib/screen/live/media'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { id: string; rid: string } }) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const l = await prisma.liveInterview.findFirst({ where: { id: params.id, agencyId: a.session.agencyId, consentWithdrawnAt: null }, select: { id: true } })
  return l ? recordingResponse(l.id, params.rid) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
