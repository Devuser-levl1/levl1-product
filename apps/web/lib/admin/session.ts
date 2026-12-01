import { createHmac, timingSafeEqual } from 'crypto'

// ── Internal admin console: identity + signed session (server, Node) ────────
// Passwordless: an allowlisted team email gets a one-time code by email and
// receives a signed session cookie. No password, no shared secret in the
// cookie. ADMIN_SECRET_TOKEN survives only as a logged break-glass login.
//
//   ADMIN_EMAILS          who may sign in — comma-separated exact emails and/or
//                         "@domain" entries. Empty/unset = nobody (fails closed).
//   ADMIN_SESSION_SECRET  HMAC key for the session cookie (falls back to JWT_SECRET).
//
// Cookie format (also verified at the edge by middleware.ts):
//   base64url(JSON{ e: email, m: 'otp'|'token', x: expiryMs }) + "." + base64url(HMAC-SHA256)

export const ADMIN_SESSION_COOKIE = 'levl1_admin'
export const ADMIN_SESSION_TTL_MS = 12 * 3600_000
export type AdminMethod = 'otp' | 'token'
export interface AdminIdentity { email: string; method: AdminMethod; expiresAt: number }

export function adminAllowlist(): string[] {
  return (process.env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
}
/** Is this email allowed into the admin console? (exact match or @domain entry) */
export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false
  const e = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false
  return adminAllowlist().some((entry) => (entry.startsWith('@') ? e.endsWith(entry) : e === entry))
}

const secret = () => process.env.ADMIN_SESSION_SECRET || process.env.JWT_SECRET || ''
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')

export function signAdminSession(email: string, method: AdminMethod, ttlMs = ADMIN_SESSION_TTL_MS): string | null {
  const key = secret()
  if (!key) return null
  const payload = b64(JSON.stringify({ e: email.toLowerCase(), m: method, x: Date.now() + ttlMs }))
  return `${payload}.${b64(createHmac('sha256', key).update(payload).digest())}`
}

export function verifyAdminSession(value: string | null | undefined): AdminIdentity | null {
  const key = secret()
  if (!key || !value) return null
  const [payload, sig] = value.split('.')
  if (!payload || !sig) return null
  const want = createHmac('sha256', key).update(payload).digest()
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { e?: string; m?: string; x?: number }
    if (!p.e || (p.m !== 'otp' && p.m !== 'token') || typeof p.x !== 'number' || p.x < Date.now()) return null
    // Removing someone from ADMIN_EMAILS ends their session at once (OTP sessions).
    if (p.m === 'otp' && !isAdminEmail(p.e)) return null
    return { email: p.e, method: p.m, expiresAt: p.x }
  } catch { return null }
}

/** One loud, structured line per admin auth event (shows in Render logs). */
export function logAdminAuth(evt: string, data: Record<string, unknown>) {
  console.info(JSON.stringify({ evt, ...data, at: new Date().toISOString() }))
}
