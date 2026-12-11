import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { overview } from '@/lib/admin/data'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  const days = Math.max(7, Math.min(90, Number(new URL(req.url).searchParams.get('days')) || 30))
  return NextResponse.json(await overview(days))
}
