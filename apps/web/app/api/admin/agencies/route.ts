import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { accounts } from '@/lib/admin/data'

export const dynamic = 'force-dynamic'

// GET — customer accounts (internal demo / sandbox agencies excluded) with per-stage usage.
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  return NextResponse.json({ accounts: await accounts() })
}
