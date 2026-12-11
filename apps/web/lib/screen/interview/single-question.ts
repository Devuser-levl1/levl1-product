// ── One question per turn (Screen-scoped, isomorphic) ──────────────────────
// Real-user bug: the interviewer clubbed several asks into one turn ("Tell me
// about X, and also how would you handle Y, and what about Z?") — hard to
// follow, and the candidate lost which part to answer. Every generated line is
// now constrained in the PROMPT and enforced in CODE: keep the lead-in plus the
// FIRST question; the rest is returned so it can become a follow-up driven by
// the candidate's answer (not discarded, and not starved by the follow-up cap).

const WH = '(how|what|why|when|where|which|who|would|could|can|do|did|does|is|are|have|has|should|will)'
// ", and (also) how …" / "; what …" / " — and what …" starting a second ask inside one sentence.
const JOINER = new RegExp(`(?:,\\s*|;\\s*|\\s+[—–-]\\s+)(?:and\\s+)?(?:also\\s+)?(?:what about|${WH}\\b)`, 'i')

// The head clause opens like a question / prompt (after an optional "So," / "Okay," …).
const ASKS = new RegExp(`^\\s*(?:(?:so|okay|ok|and|now|great|right|alright)[,\\s]+)*(?:${WH}|tell me|walk me|talk me|describe|explain|share|give me)\\b`, 'i')

// "When tickets pile up, what…" / "If the cache fails, how…" — a subordinate
// clause leading INTO the question, not a question of its own. (A real question
// puts an auxiliary straight after: "When WOULD you…", "If you HAD to…" is still a clause.)
const SUBORDINATE = /^\s*(?:(?:so|okay|ok|and|now|great|right|alright)[,\s]+)*(?:when|where|if|while|once|since|as|given|after|before|whenever|suppose|say)\b(?!\s+(?:would|do|did|does|is|are|was|were|should|could|can|will|have|has)\b)/i

// No-comma join: "When would you pick Scrum vs Kanban and what signals tell you
// WIP limits need tuning?" — " and <wh-word>" followed, within three words, by a
// verb that makes the tail a full ask of its own. "How fast and how reliably…"
// or "Which do you prefer and why?" have no such verb and stay whole.
const BARE_AND = new RegExp(`\\s+and\\s+(?:also\\s+)?(?=(?:what|how|why|which|where|when|who)\\b(?:\\s+[\\w'/-]+){0,3}?\\s+(?:do|does|did|would|could|should|is|are|was|were|will|can|have|has|tells?|makes?|made|signals?|happens?|happened|changes?|changed|went|goes|led)\\b)`, 'i')

export interface SplitQuestion { text: string; rest: string[] }

/** Lead-in + the first question only. `rest` holds the other asks (as questions). */
export function oneQuestion(raw: string): SplitQuestion {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) return { text, rest: [] }
  // Sentences, keeping their terminal punctuation.
  const sentences = text.match(/[^.?!]+[.?!]+["')\]]*|[^.?!]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [text]
  const firstQ = sentences.findIndex((s) => s.includes('?'))
  if (firstQ < 0) return { text, rest: [] }
  const lead = sentences.slice(0, firstQ)
  let question = sentences[firstQ]
  const rest: string[] = sentences.slice(firstQ + 1).filter((s) => s.includes('?'))
  // A second ask joined inside the same sentence.
  // Only when the head is itself a question ("How did you X, and what Y?") — never
  // a lead-in clause ("After adding the cache, how did you measure it?").
  const m = JOINER.exec(question) ?? bareAnd(question)
  if (m && m.index > 12 && ASKS.test(question.slice(0, m.index)) && !SUBORDINATE.test(question.slice(0, m.index))) {
    const tail = question.slice(m.index).replace(/^[,;\s—–-]+(and\s+)?(also\s+)?/i, '')
    question = question.slice(0, m.index).replace(/[,;\s]+$/, '') + '?'
    const t = tail.trim().replace(/^./, (c) => c.toUpperCase())
    if (t.length > 3) rest.unshift(t.endsWith('?') ? t : `${t}?`)
  }
  return { text: [...lead, question].join(' ').trim(), rest: rest.slice(0, 3) }
}

function bareAnd(q: string): RegExpExecArray | null {
  const m = BARE_AND.exec(q)
  // Both halves must be substantial (≥ 4 words each) to count as two asks.
  if (!m) return null
  const head = q.slice(0, m.index).trim().split(/\s+/).length
  const tail = q.slice(m.index).trim().split(/\s+/).length - 1
  return head >= 4 && tail >= 4 ? m : null
}

/** How many asks a line contains (for tests / telemetry). */
export const questionCount = (s: string) => 1 + oneQuestion(s).rest.length - (s.includes('?') ? 0 : 1)
