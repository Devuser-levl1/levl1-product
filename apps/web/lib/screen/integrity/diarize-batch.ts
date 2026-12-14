import { analyzeDiarization, type ScribeBatchWord, type SecondVoiceSegment } from './diarization'
import { sttBatchModel } from '@/lib/screen/interview/voice-config'
import { recordCost } from '@/lib/costs/meter'

// ── Second-voice check on recorded audio (server-only) ─────────────────────
// One ElevenLabs batch call with diarization + our second-voice analysis. Used
// by the Screen post-interview check and, per short segment, by the live
// human-led interview. Metered to `subjectId`. Review-only, never auto-fails.

export type DiarizeResult = { ok: true; segments: SecondVoiceSegment[] } | { ok: false; error: 'stt_unconfigured' | 'diarize_failed'; status: number }

export async function diarizeAudio(buf: ArrayBuffer, contentType: string | null, subjectId: string): Promise<DiarizeResult> {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) return { ok: false, error: 'stt_unconfigured', status: 503 }
  const batchModel = sttBatchModel()   // throws loudly on a malformed value
  const form = new FormData()
  form.append('file', new Blob([buf], { type: contentType || 'audio/webm' }), 'interview.webm')
  form.append('model_id', batchModel)   // ELEVENLABS_STT_BATCH_MODEL (default scribe_v3)
  form.append('diarize', 'true')
  form.append('timestamps_granularity', 'word')
  const lang = process.env.SCRIBE_BATCH_LANGUAGE
  if (lang) form.append('language_code', lang)

  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: form })
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300)
    // Loud: a rejected model must be visible, never silently swapped.
    console.error(JSON.stringify({ evt: /model/i.test(detail) ? 'stt_model_rejected' : 'stt_batch_error', status: res.status, model: batchModel, interviewId: subjectId, detail }))
    return { ok: false, error: 'diarize_failed', status: res.status }
  }
  const data = (await res.json()) as { words?: ScribeBatchWord[]; audio_duration_secs?: number }
  // Billed on audio length. If the response omits it, the last word's end is a
  // floor (trailing silence is missed) and is marked as such.
  const secs = Number(data.audio_duration_secs) || 0
  recordCost('second_voice_check', [{
    provider: 'elevenlabs', model: batchModel, metric: 'stt_batch_seconds',
    quantity: secs || Math.max(0, ...(data.words ?? []).map((w) => Number(w.end) || 0)), quality: secs ? 'measured' : 'lower_bound',
  }], { subjectId })
  return {
    ok: true,
    segments: analyzeDiarization(data.words ?? [], {
      minWords: Number(process.env.FRAUD_DIARIZE_MIN_WORDS) || undefined,
      minDurationSec: Number(process.env.FRAUD_DIARIZE_MIN_SEC) || undefined,
    }),
  }
}
