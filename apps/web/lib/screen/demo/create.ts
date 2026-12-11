import { prisma } from '@/lib/prisma'
import { demoWorkSample } from '@/lib/screen/demo/work-sample'
import { DEFAULT_VOICE_KEY } from '@/lib/voiceOptions'
import type { DemoPersona } from '@/lib/screen/demo/personas'

// ── Create one demo-gallery interview (Screen-scoped, server) ───────────────
// The ONE place a demo session is built — used by the public gallery
// (/api/demo/start) and by the interviewer test harness's demo mode, so the
// harness tests exactly what a prospect gets.
//
// A fresh, isolated isDemo Position (SHORT demo duration, pre-approved) +
// QuestionSet + Candidate + Interview + token. Technical personas get an
// approved work sample, so the Monaco + Judge0 IDE and observe-and-defend run
// exactly as in production.
export async function createDemoSession(opts: { persona: DemoPersona; agencyId: string; name: string; email: string }) {
  const { persona, agencyId, name, email } = opts
  const workSample = demoWorkSample(persona)
  const position = await prisma.position.create({
    data: {
      agencyId, isDemo: true,
      title: persona.title, company: 'Levl1 Demo', experienceLevel: 'mid',
      roleType: 'IC', techStack: persona.skills, status: 'active',
      interviewDuration: persona.durationMin,
      // The default interviewer voice (its name comes from that voice option).
      voiceAccent: DEFAULT_VOICE_KEY,
      ...(workSample ? { interviewMode: 'technical', workSampleTask: workSample as never } : {}),
      jdText: persona.jdText, jdSource: 'generated',
      techLeadApproved: true, hrApproved: true, rubricApproved: true,
    },
  })
  await prisma.questionSet.create({
    data: {
      positionId: position.id,
      technicalQuestions: persona.questions.technical as never,
      scenarioQuestions: persona.questions.scenario as never,
      behavioralQuestions: persona.questions.behavioral as never,
      eqQuestions: persona.questions.eq as never,
      whiteboardQuestions: persona.questions.whiteboard as never,
      timeAllocation: { totalMinutes: persona.durationMin } as never,
    },
  })
  const candidate = await prisma.candidate.create({
    data: { name, email, positionId: position.id, isDemo: true, topSkills: persona.skills, status: 'pending' },
  })
  // Consent is NOT pre-filled: the room shows the same consent + capture notice as a real candidate.
  const interview = await prisma.interview.create({
    data: { candidateId: candidate.id, positionId: position.id, isDemo: true, status: 'scheduled', duration: persona.durationMin },
  })
  await prisma.interviewToken.create({ data: { interviewId: interview.id, expiresAt: new Date(Date.now() + 2 * 3600_000) } })
  return { interviewId: interview.id, positionId: position.id, candidateId: candidate.id }
}
