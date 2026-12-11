import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getDemoPersona } from '@/lib/screen/demo/personas'
import { createDemoSession } from '@/lib/screen/demo/create'
import { sweepStaleDemoData } from '@/lib/screen/demo/cleanup'
import { normalizeEmail, businessEmailError } from '@/lib/screen/auth/email'
import { getDemoAgencyId, notifySales, checkDemoRate, recordDemoStart, requestIp } from '@/lib/screen/demo/lead'

export const dynamic = 'force-dynamic'

// ── One-click demo launch (Build 05) ───────────────────────────────────────
// No login, no JD entry. Spins up a fully-tagged isDemo Position + pre-approved
// QuestionSet + anonymous Candidate + Interview, then returns the interviewId so
// the gallery can drop the prospect straight into the live voice interview.
//
// Isolation: all demo data lives under a dedicated DEMO agency, so it never
// appears in any real customer's analytics/review queue, and (being anonymous)
// it never touches the authenticated billing/usage counters. The isDemo flags
// are belt-and-suspenders on top of that.

export async function POST(req: NextRequest) {
  try {
    const ip = requestIp(req)
    const rate = checkDemoRate(ip)
    if (!rate.ok) return NextResponse.json({ error: rate.message, limit: rate.reason, bookACall: true }, { status: 429 })

    const body = await req.json().catch(() => ({}))
    const persona = getDemoPersona(String(body.slug ?? ''))
    if (!persona) return NextResponse.json({ error: 'Unknown demo persona' }, { status: 404 })

    // Lead capture (gate): require a name + business email before starting.
    const name = String(body.name ?? '').trim()
    const email = normalizeEmail(body.email)
    const marketingConsent = body.marketingConsent === true
    if (!name) return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })
    const emailErr = businessEmailError(email)
    if (emailErr) return NextResponse.json({ error: emailErr }, { status: 400 })

    // Safety net: demo data is ephemeral — purge anything stale before creating more.
    await sweepStaleDemoData().catch(() => {})

    const agencyId = await getDemoAgencyId()

    // Same builder the interviewer test harness uses (demo mode) — one definition.
    const { interviewId } = await createDemoSession({ persona, agencyId, name, email })
    const interview = { id: interviewId }

    // Persist the LEAD (sales artifact) — survives the ephemeral demo cleanup.
    await prisma.demoLead.create({ data: { name, email, personaSlug: persona.slug, marketingConsent, interviewId: interview.id, requestIp: ip } }).catch((e) => console.error('[demo/start] lead capture failed:', e instanceof Error ? e.message : e))
    // Notify sales (fire-and-forget — never blocks the demo).
    notifySales({ name, email, roleTitle: persona.title, marketingConsent, product: 'Screen' }).catch((e) => console.error('[demo/start] sales notify failed:', e instanceof Error ? e.message : e))

    recordDemoStart(ip)  // count only successful starts toward the (shared) rate limit
    console.log('[demo/start] lead=%s persona=%s interview=%s', email, persona.slug, interview.id)
    return NextResponse.json({ interviewId: interview.id, durationMin: persona.durationMin })
  } catch (err) {
    console.error('[demo/start] error:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not start the demo — please try again.' }, { status: 500 })
  }
}
