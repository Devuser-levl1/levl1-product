import { NextRequest, NextResponse } from 'next/server'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { liveInsights } from '@/lib/screen/live/insights'

export const dynamic = 'force-dynamic'

// GET ?days=30|90|180&clientId= → how human-led interviews are run, and calibration.
// Per-interviewer comparisons name people, so only workspace admins get them.
export async function GET(req: NextRequest) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const q = req.nextUrl.searchParams, d = Number(q.get('days')), c = q.get('clientId')
  return NextResponse.json(await liveInsights({ agencyId: a.session.agencyId, clientId: c === 'none' ? null : c || undefined, days: [30, 90, 180].includes(d) ? d : 90, named: a.isAdmin }))
}
