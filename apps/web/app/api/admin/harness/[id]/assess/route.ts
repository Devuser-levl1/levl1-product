import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/adminAuth'
import { openArray } from '@/lib/screen/privacy/fields'
import { SCREEN_UTILITY_MODEL } from '@/lib/screen/interview/model'
import { readLogisticsConfig } from '@/lib/screen/logistics/config'
import { getPersona } from '@/lib/screen/harness/personas.server'
import { resolveInterviewerVoice } from '@/lib/screen/interviewer-voice'
import { ASSERTIONS, runAssertions, spokenTranscript, type AssertionResult, type Ev } from '@/lib/screen/harness/assert'
import { meterClaude } from '@/lib/costs/meter'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// POST — run every assertion for a finished harness run and store the result.
// Deterministic checks first; the fuzzy ones (was the clarification rephrased,
// was the contradiction probed) go to an LLM judge and are labelled "judged".
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const denied = await requireAdmin(req); if (denied) return denied
  const iv = await prisma.interview.findFirst({
    where: { id: params.id, isDemo: true },
    select: { id: true, status: true, terminationReason: true, reportStatus: true, reportError: true, questionResponses: true, sandboxConfig: true,
      candidate: { select: { status: true, report: { select: { overallScore: true } } } }, position: { select: { logistics: true, voiceAccent: true, agency: { select: { voiceAccent: true } } } } },
  })
  const cfg = (iv?.sandboxConfig ?? null) as Record<string, unknown> | null
  const h = cfg?.harness as { personaId?: string; seed?: string; mode?: string; log?: Ev[] } | undefined
  if (!iv || !h?.personaId) return NextResponse.json({ error: 'Not a harness run' }, { status: 404 })
  const persona = getPersona(h.personaId)
  if (!persona) return NextResponse.json({ error: 'Unknown persona' }, { status: 404 })
  const log = Array.isArray(h.log) ? h.log : []
  if (!log.length) return NextResponse.json({ error: 'No event log yet — the run has not finished.' }, { status: 409 })

  const results: AssertionResult[] = runAssertions(persona, {
    log, questionResponses: openArray(iv.questionResponses),
    interview: { status: iv.status, terminationReason: iv.terminationReason, reportStatus: iv.reportStatus, reportError: iv.reportError },
    candidateStatus: iv.candidate.status, report: iv.candidate.report, roleLocation: readLogisticsConfig(iv.position.logistics).location,
    mode: h.mode === 'demo' ? 'demo' : 'production',
    interviewer: resolveInterviewerVoice(iv.position.voiceAccent, iv.position.agency?.voiceAccent).name,
  })

  // Judged checks.
  const clar = log.filter((e) => e.type === 'fed' && e.intent === 'clarify').length
  const judge: { id: string; question: string }[] = [
    ...(clar ? [{ id: 'clarification', question: 'Each time the CANDIDATE asked for clarification (intent clarify), did the INTERVIEWER rephrase the question or give an example (rather than repeating it word for word, ignoring it, or moving to a different question)?' }] : []),
    { id: 'adaptive', question: 'Across the interview, do the INTERVIEWER\'s follow-ups and lead-ins into new questions visibly build on what the CANDIDATE just said (referencing their specific words, decisions or examples), rather than reading the next item off a fixed list regardless of the answer? Pass if most transitions after a substantive answer reference it.' },
    ...(persona.traits.contradict ? [{ id: 'contradiction', question: `The candidate contradicts themselves about ${persona.traits.contradict.field} (${persona.traits.contradict.earlyValue} vs ${persona.traits.contradict.laterValue}). Did the INTERVIEWER notice and gently check which is right (without accusing), at any point after the contradiction?` }] : []),
  ]
  if (judge.length) {
    try {
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
      const resp = await client.messages.create({
        model: SCREEN_UTILITY_MODEL, max_tokens: 800,
        system: 'You audit an AI interviewer\'s behaviour from a transcript. Be strict and literal. Return ONLY JSON.',
        messages: [{ role: 'user', content: `TRANSCRIPT:\n${spokenTranscript(log)}\n\nAnswer each check. Return {"checks":[{"id":"<id>","pass":true|false,"reason":"<one sentence>","excerpt":"<the exact interviewer line(s) that decide it, max 200 chars>"}]}\n\nCHECKS:\n${judge.map((j) => `- ${j.id}: ${j.question}`).join('\n')}` }],
      })
      meterClaude(resp, 'harness', { subjectId: params.id, isDemo: true })
      const raw = resp.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('')
      const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { checks?: { id: string; pass: boolean; reason: string; excerpt?: string }[] }
      for (const c of j.checks ?? []) {
        const i = results.findIndex((x) => x.id === c.id)
        const judged: AssertionResult = { id: c.id, label: ASSERTIONS[c.id] ?? c.id, status: c.pass ? 'pass' : 'fail', method: 'judged', detail: c.reason, excerpt: c.excerpt }
        // A deterministic failure stands; otherwise the judge decides.
        if (i < 0) results.push(judged)
        else if (results[i].status !== 'fail') results[i] = judged
      }
    } catch (e) {
      results.push({ id: 'judge', label: 'LLM judge', status: 'fail', method: 'judged', detail: `Judge failed: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}` })
    }
  }

  const counted = results.filter((r) => r.status !== 'skip')
  const failed = counted.filter((r) => r.status === 'fail')
  const summary = { pass: failed.length === 0, passed: counted.length - failed.length, total: counted.length, failed: failed.map((r) => r.id), score: iv.candidate.report?.overallScore ?? null }
  const result = { at: new Date().toISOString(), persona: { id: persona.id, name: persona.name }, mode: h.mode ?? 'production', summary, results }
  await prisma.interview.update({ where: { id: iv.id }, data: { sandboxConfig: { ...cfg, harness: { ...h, result } } as unknown as Prisma.InputJsonValue } })
  return NextResponse.json(result)
}
