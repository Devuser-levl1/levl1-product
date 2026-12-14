import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { sanitizeFunnel } from '@/lib/screen/funnel/config'
import { applyGates, loadFunnel, moveCandidate } from '@/lib/screen/funnel/server'

export const dynamic = 'force-dynamic'

// ── A role's hiring funnel ─────────────────────────────────────────────────
// GET  → stages + gates + every candidate's place in them
// PUT  { stages: [{ key, gate: { mode, minScore } }] } → save the role's funnel
// POST { candidateId, action: advance | back | stop | resume, note? }
// Agency-scoped; the client (sub-org) comes with the position.

const view = async (id: string, agencyId: string, canEdit: boolean) => {
  let f = await loadFunnel(id, agencyId)
  if (f && canEdit && (await applyGates(f, agencyId)).length) f = await loadFunnel(id, agencyId)
  return f && { configured: f.configured, stages: f.config.stages, solveReady: !!f.position.solveAssignment?.enabled && !!(f.position.solveAssignment.task as { approved?: boolean } | null)?.approved, candidates: f.candidates, canEdit }
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req)
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const v = await view(params.id, a.session.agencyId, a.canEdit)
  return v ? NextResponse.json(v) : NextResponse.json({ error: 'Not found' }, { status: 404 })
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req, { edit: true })
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const cfg = sanitizeFunnel(await req.json().catch(() => null))
  if (!cfg) return NextResponse.json({ error: 'Keep at least one stage.' }, { status: 400 })
  // `auto` lets the background pass find roles with a score gate without reading every role.
  const funnel = { ...cfg, auto: cfg.stages.some((s) => s.gate.mode === 'score'), updatedBy: a.session.email }
  const r = await prisma.position.updateMany({ where: { id: params.id, agencyId: a.session.agencyId }, data: { funnel: funnel as unknown as Prisma.InputJsonValue } })
  if (!r.count) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(await view(params.id, a.session.agencyId, true))
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const a = recruiterAccess(req, { edit: true })
  if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status })
  const b = await req.json().catch(() => ({})) as { candidateId?: unknown; action?: unknown; note?: unknown }
  const action = b.action === 'advance' || b.action === 'back' || b.action === 'stop' || b.action === 'resume' ? b.action : null
  if (!action || typeof b.candidateId !== 'string') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const r = await moveCandidate({ positionId: params.id, agencyId: a.session.agencyId, candidateId: b.candidateId, action, note: typeof b.note === 'string' ? b.note.trim().slice(0, 500) : '', by: a.session.email })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json(await view(params.id, a.session.agencyId, true))
}
