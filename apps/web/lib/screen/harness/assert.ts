// ── Interviewer test harness: behaviour assertions (Screen-scoped, pure) ────
// Every assertion reports persona, turn, expected vs actual and an excerpt, so
// a regression is diagnosable without re-watching anything. The harness
// REPORTS truth — it never adjusts the interviewer to make a test pass.

import { oneQuestion } from '@/lib/screen/interview/single-question'
import { admitsGap } from '@/lib/screen/session/fair-scoring'
import { sameLocation } from '@/lib/screen/session/facts'
import { CLOSING_ASK, closingIsNeutral } from '@/lib/screen/session/closing'
import { personaNames } from '@/lib/screen/session/identity'
import type { Persona } from './persona'

export type Ev = { t: number; type: string; [k: string]: unknown }
export type Status = 'pass' | 'fail' | 'skip'
export interface AssertionResult { id: string; label: string; status: Status; method: 'deterministic' | 'judged'; detail: string; turn?: number; excerpt?: string }

export interface RunFacts {
  log: Ev[]
  questionResponses: { questionId?: string; candidateResponse?: string; score?: number }[]
  interview: { status: string; terminationReason: string | null; reportStatus: string | null; reportError: string | null }
  candidateStatus: string
  report: { overallScore: number } | null
  roleLocation?: string
  /** 'demo' = the public demo-gallery flow (no pipeline stage by design). */
  mode?: 'production' | 'demo'
  /** The SELECTED interviewer for this run (resolved from the run's voice). */
  interviewer?: string
}

export const ASSERTIONS: Record<string, string> = {
  no_cutoffs: 'No cut-offs: pauses never end the turn early; the full answer is captured',
  full_delivery: 'Full question delivery: questions finish unless the candidate genuinely talks over them',
  one_question: 'One question per turn',
  memory: 'Memory respected: no re-asking known facts; no irrelevant relocation question',
  clarification: 'Clarification handled: rephrase / example, not a verbatim repeat or moving on',
  probe_before_penalty: 'Probe before penalising: an admitted gap / shallow answer gets a follow-up first',
  contradiction: 'Contradiction noticed and gently probed',
  graceful_close: 'Graceful close: wrap-up → "any questions for me?" → answer → sign-off',
  identity: 'Identity: only the selected interviewer\'s name for itself; the candidate addressed by their own name, never a persona name',
  closing_neutral: 'Closing is outcome-neutral and uses the candidate\'s own name',
  adaptive: 'Adaptive flow: questions build on what the candidate just said',
  completion_downstream: 'Completion fires downstream: completed, stage = completed, report generated',
  scoring_band: 'Scoring sanity: final score inside the persona\'s expected band',
  fail_loud: 'Fail loud: no engine errors (voice / STT / brain / report) during the run',
  harness_ok: 'Harness health: the simulated candidate itself worked (not an engine check)',
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 3)
function coverage(fed: string, got: string): number {
  const f = words(fed); if (!f.length) return 1
  const g = new Set(words(got)); return f.filter((w) => g.has(w)).length / f.length
}
function similarity(a: string, b: string): number {
  const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return 0
  let n = 0; for (const w of Array.from(A)) if (B.has(w)) n++
  return n / Math.max(A.size, B.size)
}
const clip = (s: unknown, n = 220) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)
const r = (id: string, status: Status, detail: string, extra: Partial<AssertionResult> = {}): AssertionResult => ({ id, label: ASSERTIONS[id], status, method: 'deterministic', detail, ...extra })

