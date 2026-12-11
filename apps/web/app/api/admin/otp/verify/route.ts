import { NextRequest, NextResponse } from 'next/server'
import { normalizeEmail } from '@/lib/screen/auth/email'
import { verifyOtp } from '@/lib/screen/auth/otp'
import { ADMIN_SESSION_COOKIE, ADMIN_SESSION_TTL_MS, signAdminSession } from '@/lib/admin/session'
import { adminAccess, auditAdmin, markAdminLogin } from '@/lib/admin/team'

export const dynamic = 'force-dynamic'

// Admin OTP: verify the code → signed 12-hour admin session.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; code?: unknown }
  const email = normalizeEmail(String(body.email ?? ''))
  const code = String(body.code ?? '').replace(/\D/g, '').slice(0, 6)
  if (code.length !== 6 || !(await adminAccess(email))) return NextResponse.json({ error: 'Incorrect code.' }, { status: 401 })
  const v = await verifyOtp(`admin:${email}`, code)
  if (!v.ok) { await auditAdmin(email, 'login_failed', email, { reason: v.error }); return NextResponse.json({ error: v.error }, { status: v.status }) }
  const session = signAdminSession(email, 'otp')
  if (!session) return NextResponse.json({ error: 'Admin sessions are not configured (ADMIN_SESSION_SECRET / JWT_SECRET).' }, { status: 500 })
  await auditAdmin(email, 'login', email, { method: 'otp' })
  await markAdminLogin(email)
  const res = NextResponse.json({ ok: true, email })
  res.cookies.set(ADMIN_SESSION_COOKIE, session, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: Math.floor(ADMIN_SESSION_TTL_MS / 1000) })
  return res
}
