import Anthropic from '@anthropic-ai/sdk'
import { meterClaude } from '@/lib/costs/meter'

// One JSON call to Claude for the interviewer copilot (server-only). Metered.
// Throws on failure — callers decide how to surface it (never silently faked).
export async function askJson(o: { model: string; purpose: string; system: string; user: string; maxTokens: number; subjectId: string; effort?: 'low' | 'medium' }): Promise<Record<string, unknown>> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('AI is not configured')
  const res = await new Anthropic({ apiKey: key }).messages.create({
    model: o.model, max_tokens: o.maxTokens, system: o.system, messages: [{ role: 'user', content: o.user }],
    ...(o.effort ? { output_config: { effort: o.effort } } : {}),
  })
  meterClaude(res, o.purpose, { subjectId: o.subjectId })
  if (res.stop_reason === 'max_tokens' || res.stop_reason === 'refusal') throw new Error(`AI stopped early: ${res.stop_reason}`)
  const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('')
  const a = text.indexOf('{'), b = text.lastIndexOf('}')
  if (a < 0 || b <= a) throw new Error('AI returned no JSON')
  return JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
export const strs = (v: unknown, n: number, max = 300) => (Array.isArray(v) ? v : []).map((x) => str(x, max)).filter(Boolean).slice(0, n)
/** "U12" / 12 / ["U3"] → utterance numbers that really exist. Invented references are dropped. */
export const refs = (v: unknown, valid: Set<number>): number[] =>
  Array.from(new Set((Array.isArray(v) ? v : [v]).map((x) => Number(String(x ?? '').replace(/^U/i, ''))).filter((n) => valid.has(n)))).slice(0, 8)