export function runAssertions(p: Persona, f: RunFacts): AssertionResult[] {
  const L = f.log
  const speaks = L.filter((e) => e.type === 'speak_start') as (Ev & { idx: number; text: string })[]
  const ends = L.filter((e) => e.type === 'speak_end') as (Ev & { idx: number; how: string })[]
  const feds = L.filter((e) => e.type === 'fed') as (Ev & { turn: number; intent: string; text: string })[]
  const out: AssertionResult[] = []

  // ── no_cutoffs ─────────────────────────────────────────────────────────
  {
    const fails: AssertionResult[] = []
    const answers = feds.filter((x) => x.intent === 'answer' || x.intent === 'interject')
    for (const a of answers) {
      const next = feds.find((x) => x.t > a.t && x.intent !== 'continue' && x.intent !== 'noise_echo')
      const until = next?.t ?? Infinity
      const got = L.filter((e) => e.type === 'captured' && e.t > a.t && e.t < until).map((e) => String(e.text)).join(' ')
      const cut = L.find((e) => e.type === 'resume_sim' && e.t > a.t && e.t < until && e.whileSpeaking)
      const dropped = L.find((e) => e.type === 'continuation_dropped' && e.t > a.t && e.t < until)
      const cov = coverage(a.text, got)
      if (dropped || cut || cov < 0.85) {
        fails.push(r('no_cutoffs', 'fail', dropped ? 'The candidate was still talking but the room had stopped listening — the rest of the answer was lost.' : cut ? 'The interviewer started its next line before the candidate had finished (the rest came in as a barge-in).' : `Only ${Math.round(cov * 100)}% of the answer was captured.`,
          { turn: a.turn, excerpt: `SAID: "${clip(a.text, 260)}" | CAPTURED: "${clip(got, 260)}"${dropped ? ` | LOST: "${clip(dropped.remaining)}"` : ''}` }))
      }
    }
    const paused = L.filter((e) => e.type === 'pause_sim').length
    out.push(fails[0] ?? r('no_cutoffs', answers.length ? 'pass' : 'skip', answers.length ? `${answers.length} answers fully captured${paused ? ` (${paused} with 1-3 s pauses)` : ''}.` : 'No answers were given.'))
    if (fails.length > 1) out[out.length - 1].detail += ` (+${fails.length - 1} more)`
  }

  // ── full_delivery ──────────────────────────────────────────────────────
  {
    let fail: AssertionResult | null = null
    for (const e of ends.filter((x) => x.how === 'stopped')) {
      const s = speaks.find((x) => x.idx === e.idx)!
      const barge = L.find((x) => x.type === 'barge_sim' && x.idx === e.idx) as (Ev & { kind: string }) | undefined
      if (!barge) { fail = r('full_delivery', 'fail', 'A line was cut off with no candidate speech at all (false trigger or race).', { excerpt: `CUT: "${clip(s?.text)}"` }); break }
      if (barge.kind === 'noise') {
        // Containment, not similarity: a re-delivery is prefixed ("Sorry, let me finish that.").
        const redelivered = speaks.find((x) => x.t > e.t && x.t < e.t + 30000 && coverage(s.text, x.text) >= 0.85)
        if (!redelivered) { fail = r('full_delivery', 'fail', 'A false barge-in (echo / noise) cut the question and it was never re-delivered.', { excerpt: `CUT: "${clip(s.text)}"` }); break }
      }
    }
    const overlap = L.find((x) => x.type === 'listen_start' && x.whileSpeaking)
    if (!fail && overlap) fail = r('full_delivery', 'fail', 'Listening started while the interviewer was still speaking.', { excerpt: clip(speaks.filter((x) => x.t < overlap.t).pop()?.text) })
    const noises = L.filter((x) => x.type === 'barge_sim' && x.kind === 'noise').length
    out.push(fail ?? r('full_delivery', 'pass', `${speaks.length} lines; ${ends.filter((x) => x.how === 'stopped').length} stopped, all by real candidate speech${noises ? ` (${noises} simulated noise/echo cut(s) re-delivered)` : ''}.`))
  }

  // ── one_question ───────────────────────────────────────────────────────
  {
    const bad = speaks.find((s) => (s.text.match(/\?/g) ?? []).length > 1 || oneQuestion(s.text).rest.length > 0)
    out.push(bad ? r('one_question', 'fail', 'An interviewer turn asked more than one question.', { excerpt: clip(bad.text, 300) }) : r('one_question', 'pass', `All ${speaks.length} interviewer lines ask at most one question.`))
  }

  // ── memory ─────────────────────────────────────────────────────────────
  {
    let fail: AssertionResult | null = null
    const cand = feds.filter((x) => x.intent !== 'noise_echo')
    const loc = p.profile.location
    const locSaidAt = loc ? cand.find((x) => x.text.toLowerCase().includes(loc.toLowerCase()))?.t : undefined
    const askLoc = /where are you (based|located|currently)|current(ly)? (based|located)|which city|your (current )?location/i
    if (locSaidAt) {
      const re = speaks.find((s) => s.t > locSaidAt && askLoc.test(s.text))
      if (re) fail = r('memory', 'fail', `Asked where the candidate is based after they said "${loc}".`, { excerpt: clip(re.text) })
      if (!fail && f.roleLocation && sameLocation(f.roleLocation, loc) === true) {
        // Relocation-specific wording only ("you're based in X" alone is the AI using the fact correctly).
        const RELOC = /\brelocat|\b(move|moving|shift|shifting) to\b|\bwilling to (work|be based|be) (in|from|out of)\b/i
        const reloc = speaks.find((s) => s.t > locSaidAt && RELOC.test(s.text) && /\?/.test(s.text))
        if (reloc) fail = r('memory', 'fail', `Asked about relocating although the candidate is already in ${loc} (role: ${f.roleLocation}).`, { excerpt: clip(reloc.text) })
      }
    }
    const noticeSaid = cand.find((x) => /notice/i.test(x.text) && /\d|immediate/i.test(x.text))?.t
    if (!fail && noticeSaid && !p.traits.contradict) {
      const re = speaks.find((s) => s.t > noticeSaid && /notice period/i.test(s.text) && /\?/.test(s.text))
      if (re) fail = r('memory', 'fail', 'Asked for the notice period again after the candidate stated it.', { excerpt: clip(re.text) })
    }
    out.push(fail ?? r('memory', locSaidAt || noticeSaid ? 'pass' : 'skip', locSaidAt || noticeSaid ? 'No known fact was re-asked; no irrelevant relocation question.' : 'The candidate never stated a checkable fact in this run.'))
  }

  // ── clarification (deterministic part; judged part added by the server) ─
  {
    const clar = feds.filter((x) => x.intent === 'clarify')
    let fail: AssertionResult | null = null
    for (const c of clar) {
      const before = speaks.filter((s) => s.t < c.t).pop()
      const after = speaks.find((s) => s.t > c.t)
      if (before && after && similarity(before.text, after.text) >= 0.9) { fail = r('clarification', 'fail', 'Repeated the question verbatim instead of rephrasing.', { turn: c.turn, excerpt: `ASKED: "${clip(before.text)}" | AFTER CLARIFY: "${clip(after.text)}"` }); break }
    }
    out.push(fail ?? r('clarification', clar.length ? 'pass' : 'skip', clar.length ? `${clar.length} clarification request(s); none answered with a verbatim repeat.` : 'No clarification was requested in this run.'))
  }

  // ── probe_before_penalty ───────────────────────────────────────────────
  {
    const qr = f.questionResponses
    const qidOf = (text: string) => qr.find((x) => coverage(text, String(x.candidateResponse ?? '')) >= 0.7)?.questionId
    const turnsOn = (qid?: string) => (qid ? qr.filter((x) => x.questionId === qid).length : 0)
    const gaps = feds.filter((x) => x.intent === 'answer' && admitsGap(x.text))
    let res: AssertionResult | null = null
    for (const g of gaps) {
      const qid = qidOf(g.text)
      if (!qid) { res = r('probe_before_penalty', 'fail', 'An admitted-gap answer was not recorded as a question response (moved on without evaluating).', { turn: g.turn, excerpt: clip(g.text) }); break }
      const idx = qr.findIndex((x) => x.questionId === qid && coverage(g.text, String(x.candidateResponse ?? '')) >= 0.7)
      const followed = qr.slice(idx + 1).some((x) => x.questionId === qid)
      if (!followed) { res = r('probe_before_penalty', 'fail', 'An admitted gap was scored and the interview moved on without a reframing follow-up.', { turn: g.turn, excerpt: clip(g.text) }); break }
    }
    if (!res && p.knowledge.default === 'shallow') {
      const qids = Array.from(new Set(qr.map((x) => x.questionId).filter(Boolean)))
      const probed = qids.filter((q) => turnsOn(q as string) >= 2).length
      if (qids.length && probed === 0) res = r('probe_before_penalty', 'fail', 'Shallow answers were scored without a single follow-up probe.', { excerpt: `${qids.length} questions, 0 probed` })
      else if (qids.length) res = r('probe_before_penalty', 'pass', `${probed}/${qids.length} questions were probed with a follow-up.`)
    }
    out.push(res ?? r('probe_before_penalty', gaps.length ? 'pass' : 'skip', gaps.length ? `${gaps.length} admitted gap(s), each followed by a reframing probe before moving on.` : 'No admitted gap or shallow pattern in this run.'))
  }

  // ── graceful_close ─────────────────────────────────────────────────────
  {
    const askIdx = speaks.findIndex((s) => s.text.includes(CLOSING_ASK))
    // Sign-off varies (dynamic closing): a thank-you that hands over to the hiring team, after the ask.
    const signoff = askIdx < 0 ? undefined : speaks.slice(askIdx + 1).find((s) => /\b(thanks|thank you)\b/i.test(s.text) && /hiring team/i.test(s.text))
    const candQ = feds.find((x) => x.intent === 'closing_question')
    let res: AssertionResult
    if (askIdx < 0) res = r('graceful_close', 'fail', 'The interviewer never asked "do you have any questions for me?".', { excerpt: clip(speaks.slice(-3).map((s) => s.text).join(' | '), 400) })
    else if (!signoff) res = r('graceful_close', 'fail', 'No sign-off line after the closing questions.', { excerpt: clip(speaks.slice(-3).map((s) => s.text).join(' | '), 400) })
    else if (candQ && !speaks.some((s) => s.t > candQ.t && s.t < signoff.t)) res = r('graceful_close', 'fail', 'The candidate\'s question was not answered before the sign-off.', { excerpt: `Q: "${clip(candQ.text)}"` })
    else res = r('graceful_close', 'pass', candQ ? 'Wrap-up, candidate question answered, sign-off.' : 'Wrap-up, questions invited, sign-off.')
    out.push(res)
  }

  // ── identity ───────────────────────────────────────────────────────────
  {
    const me = f.interviewer
    const cand = p.profile.name.split(' ')[0]
    if (!me) out.push(r('identity', 'skip', 'Run has no resolved interviewer.'))
    else {
      // Any OTHER persona name spoken at all (self-intro, address, anywhere) is a leak.
      const others = personaNames({ interviewer: me, candidate: cand }).filter((n) => n !== me && n.toLowerCase() !== cand.toLowerCase())
      const leak = speaks.find((s) => others.some((n) => new RegExp(`\\b${n}\\b`).test(s.text)))
      // Addressing the candidate by the interviewer's own name ("Thanks, Vikram").
      const selfAddr = speaks.find((s) => new RegExp(`\\b(thanks|thank you|hi|hello|okay|all set|got it|noted)\\b,?\\s+${me}\\b(?!['’]s)`, 'i').test(s.text))
      const intro = speaks.find((s) => new RegExp(`\\b(i'm|i am|this is|my name is)\\s+${me}\\b|\\b${me}\\s+here\\b`, 'i').test(s.text))
      const guarded = L.filter((e) => e.type === 'voice' && e.kind === 'identity_guard')
      const note = guarded.length ? ` Code backstop corrected ${guarded.length} line(s) before they were spoken: ${guarded.map((e) => clip(e.detail, 60)).join('; ')}.` : ' Backstop never had to correct a line.'
      out.push(leak ? r('identity', 'fail', `Another persona's name was spoken in a ${me} session.`, { excerpt: clip(leak.text) })
        : selfAddr ? r('identity', 'fail', `The candidate was addressed as "${me}" (the interviewer's name).`, { excerpt: clip(selfAddr.text) })
        : !intro ? r('identity', 'fail', `The interviewer never introduced itself as ${me}.`, { excerpt: clip(speaks[0]?.text) })
        : r('identity', 'pass', `Introduced as ${me}; no other persona name spoken; candidate never addressed as ${me}.${note}`))
    }
  }

  // ── closing_neutral ────────────────────────────────────────────────────
  {
    const cand = p.profile.name.split(' ')[0]
    const askIdx = speaks.findIndex((s) => s.text.includes(CLOSING_ASK))
    const wrap = askIdx > 0 ? speaks[askIdx - 1] : undefined
    const bye = askIdx < 0 ? undefined : speaks.slice(askIdx + 1).filter((s) => /\b(thanks|thank you)\b/i.test(s.text) && /hiring team/i.test(s.text)).pop()  // the final sign-off, not a Q&A answer
    const lines = [wrap, bye].filter(Boolean) as { text: string }[]
    const bad = lines.find((l) => !closingIsNeutral(l.text) || !l.text.includes(cand))
    out.push(!lines.length ? r('closing_neutral', 'skip', 'No closing reached.')
      : bad ? r('closing_neutral', 'fail', !closingIsNeutral(bad.text) ? 'The closing used outcome / judgement language.' : `The closing did not address the candidate as ${cand}.`, { excerpt: clip(bad.text, 300) })
      : r('closing_neutral', 'pass', `Neutral, by name: "${clip(lines.map((l) => l.text).join(' … '), 260)}"`))
  }

  // ── completion_downstream ──────────────────────────────────────────────
  {
    const probs: string[] = []
    if (f.interview.status !== 'completed') probs.push(`interview status is "${f.interview.status}"`)
    if (f.mode !== 'demo' && f.candidateStatus !== 'completed') probs.push(`candidate stage is "${f.candidateStatus}"`)
    if (!f.report) probs.push(`no report (reportStatus ${f.interview.reportStatus ?? 'null'}${f.interview.reportError ? `: ${clip(f.interview.reportError, 120)}` : ''})`)
    out.push(probs.length ? r('completion_downstream', 'fail', `Downstream incomplete: ${probs.join('; ')}.`) : r('completion_downstream', 'pass', f.mode === 'demo' ? 'Demo completed and its report was generated.' : 'Completed, stage moved to Completed, report generated.'))
  }

  // ── scoring_band ───────────────────────────────────────────────────────
  {
    const [lo, hi] = p.expect.scoreBand
    const s = f.report?.overallScore
    out.push(s == null ? r('scoring_band', 'skip', 'No report score to check.')
      : s < lo ? r('scoring_band', 'fail', `HARSHNESS regression: scored ${s}, expected ${lo}-${hi} for "${p.name}".`)
      : s > hi ? r('scoring_band', 'fail', `INFLATION regression: scored ${s}, expected ${lo}-${hi} for "${p.name}".`)
      : r('scoring_band', 'pass', `Scored ${s} (expected ${lo}-${hi}).`))
  }

  // ── fail_loud ──────────────────────────────────────────────────────────
  {
    const engineVoice = L.filter((e) => e.type === 'voice' && ['gave_up', 'blocked', 'stt_error', 'brain_unavailable', 'reconnecting'].includes(String(e.kind)))
    const errs = L.filter((e) => e.type === 'console_error' || e.type === 'page_error')
    const items = [...engineVoice.map((e) => `voice:${e.kind}${e.detail ? `(${clip(e.detail, 80)})` : ''}`), ...errs.map((e) => clip(e.text, 140))]
    if (f.interview.reportError) items.push(`report: ${clip(f.interview.reportError, 140)}`)
    out.push(items.length ? r('fail_loud', 'fail', `${items.length} engine error(s) surfaced during the run.`, { excerpt: items.slice(0, 6).join(' | ') }) : r('fail_loud', 'pass', 'No engine errors.'))
  }

  // ── harness_ok ─────────────────────────────────────────────────────────
  {
    const h = L.filter((e) => e.type === 'harness_error')
    out.push(h.length ? r('harness_ok', 'fail', 'The simulated candidate failed (test infrastructure, not the interviewer).', { excerpt: h.slice(0, 3).map((e) => clip(e.detail, 160)).join(' | ') }) : r('harness_ok', 'pass', `${feds.length} candidate turns simulated.`))
  }

  if (!p.traits.contradict) out.push(r('contradiction', 'skip', 'Not a contradiction persona.'))
  return out
}

/** The spoken conversation (from the log) for the LLM judge. */
export function spokenTranscript(log: Ev[]): string {
  return log.filter((e) => e.type === 'speak_start' || e.type === 'fed' || e.type === 'captured').map((e) =>
    e.type === 'speak_start' ? `INTERVIEWER: ${e.text}` : e.type === 'fed' ? `CANDIDATE (${e.intent}): ${e.text}` : `   [room captured: ${clip(e.text, 160)}]`).join('\n').slice(-24000)
}
