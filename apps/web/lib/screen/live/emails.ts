import { screenEmailLogoHtml } from '@/lib/screen/brand/email-logo'
import { buildIcs, icsAttachment } from '@/lib/screen/scheduling/ics'
import { formatSlot } from '@/lib/screen/scheduling/slots'
import { SLOT_CONFIG } from '@/lib/screen/scheduling/config'
import { dispatchNotification, senderFor } from '@/lib/screen/notifications/notify'
import { esc } from '@/lib/screen/solve/email'
import { PRODUCTS } from '@/config/site'

// ── Interview (Stage 3) emails ─────────────────────────────────────────────
// Candidate and interviewers each get their own link + a calendar invite (.ics,
// same UID per interview so a reschedule updates the entry). Every value is escaped.

export type LiveMailKind = 'invite' | 'reschedule' | 'cancel' | 'resend' | 'reminder'
export interface LiveMail {
  kind: LiveMailKind
  to: { name: string; email: string; role: 'candidate' | 'interviewer' }
  liveId: string; sequence: number
  candidateName: string; positionTitle: string; company: string; orgName: string
  agency: { name: string } | null
  interviewers: string[]
  start: Date; minutes: number
  url: string
  lead?: string           // reminder: "in 15 minutes"
}

const first = (n: string) => n.trim().split(/\s+/)[0] || n

export async function sendLiveEmail(m: LiveMail): Promise<boolean> {
  const when = `${formatSlot(m.start)} (${SLOT_CONFIG.timezone})`
  const cand = m.to.role === 'candidate'
  const what = cand ? `Interview for ${m.positionTitle}` : `Interview: ${m.candidateName} for ${m.positionTitle}`
  const subject = {
    invite: `${what}, ${when}`, reschedule: `New time: ${what}, ${when}`, cancel: `Cancelled: ${what}`,
    resend: `Your new link: ${what}`, reminder: `Reminder: ${what} ${m.lead ?? 'soon'}`,
  }[m.kind]
  const ics = buildIcs({
    uid: `live-${m.liveId}-${m.to.role}@levl1`, sequence: m.sequence, method: m.kind === 'cancel' ? 'CANCEL' : 'REQUEST',
    start: m.start, end: new Date(m.start.getTime() + m.minutes * 60_000), title: what,
    description: `${m.minutes}-minute video interview. Join: ${m.url}`, location: m.url, organizerName: m.orgName, attendeeEmail: m.to.email,
  })
  const r = await dispatchNotification({
    kind: m.kind === 'resend' ? 'invite' : m.kind, to: { email: m.to.email }, subject, html: html(m, when), from: senderFor(m.agency),
    ...(m.kind === 'reminder' ? {} : { attachments: [icsAttachment(ics, 'interview.ics')] }),
  })
  return r.some((x) => x.ok)
}

function html(m: LiveMail, when: string): string {
  const cand = m.to.role === 'candidate'
  const u = esc(m.url)
  const heading = {
    invite: cand ? `Hi ${esc(first(m.to.name))}, your interview is booked` : `You're interviewing ${esc(m.candidateName)}`,
    reschedule: 'The interview has a new time', cancel: 'This interview has been cancelled',
    resend: 'Here is your new link', reminder: `Your interview is ${esc(m.lead ?? 'soon')}`,
  }[m.kind]
  const li = (x: string) => `<li>${x}</li>`
  const prep = cand
    ? [
        `You'll talk with ${esc(m.interviewers.join(', ') || 'the hiring team')} by video. A person runs the interview and makes every decision.`,
        'Join from a laptop with a camera and microphone, in Chrome, Edge or Safari. There is nothing to install.',
        'You may be asked to write code or sketch a design on a shared screen. Thinking out loud helps.',
        'Open the link 5 minutes early to check your camera and read what is recorded and why.',
      ]
    : [
        'Your link opens the room, the candidate\'s résumé and questions prepared from it.',
        'A private AI panel suggests follow-ups, keeps notes and tracks what is still uncovered. The candidate never sees it.',
        'Afterwards the same link opens your scorecard.',
      ]
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FBFAF7;font-family:Inter,system-ui,sans-serif">
<div style="max-width:560px;margin:32px auto;background:#ffffff;border-radius:8px;border:1px solid #E7E4DE;overflow:hidden">
  <div style="background:#4F46E5;padding:22px 28px">${screenEmailLogoHtml({ onDark: true, height: 34 })}
    <div style="font-size:13px;color:rgba(255,255,255,0.85);margin-top:10px">${esc(m.orgName)} &middot; ${esc(PRODUCTS.liveInterview.name)}</div></div>
  <div style="padding:28px">
    <h2 style="margin:0 0 14px;font-size:19px;font-weight:600;color:#111114">${heading}</h2>
    <div style="background:#FBFAF7;border:1px solid #E7E4DE;border-radius:6px;padding:14px 16px;margin:0 0 18px">
      <div style="font-size:15px;font-weight:600;color:#111114">${esc(m.positionTitle)} at ${esc(m.company)}</div>
      <div style="font-size:14px;color:#3F3F46;margin-top:4px;${m.kind === 'cancel' ? 'text-decoration:line-through' : ''}">${esc(when)} &middot; ${m.minutes} minutes</div>
    </div>
    ${m.kind === 'cancel' ? '<p style="color:#3F3F46;font-size:14px;line-height:1.6;margin:0">No action is needed.</p>' : `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px"><tr><td style="background:#4F46E5;border-radius:6px"><a href="${u}" target="_blank" style="display:inline-block;padding:12px 22px;color:#ffffff;font-weight:600;font-size:14px;text-decoration:none">Open your interview link</a></td></tr></table>
    <p style="margin:0 0 18px;font-size:12px;color:#6B6B73;line-height:1.5">Or open: <a href="${u}" style="color:#4338CA;word-break:break-all">${u}</a></p>
    ${m.kind === 'resend' ? '<p style="color:#3F3F46;font-size:14px;line-height:1.6;margin:0 0 14px">Earlier links no longer work.</p>' : ''}
    <ul style="color:#3F3F46;font-size:14px;line-height:1.65;margin:0 0 16px;padding-left:18px">${prep.map(li).join('')}</ul>
    <p style="font-size:12px;color:#6B6B73;margin:0">This link is personal to you. Please don't forward it.${cand ? " If the time doesn't work, open the link and ask for another." : ''}</p>`}
  </div>
</div></body></html>`
}
