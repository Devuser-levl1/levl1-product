import { NextRequest, NextResponse } from 'next/server'
import { loadLive } from '@/lib/screen/live/session'
import { photoResponse } from '@/lib/screen/live/media'

export const dynamic = 'force-dynamic'

// Interviewers only, and only while they need it: to check who they are talking to.
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const x = await loadLive(params.token)
  if (!x || x.me.role !== 'interviewer' || !['scheduled', 'live'].includes(x.live.status)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return photoResponse(x.live, req.nextUrl.searchParams.get('which'))
}
