// ── Interview (Stage 3) captured-data notice ───────────────────────────────
// Facts the candidate agrees to; each must stay true to the code:
//   • video is peer-to-peer (WebRTC, DTLS-SRTP) and is NEVER recorded or stored
//   • audio is recorded in short segments and stored AES-256-GCM encrypted
//   • speech is transcribed live by ElevenLabs; the recorded candidate audio is
//     checked by ElevenLabs for a second voice
//   • Anthropic drafts notes/suggestions for the INTERVIEWER; a person decides
//   • one check-in still photo, encrypted; compared BY A PERSON with the earlier
//     stage's photo — there is no automated face matching
//   • camera checks run in the browser; only event metadata is sent
//   • media deleted after mediaRetentionDays, transcript after transcriptRetentionDays
//   • a relay (Twilio) may carry the encrypted video when a direct connection fails
// Change components/live/LiveNotice.tsx and bump this when any of that changes.
export const LIVE_NOTICE_VERSION = '2026-12-14.1'
