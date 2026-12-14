// ── What we meter and who bills it (pure, no prices) ───────────────────────
// Prices are NEVER in code and never fetched: they are entered by hand in the
// admin console (CostRate). `url` is only a link for checking a price.

export type Driver = 'voice' | 'stt' | 'llm' | 'other'
export const DRIVER_LABEL: Record<Driver, string> = { voice: 'Interviewer voice', stt: 'Transcription', llm: 'AI model', other: 'Other' }

export const METRICS = {
  tts_chars:              { label: 'Characters spoken', driver: 'voice', per: 1000, unit: '1,000 characters', raw: 'characters' },
  stt_live_seconds:       { label: 'Live transcription', driver: 'stt', per: 3600, unit: 'hour of audio', raw: 'seconds' },
  stt_batch_seconds:      { label: 'Second-voice check (batch transcription)', driver: 'stt', per: 3600, unit: 'hour of audio', raw: 'seconds' },
  llm_input_tokens:       { label: 'Input tokens', driver: 'llm', per: 1_000_000, unit: '1M tokens', raw: 'tokens' },
  llm_output_tokens:      { label: 'Output tokens', driver: 'llm', per: 1_000_000, unit: '1M tokens', raw: 'tokens' },
  llm_cache_write_tokens: { label: 'Cache write tokens', driver: 'llm', per: 1_000_000, unit: '1M tokens', raw: 'tokens' },
  llm_cache_read_tokens:  { label: 'Cache read tokens', driver: 'llm', per: 1_000_000, unit: '1M tokens', raw: 'tokens' },
  code_runs:              { label: 'Code runs', driver: 'other', per: 1, unit: 'run', raw: 'runs' },
  whatsapp_messages:      { label: 'WhatsApp messages', driver: 'other', per: 1, unit: 'message', raw: 'messages' },
  relay_gb:               { label: 'Video relay', driver: 'other', per: 1, unit: 'GB relayed', raw: 'GB' },
} as const satisfies Record<string, { label: string; driver: Driver; per: number; unit: string; raw: string }>

export type CostMetric = keyof typeof METRICS
export const isMetric = (v: unknown): v is CostMetric => typeof v === 'string' && Object.prototype.hasOwnProperty.call(METRICS, v)

export const PROVIDERS = {
  elevenlabs: { name: 'ElevenLabs', url: 'https://elevenlabs.io/pricing/api' },
  anthropic:  { name: 'Anthropic (Claude)', url: 'https://claude.com/pricing#api' },
  judge0:     { name: 'Judge0 (code runs)', url: 'https://rapidapi.com/judge0-official/api/judge0-ce/pricing' },
  twilio:     { name: 'Twilio (WhatsApp, video relay)', url: 'https://www.twilio.com/en-us/whatsapp/pricing' },
} as const
export type Provider = keyof typeof PROVIDERS
export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && Object.prototype.hasOwnProperty.call(PROVIDERS, v)

/** Which call used it — for the "where does it go" breakdown. */
export const PURPOSE_LABEL: Record<string, string> = {
  interviewer_voice: 'Interviewer speaking', voice_warmup: 'Voice warm-up', voice_preview: 'Voice previews',
  live_transcription: 'Live transcription', second_voice_check: 'Second-voice check',
  evaluate: 'Judging each answer live', warmup: 'Greeting', logistics: 'Logistics', logistics_extract: 'Logistics summary',
  hint: 'Hints when stuck', closing: 'Closing questions', report: 'Final report', work_sample_score: 'Work-sample scoring',
  integrity_answer: 'AI-assistance check', resume_parse: 'Résumé parsing', resume_ocr: 'Reading scanned résumés (OCR)', candidate_summary: 'Candidate summary', position_summary: 'Position summary',
  question_set: 'Question set', more_questions: 'Extra questions', jd_parse: 'Job description parsing', jd_generate: 'Job description writing',
  concept_rubric: 'Concept rubric', calibration: 'Rubric & task drafting', task_generate: 'Work-sample task', api_question_set: 'Question set (API)',
  code_run: 'Code runs', solve_defense: 'Solve defense', solve_report: 'Solve verdict', solve_assistant: 'Solve AI assistant',
  solve_fluency: 'Solve AI-use scoring', solve_provenance: 'Solve code-origin check', harness: 'Test harness',
  live_brief: 'Interview: résumé questions', live_assist: 'Interview: live suggestions and notes', live_suggest: 'Interview: question on request', live_draft: 'Interview: scorecard draft', video_relay: 'Interview: video relay', whatsapp: 'WhatsApp messages',
}
