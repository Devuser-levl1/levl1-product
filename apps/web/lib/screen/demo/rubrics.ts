import { sanitizeKeywords, type RubricTier, type SelectedRubric } from '@/lib/screen/rubrics/types'
import type { DemoPersona, DemoQuestion } from './personas'

// ── Demo rubric selection (Screen-scoped, server-only) ─────────────────────
// A real position carries a recruiter-selected rubric selection (Must / Good /
// Add-on) that drives the live evaluator's coverage guidance, the report's
// rubric panel and the tier gate on the verdict. Demo positions had none, so
// prospects never saw those features.
//
// The demo's rubrics are DERIVED from the persona's own questions, so they can
// never drift from what is actually asked and need no separate content:
//   • the first two spoken questions → Must-have (hybrid order always reaches
//     both before the hands-on task, so they're assessed, not "not assessed")
//   • the third → Good-to-have (no penalty if the short clock runs out first)
// The order below MUST match the room's question order
// (app/interview/[interviewId]/page.tsx startInterview: technical, scenario,
// whiteboard, behavioral, eq).

const SKILL_NAME: Record<string, string> = {
  'api-design': 'API design', databases: 'Database performance', debugging: 'Production debugging',
  pipelines: 'Data pipeline design', performance: 'Performance diagnosis', 'data-quality': 'Data quality investigation',
  'full-stack': 'End-to-end feature delivery', 'async-ui': 'Async UI state', slo: 'SLOs and alerting',
  incident: 'Incident response', metrics: 'Metric definition', evaluation: 'Model evaluation', mlops: 'Production ML monitoring',
}

const TIERS: RubricTier[] = ['must', 'must', 'good']
const GENERIC = new Set(['data', 'logs', 'metrics', 'outcome', 'result', 'monitoring'])

function spokenOrder(p: DemoPersona): DemoQuestion[] {
  const q = p.questions
  return [...q.technical, ...q.scenario, ...q.whiteboard, ...q.behavioral, ...q.eq].filter((x) => x.question.trim())
}

function nameFor(q: DemoQuestion): string {
  if (q.techTag && SKILL_NAME[q.techTag]) return SKILL_NAME[q.techTag]
  if (q.techTag) return q.techTag.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase())
  return 'Ownership and impact'   // behavioral prompts carry no techTag
}

/** Rubric snapshots for a demo position (same shape a recruiter's selection stores). */
export function demoRubricSelection(p: DemoPersona): SelectedRubric[] {
  return spokenOrder(p).slice(0, TIERS.length).map((q, i) => {
    const points = q.expectedKeyPoints.filter(Boolean)
    const subSkill = nameFor(q)
    return {
      rubricId: `demo-${p.slug}-${i + 1}`,
      tier: TIERS[i],
      source: 'manual',
      area: p.title,
      subSkill,
      statement: `Can answer, with specifics, the question: "${q.question}"`,
      strong: `Covers most of: ${points.join('; ')} — with a concrete example or trade-off.`,
      weak: `Stays generic, or misses most of: ${points.join('; ')}.`,
      // Key points split on SPACED " / " and " + " (so "N+1" stays whole) and on
      // parentheses, so each idea is its own coverage alias. Generic one-word
      // fragments ("data", "logs") would match almost any answer — dropped.
      keywords: sanitizeKeywords([
        subSkill,
        ...points.flatMap((k) => k.split(/\s+[/+]\s+|\s*\(|\)\s*|\s*\/\s*(?=[a-z])/i))
          .map((k) => k.trim())
          .filter((k) => k.length > 2 && !GENERIC.has(k.toLowerCase())),
      ]),
      probes: [],
    }
  })
}
