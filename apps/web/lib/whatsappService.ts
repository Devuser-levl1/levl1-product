/**
 * WhatsApp messaging via Twilio.
 *
 * The Twilio client is created lazily so that importing this module never
 * throws when credentials are absent (e.g. local dev / preview). Every send
 * is best-effort and swallows errors — a WhatsApp failure must never block
 * the email invite or the scheduling flow.
 *
 * Required env vars:
 *   TWILIO_ACCOUNT_SID
 *   TWILIO_AUTH_TOKEN
 *   TWILIO_WHATSAPP_NUMBER  (e.g. "whatsapp:+14155238886" — Twilio sandbox)
 */
import { PRODUCTION_INTERVIEW_MINUTES } from '@/lib/screen/session/duration'
import twilio from 'twilio'
import { hasCostScope, recordCost } from '@/lib/costs/meter'

type TwilioClient = ReturnType<typeof twilio>

let cachedClient: TwilioClient | null = null

function getClient(): TwilioClient | null {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  if (!sid || !token) {
    console.warn('[whatsapp] Twilio credentials not configured — skipping WhatsApp send')
    return null
  }
  if (!cachedClient) cachedClient = twilio(sid, token)
  return cachedClient
}

const FROM = process.env.TWILIO_WHATSAPP_NUMBER || 'whatsapp:+14155238886'

/** Normalise an Indian phone number to Twilio's `whatsapp:+<E164>` format. */
export function formatPhone(phone: string): string {
  const cleaned = phone.replace(/\D/g, '')
  const withCountry = cleaned.startsWith('91') ? cleaned : `91${cleaned}`
  return `whatsapp:+${withCountry}`
}

// Invite / confirmation / reminder are Screen's. sendWhatsAppText is also used by
// Hire, so without a cost scope it counts as 'other' (vendor total only).
const meterMessage = (shared = false) => recordCost('whatsapp', [{ provider: 'twilio', metric: 'whatsapp_messages', quantity: 1 }], shared && !hasCostScope() ? { stage: 'other' } : undefined)

async function send(to: string, body: string, kind: string) {
  const client = getClient()
  if (!client) return
  try {
    await client.messages.create({ from: FROM, to: formatPhone(to), body })
    meterMessage()
    console.log(`[whatsapp] ${kind} sent to:`, to)
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error(`[whatsapp] ${kind} failed:`, msg)
    // Swallow — non-blocking by design.
  }
}

/**
 * Send a plain WhatsApp text and REPORT the result (unlike the fire-and-forget
 * notification helpers) — used by the inbox reply flow. Returns ok:false with a
 * reason when Twilio isn't configured or the send fails, so the caller can tell
 * the recruiter instead of silently dropping the reply.
 */
export async function sendWhatsAppText(to: string, body: string): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const client = getClient()
  if (!client) return { ok: false, error: 'WhatsApp (Twilio) is not configured.' }
  try {
    const res = await client.messages.create({ from: FROM, to: formatPhone(to), body })
    meterMessage(true)
    return { ok: true, sid: res.sid }
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message : 'WhatsApp send failed' }
  }
}

export async function sendWhatsAppInvite({
  candidateName,
  candidatePhone,
  positionTitle,
  company,
  agencyName,
  availableSlots,
  schedulingUrl,
}: {
  candidateName: string
  candidatePhone: string
  positionTitle: string
  company: string
  agencyName: string
  availableSlots: { label: string; value: string }[]
  schedulingUrl: string
}) {
  if (!candidatePhone) {
    console.warn('[whatsapp] No phone number for candidate, skipping WhatsApp invite')
    return
  }

  const slotsList = availableSlots
    .slice(0, 5)
    .map((slot, i) => `${i + 1}. ${slot.label}`)
    .join('\n')

  const message = `Hi ${candidateName},

You've been invited to interview for *${positionTitle}* at *${company}* by ${agencyName}.

*Please note:* This is an L1 technical interview conducted by an *AI interviewer* (not a human). It takes about ${PRODUCTION_INTERVIEW_MINUTES} minutes, covers *technical and behavioral* questions, and your responses will be *recorded and evaluated*.

You'll be asked to confirm your consent on the scheduling page before picking a time. Open it here: ${schedulingUrl}

You can also reply with a number to request a slot:

${slotsList}`

  await send(candidatePhone, message, 'Invite')
}

export async function sendWhatsAppConfirmation({
  candidateName,
  candidatePhone,
  positionTitle,
  scheduledAt,
  interviewUrl,
}: {
  candidateName: string
  candidatePhone: string
  positionTitle: string
  scheduledAt: Date
  interviewUrl: string
}) {
  if (!candidatePhone) return

  const dateStr = scheduledAt.toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata',
  })
  const timeStr = scheduledAt.toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
  })

  const message = `*Interview confirmed*

Hi ${candidateName}, your interview for *${positionTitle}* is confirmed.

*Date:* ${dateStr}
*Time:* ${timeStr} IST
*Duration:* ${PRODUCTION_INTERVIEW_MINUTES} minutes

Join here when it's time:
${interviewUrl}

Good luck.`

  await send(candidatePhone, message, 'Confirmation')
}

export async function sendWhatsAppReminder({
  candidateName,
  candidatePhone,
  positionTitle,
  scheduledAt,
  interviewUrl,
  label,
}: {
  candidateName: string
  candidatePhone: string
  positionTitle: string
  scheduledAt: Date
  interviewUrl: string
  label: string // '24 hours' or '15 minutes'
}) {
  if (!candidatePhone) return

  const timeStr = scheduledAt.toLocaleTimeString('en-IN', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
  })

  const message = `*Interview reminder*

Hi ${candidateName}! Your interview for *${positionTitle}* is in *${label}* at ${timeStr} IST.

Join here:
${interviewUrl}

Find a quiet place and make sure your mic is working. Good luck.`

  await send(candidatePhone, message, 'Reminder')
}
