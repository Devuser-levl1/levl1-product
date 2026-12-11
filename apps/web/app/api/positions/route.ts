import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSessionFromRequest } from '@/lib/auth'
import { recruiterAccess } from '@/lib/screen/recruiter/access'
import { agencyClient, clientRequired } from '@/lib/screen/clients/scope'
import { PRODUCTION_INTERVIEW_MINUTES, effectiveInterviewMinutes } from '@/lib/screen/session/duration'
import { sanitizeMustHaves } from '@/lib/screen/recruiter/must-haves'
import { sanitizeLogisticsConfig } from '@/lib/screen/logistics/config'
import { sanitizeSelectionRequest } from '@/lib/screen/rubrics/types'
import { buildSelection } from '@/lib/screen/rubrics/store'
import { formatExperience, sanitizeConceptRubric, sanitizeExperience, sanitizeKnockouts, sanitizeMix, sanitizeContactEmails } from '@/lib/screen/position-config'
import { isInterviewMode } from '@/lib/screen/workspace/modes'
import { sanitizeTask } from '@/lib/screen/workspace/task'
import { startGeneration } from '@/lib/screen/calibration/store'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    // Agency-scoped and session-required: positions carry recruiter-only data
    // (logistics comp band). Unauthenticated callers used to get every agency's.
    const session = getSessionFromRequest(req)
    if (!session) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 })
    const positions = await prisma.position.findMany({
      where: { agencyId: session.agencyId },
      include: {
        questionSet: true,
        candidates: { select: { id: true, status: true, score: true } },
        _count: { select: { interviews: true } },
      },
      orderBy: { createdAt: 'desc' },
    })
    return NextResponse.json(positions.map((p) => ({ ...p, interviewDuration: effectiveInterviewMinutes(p) })))
  } catch (err) {
    console.error('GET /api/positions error:', err)
    return NextResponse.json({ error: 'Failed to fetch positions' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    // Session required; the agency ALWAYS comes from the session. The old
    // `?? body.agencyId` fallback created positions owned by no agency when the
    // session was missing — invisible to every scoped read ("Position not found").
    // Creating a position is a write: Viewers are read-only.
    const access   = recruiterAccess(req, { edit: true })
    if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
    const session  = access.session
    const body     = await req.json()
    const agencyId = session.agencyId

    // Duplicate detection — same title + company for this agency, not closed/lost/won
    if (agencyId && body.title && body.company) {
      const existing = await prisma.position.findFirst({
        where: {
          agencyId,
          title:   { equals: body.title,   mode: 'insensitive' },
          company: { equals: body.company, mode: 'insensitive' },
          status:  { notIn: ['closed', 'lost', 'won'] },
          // Same role for a DIFFERENT client is a different position.
          ...(typeof body.clientId === 'string' && body.clientId ? { clientId: body.clientId } : {}),
        },
      })
      if (existing) {
        // Find-or-create: REUSE the existing position (200) instead of 409. The
        // caller's intent is "ensure this position exists so I can attach a
        // candidate" — blindly 409-ing left it with no valid positionId, which
        // is exactly what caused the downstream Candidate FK violation.
        // Opt-in 409 only when a UI explicitly wants the duplicate warning.
        if (body.failOnDuplicate === true) {
          return NextResponse.json(
            { error: 'duplicate', message: `A position for "${body.title}" at "${body.company}" already exists.`, existingId: existing.id, position: existing },
            { status: 409 },
          )
        }
        return NextResponse.json({ ...existing, _deduped: true }, { status: 200 })
      }
    }

    // Whitelist scalar columns so a stray field in the request body can't
    // crash the create with an unknown-argument Prisma error.
    const ALLOWED = new Set([
      'title', 'company', 'department', 'roleType', 'experienceLevel',
      'primaryDomain', 'techStack', 'goodToHave', 'domainContext', 'companyStage',
      'workMode', 'interviewDuration', 'status', 'jdText', 'jdSource',
      'jdApprovedBy', 'jdApprovedAt', 'techLeadApproved', 'hrApproved',
      'techLeadEmail', 'hrEmail', 'clientManagerEmail', 'l2ScoreThreshold',
      'rubricApproved', 'scoringRubric', 'dynamicIntensity', 'voiceAccent',
      'softSkillWeightage', 'clientId', 'mustHaves', 'logistics', 'experienceMin', 'experienceMax', 'questionMix', 'conceptRubric', 'knockoutQuestions',
      'interviewMode', 'workSampleTask', 'rubricSelection',
    ])
    const data: Record<string, unknown> = { agencyId }
    for (const [k, v] of Object.entries(body)) {
      if (ALLOWED.has(k)) data[k] = v
    }
    // Production interview length is platform config (PRODUCTION_INTERVIEW_MINUTES) — ignore any client
    // value (20/45/60 are gone). Demo durations use a separate route and are
    // unaffected.
    data.interviewDuration = PRODUCTION_INTERVIEW_MINUTES
    // Tenant isolation: a clientId must belong to the caller's agency.
    if ('clientId' in data) {
      if (data.clientId === null || data.clientId === '') data.clientId = null
      else if (!(await agencyClient(agencyId, data.clientId)))
        return NextResponse.json({ error: 'Client not found.' }, { status: 400 })
    }
    // Agency accounts hire for clients: every new position is attached to one
    // of this agency's clients. Company accounts have no clients.
    if (!data.clientId) {
      const acct = await prisma.agency.findUnique({ where: { id: agencyId }, select: { accountType: true } })
      if (clientRequired(acct?.accountType))
        return NextResponse.json({ error: 'Choose a client for this position.', code: 'client_required' }, { status: 400 })
    }
    if ('mustHaves' in data) data.mustHaves = sanitizeMustHaves(data.mustHaves)
    if ('logistics' in data) data.logistics = sanitizeLogisticsConfig(data.logistics)
    // Fixpack 3 — validated shapes (lib/screen/position-config.ts)
    if ('experienceMin' in data || 'experienceMax' in data) {
      const exp = sanitizeExperience(data.experienceMin, data.experienceMax)
      if (!exp) return NextResponse.json({ error: 'Experience range is invalid — min must be 0–40 and not more than max.' }, { status: 400 })
      data.experienceMin = exp.min; data.experienceMax = exp.max
      data.experienceLevel = formatExperience(exp)
    }
    // Fixpack 7 #1 — per-job approver emails: validated + normalised.
    const contactErr = sanitizeContactEmails(data)
    // Rubric library selection: ids + tiers in, server-built snapshots out (active rubrics only).
    if ('rubricSelection' in data) {
      const sel = await buildSelection(agencyId as string, sanitizeSelectionRequest(data.rubricSelection))
      if (!sel.ok) return NextResponse.json({ error: sel.error }, { status: 400 })
      data.rubricSelection = sel.selection
    }
    if (contactErr) return NextResponse.json({ error: contactErr }, { status: 400 })
    if ('questionMix' in data) data.questionMix = sanitizeMix(data.questionMix)
    if ('conceptRubric' in data) data.conceptRubric = sanitizeConceptRubric(data.conceptRubric)
    if ('knockoutQuestions' in data) data.knockoutQuestions = sanitizeKnockouts(data.knockoutQuestions)
    // Observe & Defend: explicit mode (or null = JD-suggested) + optional task.
    if ('interviewMode' in data) data.interviewMode = isInterviewMode(data.interviewMode) ? data.interviewMode : null
    if ('workSampleTask' in data) data.workSampleTask = sanitizeTask(data.workSampleTask) ?? undefined

    const position = await prisma.position.create({ data: data as never })
    // AI-first: draft rubrics (with tiers) and — for technical / hybrid roles — a
    // Judge0-verified work-sample task, in the background. Nothing is used live
    // until a moderator calibrates and approves it (position page → AI draft).
    // A task supplied with the request is kept; calibration then only drafts rubrics.
    void startGeneration(position.id, agencyId, session.email).catch((e) => console.error('[positions] calibration kick failed:', e instanceof Error ? e.message : e))
    return NextResponse.json(position, { status: 201 })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[positions] Failed:', message)
    console.error('[positions] Full error:', error)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
