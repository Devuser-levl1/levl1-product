import { NextRequest, NextResponse } from 'next/server'
import { adminIdentity } from '@/lib/adminAuth'
import { ADMIN_SESSION_COOKIE } from '@/lib/admin/session'
import { auditAdmin } from '@/lib/admin/team'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const who = await adminIdentity(req)
  if (who) await auditAdmin(who.method === 'token' ? 'break-glass' : who.email, 'logout')
  const res = NextResponse.json({ ok: true })
  res.cookies.set(ADMIN_SESSION_COOKIE, '', { path: '/', maxAge: 0 })
  res.cookies.set('admin_token', '', { path: '/', maxAge: 0 })   // legacy cookie from the old login
  return res
}
