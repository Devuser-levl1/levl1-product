import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// Gate the internal admin console pages. API routes guard themselves with
// requireAdmin() (which also re-checks the ADMIN_EMAILS allowlist).
const ADMIN_SESSION_COOKIE = 'levl1_admin'

const b64urlToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0))

/** Edge-runtime check of the signed admin session (signature + expiry). */
async function validSession(value: string | undefined): Promise<boolean> {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.JWT_SECRET
  if (!secret || !value) return false
  const [payload, sig] = value.split('.')
  if (!payload || !sig) return false
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify('HMAC', key, b64urlToBytes(sig), new TextEncoder().encode(payload))
    if (!ok) return false
    const p = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload))) as { x?: number }
    return typeof p.x === 'number' && p.x > Date.now()
  } catch { return false }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (pathname.startsWith('/admin') && pathname !== '/admin/login') {
    if (!(await validSession(request.cookies.get(ADMIN_SESSION_COOKIE)?.value))) {
      const url = request.nextUrl.clone()
      url.pathname = '/admin/login'
      url.search = ''
      return NextResponse.redirect(url)
    }
  }
  return NextResponse.next()
}

export const config = {
  // Only run on admin pages. API routes guard themselves via requireAdmin().
  matcher: ['/admin/:path*'],
}
