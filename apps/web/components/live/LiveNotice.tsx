'use client'

// ── What a human-led interview captures ────────────────────────────────────
// Every line must stay true to lib/screen/live/notice.ts (facts + code). Change
// the wording there and here together and bump LIVE_NOTICE_VERSION.

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`

export function LiveNotice({ orgName, interviewers, mediaRetentionDays, transcriptRetentionDays }: { orgName: string; interviewers: string[]; mediaRetentionDays: number; transcriptRetentionDays: number }) {
  const who = interviewers.length ? interviewers.join(', ') : `${orgName}'s interviewer`
  const rows = [
    { what: 'Video call', detail: `You and ${who} see and hear each other live. The video is encrypted and is not recorded.`, why: 'So you can have a normal conversation.' },
    { what: 'Audio recording and transcript', detail: 'The conversation is recorded as audio and written down as text.', why: `So ${orgName} can judge what you actually said, not what someone remembers.` },
    { what: 'AI assistant for the interviewer', detail: 'An AI reads the transcript and your résumé to suggest questions and take notes for the interviewer. It never speaks to you.', why: 'The interviewer asks the questions and makes every decision.' },
    { what: 'Check-in photo', detail: 'One still photo when you check in. A person may compare it with the photo from an earlier stage. There is no automated face matching.', why: 'To confirm the same person takes every stage.' },
    { what: 'Camera and window checks', detail: 'Your browser notes things like “no face visible”, “more than one person”, a second voice, or switching windows. Only these notes are sent, never video.', why: 'A person reviews them. They never reject you automatically.' },
  ]
  return (
    <div style={{ textAlign: 'left', fontSize: 13, lineHeight: 1.55, color: 'var(--lv-text-body)' }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--lv-text)', marginBottom: 4 }}>What this interview captures, and why</div>
      <dl style={{ margin: 0 }}>
        {rows.map((r) => (
          <div key={r.what} style={{ padding: '9px 0', borderBottom: '1px solid var(--lv-border)' }}>
            <dt style={{ fontWeight: 600, color: 'var(--lv-text)' }}>{r.what}</dt>
            <dd style={{ margin: '2px 0 0' }}>{r.detail} <span style={{ color: 'var(--lv-text-muted)' }}>{r.why}</span></dd>
          </div>
        ))}
      </dl>
      <ul style={{ margin: '10px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
        <li><strong>Storage:</strong> encrypted. Only {orgName}&apos;s hiring team and your interviewers can open it. Audio and photo are deleted after {plural(mediaRetentionDays)}, the transcript after {plural(transcriptRetentionDays)}.</li>
        <li><strong>Who processes it:</strong> Levl1, for {orgName}, using ElevenLabs (speech to text) and Anthropic (the interviewer&apos;s assistant). If your network blocks a direct call, the encrypted video may pass through a relay run by Twilio. It is never sold.</li>
        <li><strong>Your choice:</strong> you can withdraw your consent at any time with one button. The interview stops, and the recording and photo are deleted.</li>
      </ul>
    </div>
  )
}
