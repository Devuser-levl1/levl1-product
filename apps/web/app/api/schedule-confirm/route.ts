import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { effectiveInterviewMinutes } from '@/lib/screen/session/duration'
import { sendEmail, confirmationEmailHtml } from '@/lib/emailService'
import { appUrl } from '@/lib/screen/app-url'
import { withKey } from '@/lib/screen/recovery/server'
import { recruiterAccess } from '@/lib/screen/recruiter/access'

export async function POST(req: NextRequest) {
  try {
    // Recruiter action (SchedulingAgent): signed-in editor, own agency's candidates only.
    const access = recruiterAccess(req, { edit: true })
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
    const body = await req.json()
    const { candidateId, slotId, scheduledAt } = body  // client-sent duration ignored — the server owns the session length

    if (!candidateId || !scheduledAt) {
      return NextResponse.json({ error: 'candidateId and scheduledAt required' }, { status: 400 })
    }

    const scheduledDate = new Date(scheduledAt)

    // Load candidate + position
    const candidate = await prisma.candidate.findFirst({
      where: { id: String(candidateId), position: { agencyId: access.session.agencyId } },
      include: { position: { include: { agency: true } } },
    })
    if (!candidate) return NextResponse.json({ error: 'Candidate not found' }, { status: 404 })

    // Update or create Interview record with scheduledAt
    let interview = await prisma.interview.findFirst({ where: { candidateId } })
    if (interview) {
      interview = await prisma.interview.update({
        where: { id: interview.id },
        data: { scheduledAt: scheduledDate, status: 'scheduled' },
      })
    } else {
      interview = await prisma.interview.create({
        data: {
          candidateId,
          positionId: candidate.positionId,
          scheduledAt: scheduledDate,
          status: 'scheduled',
          duration: effectiveInterviewMinutes(candidate.position),
        },
      })
    }

    // Mark slot as booked if slotId provided
    // Scoped to the candidate's own position, so a slot id from another agency
    // (or another position) is never touched.
    if (slotId) {
      await prisma.interviewSlot.updateMany({
        where: { id: String(slotId), positionId: candidate.positionId },
        data: { isBooked: true, candidateId: candidate.id },
      }).catch(() => {}) // non-critical
    }

    // Update candidate status
    await prisma.candidate.update({
      where: { id: candidateId },
      data: { status: 'scheduled', scheduledAt: scheduledDate },
    })

    // Schedule reminder emails (store in DB for later processing)
    const reminderTime = new Date(scheduledDate.getTime() - 60 * 60 * 1000) // 1 hour before
    await prisma.scheduledEmail.create({
      data: {
        to: candidate.email,
        subject: `Reminder: Your interview in 1 hour — ${candidate.position.title}`,
        type: 'reminder',
        scheduledAt: reminderTime,
        candidateId,
        agencyId: candidate.position.agencyId ?? '',
        metadata: { interviewId: interview.id },
      },
    }).catch(() => {}) // non-critical

    // Send confirmation email
    const baseUrl = appUrl()
    // The interview room is /interview/{id} (same link the self-booked
    // confirmation sends). /candidate/interview/* expects a one-time TOKEN, so
    // the interview id there was an "invalid link" for every candidate.
    const interviewUrl = withKey(`${baseUrl}/interview/${interview.id}`, interview.inviteKey)

    await sendEmail({
      to: candidate.email,
      subject: `Interview Confirmed — ${candidate.position.title} at ${candidate.position.company}`,
      html: confirmationEmailHtml({
        candidateName: candidate.name,
        positionTitle: candidate.position.title,
        company: candidate.position.company,
        scheduledAt: scheduledDate,
        duration: effectiveInterviewMinutes(candidate.position),
        interviewUrl,
      }),
    }).catch((err) => {
      console.warn('[schedule-confirm] Email send failed (non-fatal):', err.message)
    })

    return NextResponse.json({
      success: true,
      interviewId: interview.id,
      scheduledAt: scheduledDate.toISOString(),
      message: 'Interview scheduled and confirmation email sent',
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Scheduling failed'
    console.error('[schedule-confirm] error:', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
