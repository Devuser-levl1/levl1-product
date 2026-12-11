import { NextRequest, NextResponse } from 'next/server'
import { adminIdentity } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const who = await adminIdentity(req)
  if (!who) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ email: who.email, method: who.method, role: who.role, expiresAt: new Date(who.expiresAt).toISOString() })
}
