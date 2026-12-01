import { NextRequest, NextResponse } from 'next/server'
import { ADMIN_SESSION_COOKIE, verifyAdminSession, type AdminIdentity } from '@/lib/admin/session'

// Internal admin console guard (platform staff only — never customers).
// Identity comes from the signed session cookie (lib/admin/session.ts).

export const ADMIN_COOKIE = ADMIN_SESSION_COOKIE

/** The signed-in admin, or null. */
export function adminIdentity(req: NextRequest | Request): AdminIdentity | null {
  const r = req as NextRequest
  const value = r.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value
    ?? (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`))?.slice(ADMIN_SESSION_COOKIE.length + 1)
  return verifyAdminSession(value ? decodeURIComponent(value) : null)
}

/** True when the request carries a valid admin session. */
export function isAdmin(req: NextRequest | Request): boolean {
  return adminIdentity(req) !== null
}

/**
 * Guard for /api/admin/* routes. Returns a 401 response when not authorised,
 * or null when the caller may proceed.
 */
export function requireAdmin(req: NextRequest | Request): NextResponse | null {
  if (!isAdmin(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}
