import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { screenSessions } from '@/lib/admin/data'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  const days = Number(new URL(req.url).searchParams.get('days')) || undefined
  return NextResponse.json({ sessions: await screenSessions({ days }) })
}
