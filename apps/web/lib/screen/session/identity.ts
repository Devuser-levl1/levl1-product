import { VOICE_OPTIONS } from '@/lib/voiceOptions'
import { DEFAULT_INTERVIEWER_NAME } from '@/lib/screen/interviewer'

// ── Session identity: who is the interviewer, who is the candidate ─────────
// ONE source of truth per name, isomorphic (room + API routes):
//   • interviewer — resolved from the selected voice (resolveInterviewerVoice),
//     sent by the room as `interviewerName`; drives UI label, greeting, every
//     prompt, transcript label and the voice.
//   • candidate   — the candidate's first name from their profile, sent as
//     `candidateFirstName`; used ONLY in the candidate slot.
// Prompts receive both, clearly labelled (identityBlock), and transcripts are
// labelled by ROLE (INTERVIEWER / CANDIDATE) — never by a name — so a model can
// never mistake a name label for the other speaker. guardIdentity() is the code
// backstop: a persona name in the address slot, or the wrong name in a
// self-introduction, is corrected before anything is spoken or transcribed.

export interface SessionIdentity {
  interviewer: string   // the selected interviewer's name
  candidate: string     // candidate FIRST name ('' if unknown)
}

// A person name: ≤40 chars, no digits / markup / sentence punctuation (any script).
const NAME_RE = /^[^\d\s<>{}[\]\\/@#$%^&*=+|~`"!?:;,()_]+(?: [^\d\s<>{}[\]\\/@#$%^&*=+|~`"!?:;,()_]+)*$/

/** A safe person name or null (request bodies are untrusted). */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const t = v.replace(/\s+/g, ' ').trim()
  return t && t.length <= 40 && NAME_RE.test(t) ? t : null
}

export const firstNameOf = (full: unknown): string => cleanName(full)?.split(' ')[0] ?? ''

/** Identity from an API request body ({ interviewerName, candidateFirstName }). */
export function identityFromBody(body: Record<string, unknown> | null | undefined): SessionIdentity {
  return {
    interviewer: cleanName(body?.interviewerName) ?? DEFAULT_INTERVIEWER_NAME,
    candidate: firstNameOf(body?.candidateFirstName),
  }
}

/** Role labels for transcripts shown to a model — never names. */
export const SPEAKER_LABEL = { ai: 'INTERVIEWER', candidate: 'CANDIDATE' } as const

/** The labelled identity block every turn-generating prompt receives. */
export function identityBlock(id: SessionIdentity): string {
  const c = id.candidate
  return `IDENTITIES (fixed — never swap them):
- interviewer_name: ${id.interviewer} — that is YOU. Introduce or refer to yourself only as ${id.interviewer}.
- candidate_name: ${c || '(unknown — do not address the candidate by name)'} — the person you are interviewing.${c ? ` Address them only as ${c}, or without a name.` : ''}
- Lines labelled INTERVIEWER in any transcript are yours; lines labelled CANDIDATE are theirs.
- NEVER call the candidate ${id.interviewer} or any other name${c ? ` than ${c}` : ''}.`
}

// ── Code backstop ────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Greeting / acknowledgement words that put the next name in the ADDRESS slot.
const ADDRESS_LEAD = "(?:thanks|thank you|hi|hello|hey|okay|ok|all set|got it|great|alright|sure|noted|understood|perfect|lovely|welcome)"
const SELF_INTRO = "(?:i'm|i am|this is|my name is|it's me,|me,)"
const NOT_POSSESSIVE = "(?!['’]s)"

/** Every interviewer persona name the product can produce (the default included). */
export function personaNames(id: SessionIdentity): string[] {
  return Array.from(new Set([DEFAULT_INTERVIEWER_NAME, id.interviewer, ...VOICE_OPTIONS.map((v) => v.interviewerName)]))
}

/**
 * Fix cross-assigned names in a line the interviewer is about to say:
 *  • a persona name used to ADDRESS the candidate ("All set, Ananya.") → the
 *    candidate's own first name (or dropped if unknown);
 *  • a self-introduction with the wrong persona ("I'm Ananya" in a Vikram
 *    session) → the selected interviewer's name.
 * Only vocative / self-intro positions are touched, so a colleague the
 * candidate mentioned ("my manager Sarah") is never rewritten. Names equal to
 * the candidate's own first name are skipped (can't tell them apart).
 */
export function guardIdentity(text: string, id: SessionIdentity): { text: string; fixed: string[] } {
  if (!text) return { text, fixed: [] }
  const fixed: string[] = []
  const cand = id.candidate
  let out = text
  for (const n of personaNames(id)) {
    if (cand && n.toLowerCase() === cand.toLowerCase()) continue
    const N = esc(n)
    // Wrong persona in a self-introduction.
    if (n !== id.interviewer) {
      out = out.replace(new RegExp(`(\\b${SELF_INTRO}\\s*)${N}\\b${NOT_POSSESSIVE}`, 'gi'), (_m, pre: string) => { fixed.push(`self:${n}`); return `${pre}${id.interviewer}` })
    }
    const swap = (m: string) => { fixed.push(`address:${n}`); return m }
    // "Thanks, Ananya" / "All set Ananya." → candidate slot.
    out = out.replace(new RegExp(`(\\b${ADDRESS_LEAD})(,?\\s+)${N}\\b${NOT_POSSESSIVE}`, 'gi'), (_m, lead: string, sep: string) => swap(cand ? `${lead}${sep}${cand}` : lead))
    // Sentence-initial vocative: "Ananya, could you…"
    out = out.replace(new RegExp(`(^|[.!?]\\s+)${N},\\s*`, 'g'), (_m, pre: string) => swap(cand ? `${pre}${cand}, ` : pre))
    // Trailing vocative: "…that makes sense, Ananya?" / "…the end, Ananya."
    out = out.replace(new RegExp(`,\\s*${N}(?=\\s*[.!?]|\\s*$)`, 'g'), () => swap(cand ? `, ${cand}` : ''))
  }
  // Re-capitalise a sentence start a removal may have left lower-case.
  out = out.replace(/(^|[.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase()).replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim()
  return { text: out, fixed }
}
