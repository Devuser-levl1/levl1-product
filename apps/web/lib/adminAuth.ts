import { NextRequest, NextResponse } from 'next/server'
import { ADMIN_SESSION_COOKIE, verifyAdminSession, type AdminIdentity } from '@/lib/admin/session'
import { adminAccess, type AdminRole } from '@/lib/admin/team'

// Internal admin console guard (Levl1 staff only — never customers).
// Identity = the signed session cookie; access = current team membership
// (lib/admin/team.ts), re-checked on every request so removing a teammate
// ends their access immediately.

export const ADMIN_COOKIE = ADMIN_SESSION_COOKIE
export type AdminContext = AdminIdentity & { role: AdminRole }

function cookieValue(req: NextRequest | Request): string | null {
  const r = req as NextRequest
  const v = r.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value
    ?? (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`))?.slice(ADMIN_SESSION_COOKIE.length + 1)
  return v ? decodeURIComponent(v) : null
}

/** The signed-in admin with their current role, or null. */
export async function adminIdentity(req: NextRequest | Request): Promise<AdminContext | null> {
  const id = verifyAdminSession(cookieValue(req))
  if (!id) return null
  // Break-glass token sessions act as an owner (emergency access, 2 h, logged).
  if (id.method === 'token') return { ...id, role: 'owner' }
  const access = await adminAccess(id.email)
  return access ? { ...id, role: access.role } : null
}

/** True when the request carries a valid admin session of a current team member. */
export async function isAdmin(req: NextRequest | Request): Promise<boolean> {
  return (await adminIdentity(req)) !== null
}

/** Guard for /api/admin/* routes: a 401 response, or null when the caller may proceed. */
export async function requireAdmin(req: NextRequest | Request): Promise<NextResponse | null> {
  return (await isAdmin(req)) ? null : NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

/** Owners only (team management): 401 / 403 response, or the owner's context. */
export async function requireOwner(req: NextRequest | Request): Promise<{ denied: NextResponse } | { who: AdminContext }> {
  const who = await adminIdentity(req)
  if (!who) return { denied: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (who.role !== 'owner') return { denied: NextResponse.json({ error: 'Only admin console owners can manage the team.' }, { status: 403 }) }
  return { who }
}
