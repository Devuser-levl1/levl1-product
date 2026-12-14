import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/adminAuth'
import { SCREEN_UTILITY_MODEL } from '@/lib/screen/interview/model'
import { chunkAnswer } from '@/lib/screen/harness/persona'
import { planTurn, type TurnMode } from '@/lib/screen/harness/persona-prompt'
import { getPersona, harnessEnabled } from '@/lib/screen/harness/personas.server'
import { meterClaude } from '@/lib/costs/meter'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// The simulated candidate's next reply (interviewer test harness, admin-only).
// Only ever answers for a HARNESS sandbox run; never touches real interviews.
export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  if (!harnessEnabled()) return NextResponse.json({ error: 'harness disabled' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const interviewId = typeof body.interviewId === 'string' ? body.interviewId : ''
  const iv = await prisma.interview.findFirst({ where: { id: interviewId, isDemo: true }, select: { sandboxConfig: true } })
  const h = (iv?.sandboxConfig as { harness?: { personaId?: string; seed?: string } } | null)?.harness
  if (!iv || !h?.personaId || !h.seed) return NextResponse.json({ error: 'not a harness run' }, { status: 404 })
  const persona = getPersona(h.personaId)
  if (!persona) return NextResponse.json({ error: `unknown persona ${h.personaId}` }, { status: 404 })
  const turn = Math.max(1, Math.min(500, Number(body.turn) || 1))
  const mode: TurnMode = body.mode === 'interject' ? 'interject' : 'answer'
  const history = (Array.isArray(body.history) ? body.history : []).filter((x: unknown): x is { speaker: string; text: string } => !!x && typeof (x as { text?: unknown }).text === 'string').slice(-24)
  const plan = planTurn(persona, h.seed, turn, mode, history)
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const r = await client.messages.create({ model: SCREEN_UTILITY_MODEL, max_tokens: 400, system: plan.system, messages: [{ role: 'user', content: plan.user }] })
    meterClaude(r, 'harness', { subjectId: interviewId, isDemo: true })
    const text = r.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join(' ').replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim()
    if (!text) return NextResponse.json({ error: 'empty persona reply' }, { status: 502 })
    const chunks = plan.chunkable ? chunkAnswer(text, persona, h.seed, turn) : [{ text, pauseAfterMs: 0 }]
    return NextResponse.json({ intent: plan.intent, chunks })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(JSON.stringify({ evt: 'harness_persona_failed', interviewId, detail: msg.slice(0, 200) }))
    return NextResponse.json({ error: `persona model failed: ${msg.slice(0, 200)}` }, { status: 502 })
  }
}
