import { DEFAULT_VOICE_KEY, getInterviewerName } from '@/lib/voiceOptions'

// ── Interviewer identity defaults (Screen-scoped) ──────────────────────────
// The interviewer for a SESSION is resolved once from the selected voice
// (position override → account default; lib/screen/interviewer-voice.ts) and
// carried as SessionIdentity (lib/screen/session/identity.ts). This file only
// holds the DEFAULT — used when nothing was selected — and it is derived from
// the default voice option, so there is no separate name literal to drift.
//
// There is deliberately no exported `INTERVIEWER_NAME` constant any more: a
// global name read at render/prompt time is what leaked "Ananya" into a
// Vikram session (UI panel, brain prompt, and the candidate-name slot).

/** The interviewer name when no voice is selected. Env-overridable for white-label. */
export const DEFAULT_INTERVIEWER_NAME =
  process.env.NEXT_PUBLIC_INTERVIEWER_NAME?.trim() || getInterviewerName(DEFAULT_VOICE_KEY)

/**
 * Default ElevenLabs voice ID (female). The server env ELEVENLABS_VOICE_ID
 * (or a per-request voiceId / voiceAccent) overrides this; this is the
 * baked-in fallback so the female voice is active with no env set.
 */
export const DEFAULT_INTERVIEWER_VOICE_ID = 'f0JpDwzbGK384Dd1WH2s'
