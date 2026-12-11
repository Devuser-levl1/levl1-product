import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { reportHealth } from '@/lib/admin/data'
import { runReportSweep } from '@/lib/screen/report/sweep'

export const dynamic = 'force-dynamic'

// GET — Screen interviews / Solve submissions without a report (failed or overdue).
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  return NextResponse.json(await reportHealth())
}

// POST — run the Screen report sweep now (same pipeline + retry rules as the
// automatic safety net; idempotent — a report already generating is skipped).
export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  const r = await runReportSweep({ limit: 5 })
  return NextResponse.json(r)
}
