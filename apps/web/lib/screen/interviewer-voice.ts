import { VOICE_OPTIONS, normalizeVoiceKey, type VoiceOption } from '@/lib/voiceOptions'
import { DEFAULT_INTERVIEWER_NAME } from '@/lib/screen/interviewer'

// ── Which voice (and name) the interviewer uses for an interview (Screen) ──
// Precedence: position override → account default (Agency.voiceAccent) →
// env ELEVENLABS_VOICE_ID (applied server-side by generate-speech) → baked
// Ananya default. The interviewer introduces herself/himself with the name that
// matches the voice, so a male voice never says "I'm Ananya".
//
// Legacy note: until now the New Position flow saved 'american' on every
// position even when "Use account default" was chosen, so a stored 'american'
// on a position is treated as "no override" (it was the account default).

/** A known voice key — current OR legacy (american / indian / british). */
export function isVoiceKey(v: unknown): v is string {
  return typeof v === 'string' && normalizeVoiceKey(v) !== null
}

export interface ResolvedVoice {
  key: string | null        // null → let the server use ELEVENLABS_VOICE_ID / baked default
  name: string              // spoken + displayed interviewer name
}

/**
 * The name for an EXACT voice key as generate-speech plays it (legacy keys
 * mapped; no key → the default voice). For flows that pass the key straight to
 * TTS (Solve defense), so the spoken voice and the spoken name always match.
 */
export function interviewerNameForVoiceKey(key: unknown): string {
  const k = typeof key === 'string' ? normalizeVoiceKey(key) : null
  return (k && VOICE_OPTIONS.find((o) => o.key === k)?.interviewerName) || DEFAULT_INTERVIEWER_NAME
}

export function resolveInterviewerVoice(positionVoice: unknown, agencyVoice: unknown): ResolvedVoice {
  // Legacy rule kept: a position's stored 'american' was the old "use account default".
  const pos = isVoiceKey(positionVoice) && positionVoice !== 'american' ? normalizeVoiceKey(positionVoice) : null
  const key = pos ?? (isVoiceKey(agencyVoice) ? normalizeVoiceKey(agencyVoice) : null)
  const opt: VoiceOption | undefined = key ? VOICE_OPTIONS.find((o) => o.key === key) : undefined
  return { key, name: opt?.interviewerName ?? DEFAULT_INTERVIEWER_NAME }
}
