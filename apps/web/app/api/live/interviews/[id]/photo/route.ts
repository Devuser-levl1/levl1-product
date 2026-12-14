import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { photoResponse } from '@/lib/screen/live/media'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const l = await prisma.liveInterview.findFirst({ where: { id: params.id, agencyId: a.session.agencyId } })
  return l ? photoResponse(l, req.nextUrl.searchParams.get('which')) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}
