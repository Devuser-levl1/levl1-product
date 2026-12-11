import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/emailService'
import { normalizeEmail } from '@/lib/screen/auth/email'
import { createOtp, OTP_TTL_MINUTES } from '@/lib/screen/auth/otp'
import { logAdminAuth } from '@/lib/admin/session'
import { adminAccess } from '@/lib/admin/team'

export const dynamic = 'force-dynamic'

// Admin OTP: request a code. Reuses the Screen OTP core (hashed, single-use,
// rate-limited per email + IP) under an "admin:" key, so it never touches a
// recruiter's own login code. The response is the same whether or not the
// email is allowlisted (no account enumeration); only allowlisted emails get mail.
const GENERIC = { ok: true, message: 'If that email is on the admin team, a sign-in code is on its way.' }

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown }
  const email = normalizeEmail(String(body.email ?? ''))
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || null
  if (!(await adminAccess(email))) {
    logAdminAuth('admin_otp_refused', { reason: 'not_allowlisted', ip })
    return NextResponse.json(GENERIC)
  }
  if (!process.env.RESEND_API_KEY) {
    logAdminAuth('admin_otp_unsent', { email, reason: 'RESEND_API_KEY not set' })
    return NextResponse.json({ error: 'Email is not configured, so no code could be sent. Use the emergency token.' }, { status: 503 })
  }
  const r = await createOtp(`admin:${email}`, ip)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  try {
    await sendEmail({
      to: email,
      subject: `Your Levl1 admin code: ${r.code}`,
      html: `<div style="font-family:Inter,system-ui,sans-serif;font-size:14px;color:#111114;line-height:1.6">
        <p>Your sign-in code for the Levl1 admin console:</p>
        <p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:12px 0">${r.code}</p>
        <p style="color:#71717A">It expires in ${OTP_TTL_MINUTES} minutes and works once. If you didn't request it, ignore this email.</p></div>`,
    })
  } catch (e) {
    logAdminAuth('admin_otp_send_failed', { email, detail: e instanceof Error ? e.message.slice(0, 160) : String(e) })
    return NextResponse.json({ error: 'Could not send the code. Try again, or use the emergency token.' }, { status: 502 })
  }
  logAdminAuth('admin_otp_sent', { email, ip })
  return NextResponse.json(GENERIC)
}
