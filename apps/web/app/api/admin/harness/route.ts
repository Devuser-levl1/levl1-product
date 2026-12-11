import { randomBytes } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/adminAuth'
import { recordConsent } from '@/lib/screen/privacy/consent'
import { Prisma } from '@prisma/client'
import { createSandboxRun, sandboxAgencyId, sandboxEnabled } from '@/lib/screen/sandbox/run'
import { createDemoSession } from '@/lib/screen/demo/create'
import { getDemoPersona } from '@/lib/screen/demo/personas'
import { getPersona, harnessEnabled, loadPersonas } from '@/lib/screen/harness/personas.server'
import { DEFAULT_VOICE_KEY, normalizeVoiceKey } from '@/lib/voiceOptions'

export const dynamic = 'force-dynamic'

// Interviewer test harness (admin-only; INTERVIEW_HARNESS_ENABLED=0 disables).
// Two modes, both isolated under the internal sandbox agency (24h TTL), both
// tagged sandboxConfig.harness = { personaId, seed, interrupt, noise, mode }:
//   production — a SANDBOX run (isDemo+isSandbox): the full candidate flow
//                (logistics, culture-fit, server report pipeline, stage sync)
//   demo       — built by the SAME builder as the public demo gallery
//                (lib/screen/demo/create.ts): the room runs its demo branches
//                exactly as a prospect gets them (short, no logistics / culture-fit,
//                demo end screen, demo report path)
//   GET  → persona library + recent harness runs (with their results)
//   POST { personaId, seed?, mode? } → create a run; the runner opens /interview/<id>
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  const enabled = harnessEnabled() && sandboxEnabled()
  const personas = loadPersonas().map((p) => ({ id: p.id, name: p.name, summary: p.summary, scoreBand: p.expect.scoreBand, focus: p.expect.focus ?? [] }))
  const runs = enabled ? await prisma.interview.findMany({
    where: { isDemo: true, sandboxConfig: { not: Prisma.DbNull } },
    orderBy: { createdAt: 'desc' }, take: 120,
    select: { id: true, createdAt: true, status: true, sandboxConfig: true },
  }) : []
  return NextResponse.json({
    enabled, personas,
    runs: runs.map((r) => {
      const h = (r.sandboxConfig as { harness?: { personaId?: string; seed?: string; mode?: string; result?: { summary?: unknown; at?: string } } } | null)?.harness ?? {}
      return { id: r.id, createdAt: r.createdAt, status: r.status, personaId: h.personaId, seed: h.seed, mode: h.mode ?? 'production', summary: h.result?.summary ?? null, assessedAt: h.result?.at ?? null }
    }).filter((r) => r.personaId),
  })
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  if (!harnessEnabled() || !sandboxEnabled()) return NextResponse.json({ error: 'The interviewer test harness is disabled.' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const persona = getPersona(String(body.personaId ?? ''))
  if (!persona) return NextResponse.json({ error: 'Unknown persona' }, { status: 404 })
  const seed = typeof body.seed === 'string' && /^[\w-]{1,40}$/.test(body.seed) ? body.seed : randomBytes(4).toString('hex')
  const mode = body.mode === 'demo' ? 'demo' : 'production'
  // Which interviewer persona / voice and how long (identity + closing checks across personas & lengths).
  const voice = (typeof body.voice === 'string' && normalizeVoiceKey(body.voice)) || DEFAULT_VOICE_KEY
  const length = body.length === 'full' ? 'full' : 'short'
  const harness = { personaId: persona.id, seed, mode, interrupt: persona.traits.interrupt?.probability ?? 0, noise: persona.traits.noise?.probability ?? 0 }
  try {
    if (mode === 'demo') {
      const demoPersona = getDemoPersona(persona.role.preset)
      if (!demoPersona) return NextResponse.json({ error: `No public demo exists for role "${persona.role.preset}"` }, { status: 400 })
      const { interviewId } = await createDemoSession({ persona: demoPersona, agencyId: await sandboxAgencyId(), name: persona.profile.name, email: `harness+${seed}@sandbox.levl1.invalid` })
      await prisma.interview.update({ where: { id: interviewId }, data: { sandboxConfig: { harness, label: `HARNESS (demo) · ${persona.name}` } as unknown as Prisma.InputJsonValue } })
      await recordConsent({ interviewId, kind: 'interview', surface: 'room', userAgent: 'levl1-test-harness' })
      await recordConsent({ interviewId, kind: 'media', surface: 'room', userAgent: 'levl1-test-harness' })
      return NextResponse.json({ interviewId, seed, mode, url: `/interview/${interviewId}?demo=1&harness=1` })
    }
    const run = await createSandboxRun({
      source: { type: 'persona', slug: persona.role.preset },
      name: persona.profile.name, length, voice,
      logistics: persona.role.logistics,
      extraConfig: { harness, label: `HARNESS · ${persona.name}` },
    }, 'interviewer test harness')
    // The simulated candidate consents through the real consent API (audit trail included).
    await recordConsent({ interviewId: run.interviewId, kind: 'interview', surface: 'room', userAgent: 'levl1-test-harness' })
    await recordConsent({ interviewId: run.interviewId, kind: 'media', surface: 'room', userAgent: 'levl1-test-harness' })
    return NextResponse.json({ interviewId: run.interviewId, seed, mode, voice, length, url: `/interview/${run.interviewId}?harness=1` })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not create the run' }, { status: 400 })
  }
}
