import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { ADMIN_SESSION_COOKIE, logAdminAuth, signAdminSession } from '@/lib/admin/session'

export const dynamic = 'force-dynamic'

// BREAK-GLASS only: the shared ADMIN_SECRET_TOKEN, for when email delivery is
// down. Every use is logged loudly. The cookie it sets is a signed session
// (method "token", 2 hours) — the secret itself is never stored in a cookie.
const TOKEN_TTL_MS = 2 * 3600_000
const attempts = new Map<string, { n: number; first: number }>()   // per-IP brute-force brake

export async function POST(req: NextRequest) {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'unknown'
  const a = attempts.get(ip)
  if (a && Date.now() - a.first < 15 * 60_000 && a.n >= 10) return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 })
  try {
    const { token } = (await req.json()) as { token?: unknown }
    const secret = process.env.ADMIN_SECRET_TOKEN
    if (!secret) return NextResponse.json({ error: 'Emergency token access is not configured' }, { status: 500 })
    const given = Buffer.from(String(token ?? ''))
    const want = Buffer.from(secret)
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      attempts.set(ip, a && Date.now() - a.first < 15 * 60_000 ? { n: a.n + 1, first: a.first } : { n: 1, first: Date.now() })
      logAdminAuth('admin_token_failed', { ip })
      return NextResponse.json({ error: 'Invalid admin token' }, { status: 401 })
    }
    const session = signAdminSession('break-glass@levl1.internal', 'token', TOKEN_TTL_MS)
    if (!session) return NextResponse.json({ error: 'Admin sessions are not configured (ADMIN_SESSION_SECRET / JWT_SECRET).' }, { status: 500 })
    console.warn(JSON.stringify({ evt: 'admin_login', method: 'break_glass_token', ip, at: new Date().toISOString() }))
    const res = NextResponse.json({ ok: true })
    res.cookies.set(ADMIN_SESSION_COOKIE, session, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: Math.floor(TOKEN_TTL_MS / 1000) })
    return res
  } catch {
    return NextResponse.json({ error: 'Login failed' }, { status: 500 })
  }
}
