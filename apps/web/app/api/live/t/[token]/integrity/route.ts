import { NextRequest, NextResponse } from 'next/server'
import { loadLive } from '@/lib/screen/live/session'
import { fromBrowser, storeEvents } from '@/lib/screen/live/integrity'

export const dynamic = 'force-dynamic'

// Camera / focus events from the CANDIDATE's browser (IntegrityMonitorClient,
// same engine as Screen). Metadata only, with consent, only during the interview.
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const x = await loadLive(params.token)
  if (!x || x.me.role !== 'candidate') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (x.live.status !== 'live' || !x.me.admittedAt || !x.live.consentGiven || x.live.consentWithdrawnAt) return NextResponse.json({ ok: true, stored: 0 })
  const body = await req.json().catch(() => ({})) as { events?: unknown }
  return NextResponse.json({ ok: true, stored: await storeEvents(x.live, fromBrowser(body.events)) })
}
