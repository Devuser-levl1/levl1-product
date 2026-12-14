import { readSelection, type SelectedRubric } from '@/lib/screen/rubrics/types'

// ── What this interview assesses (Screen-scoped, isomorphic) ───────────────
// The position's tiered rubric selection, exactly as Screen and Solve use it.
// A role with no rubrics selected still gets structure: its must-haves and
// required skills become competencies, clearly lighter than a written rubric.

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#.]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

export function competenciesFor(p: { rubricSelection: unknown; mustHaves: string[]; techStack: string[] }): SelectedRubric[] {
  const selected = readSelection(p.rubricSelection)
  if (selected.length) return selected
  const seen = new Set<string>()
  const make = (name: string, tier: 'must' | 'good'): SelectedRubric[] => {
    const id = `skill:${slug(name)}`
    if (!name.trim() || seen.has(id)) return []
    seen.add(id)
    return [{
      rubricId: id, tier, source: 'jd', area: 'Role requirement', subSkill: name.trim().slice(0, 100),
      statement: `The candidate should show working ability in ${name.trim()}, with a concrete example of their own.`,
      strong: 'Specific, correct and first-hand: what they did, why, and the trade-offs.', weak: 'Generic statements, or unable to explain their own part.',
      keywords: [name.trim().slice(0, 40)], probes: [],
    }]
  }
  return [...p.mustHaves.slice(0, 8).flatMap((m) => make(m, 'must')), ...p.techStack.slice(0, 8).flatMap((t) => make(t, 'good'))].slice(0, 12)
}
