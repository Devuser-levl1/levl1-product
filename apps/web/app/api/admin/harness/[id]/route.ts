import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

const harnessRun = (id: string) => prisma.interview.findFirst({
  where: { id, isDemo: true }, select: { id: true, status: true, reportStatus: true, reportError: true, sandboxConfig: true, candidate: { select: { status: true, report: { select: { overallScore: true } } } } },
})

// GET — where a harness run is (for the runner to wait on the report).
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const denied = await requireAdmin(req); if (denied) return denied
  const iv = await harnessRun(params.id)
  const h = (iv?.sandboxConfig as { harness?: { log?: unknown[]; result?: unknown } } | null)?.harness
  if (!iv || !h) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ status: iv.status, reportStatus: iv.reportStatus, reportError: iv.reportError, candidateStatus: iv.candidate.status, reportScore: iv.candidate.report?.overallScore ?? null, hasLog: Array.isArray(h.log) && h.log.length > 0, result: h.result ?? null })
}

// POST { log } — the room's harness runtime saves its event log at the end.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const denied = await requireAdmin(req); if (denied) return denied
  const iv = await harnessRun(params.id)
  const cfg = (iv?.sandboxConfig ?? null) as Record<string, unknown> | null
  if (!iv || !cfg?.harness) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = (await req.json().catch(() => ({}))) as { log?: unknown }
  const log = (Array.isArray(body.log) ? body.log : []).slice(-2000)
  await prisma.interview.update({ where: { id: iv.id }, data: { sandboxConfig: { ...cfg, harness: { ...(cfg.harness as object), log } } as Prisma.InputJsonValue } })
  return NextResponse.json({ ok: true, events: log.length })
}
