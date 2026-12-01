import { NextRequest, NextResponse } from 'next/server'
import { adminIdentity } from '@/lib/adminAuth'
import { ADMIN_SESSION_COOKIE, logAdminAuth } from '@/lib/admin/session'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const who = adminIdentity(req)
  if (who) logAdminAuth('admin_logout', { email: who.email, method: who.method })
  const res = NextResponse.json({ ok: true })
  res.cookies.set(ADMIN_SESSION_COOKIE, '', { path: '/', maxAge: 0 })
  res.cookies.set('admin_token', '', { path: '/', maxAge: 0 })   // legacy cookie from the old login
  return res
}
