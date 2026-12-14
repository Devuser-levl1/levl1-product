import { NextRequest, NextResponse } from 'next/server'
import { runReportSweep } from '@/lib/screen/report/sweep'
import { runRetentionPurge } from '@/lib/screen/privacy/retention'
import { runSolveSweep } from '@/lib/screen/solve/sweep'
import { runLiveSweep } from '@/lib/screen/live/lifecycle'
import { runFunnelGates } from '@/lib/screen/funnel/server'
import { reconcileStages, alertMissingReports } from '@/lib/screen/report/lifecycle'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Cron endpoint — generates reports for completed/abandoned interviews that
 * have none (Fixpack 6 #3), then runs the captured-data retention purge.
 * Trigger every ~10 min from a scheduler.
 * Protected by CRON_SECRET (header `x-cron-secret` or `?secret=`) when set.
 */
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }

async function run(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (secret) {
    const provided = req.headers.get('x-cron-secret') ?? req.nextUrl.searchParams.get('secret')
    if (provided !== secret) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await runReportSweep({ limit: 10 })
    // Same safety net as the in-process loop: stuck stages + missing-report alerts.
    const stages = await reconcileStages().catch(() => null)
    const alerts = await alertMissingReports().catch(() => null)
    // Same scheduler also enforces captured-data retention (privacy build).
    const retention = await runRetentionPurge().catch((e) => {
      console.error('[cron/report-sweep] retention purge failed:', e instanceof Error ? e.message : e)
      return null
    })
    // Solve (Stage 2): deadline transitions, missing reports, retention.
    const solve = await runSolveSweep({ limit: 5 }).catch((e) => {
      console.error('[cron/report-sweep] solve sweep failed:', e instanceof Error ? e.message : e)
      return null
    })
    // Interview (Stage 3): abandoned rooms, writeup drafts, retention + funnel score gates.
    const live = await runLiveSweep().catch((e) => { console.error('[cron/report-sweep] live sweep failed:', e instanceof Error ? e.message : e); return null })
    const funnel = await runFunnelGates(100).catch((e) => { console.error('[cron/report-sweep] funnel gates failed:', e instanceof Error ? e.message : e); return null })
    return NextResponse.json({ ok: true, ...result, stages, alerts, retention, solve, live, funnel })
  } catch (err) {
    console.error('[cron/report-sweep]', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'sweep_failed' }, { status: 500 })
  }
}
