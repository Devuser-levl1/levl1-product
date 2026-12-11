import type { Prisma } from '@prisma/client'
import { DEFAULT_VOICE_KEY } from '@/lib/voiceOptions'
import type { DemoPersona } from './personas'
import { demoWorkSample } from './work-sample'
import { demoRubricSelection } from './rubrics'

// ── Demo position + question set (Screen-scoped, server-only) ──────────────
// ONE definition of what a public demo interview is, used by the demo gallery
// (/api/demo/start) AND by the admin sandbox's "demo" length (which the
// interviewer test harness runs), so the harness tests exactly what prospects
// get. Same room + engine as a real interview:
//   • approved work sample → Monaco + Judge0 IDE and observe-and-defend
//   • HYBRID order (two spoken questions, then the task) so the short demo
//     clock always shows the conversational engine before the coding segment
//   • rubric selection derived from the persona's questions → live tier
//     guidance, report rubric panel and tier gate, as for a customer

/** Position fields for a demo-shaped interview (caller adds agency, isDemo, company). */
export function demoPositionFields(p: DemoPersona, voiceKey: string = DEFAULT_VOICE_KEY) {
  const workSample = demoWorkSample(p)
  return {
    title: p.title, experienceLevel: 'mid', roleType: 'IC', techStack: p.skills, status: 'active',
    interviewDuration: p.durationMin,
    voiceAccent: voiceKey,
    ...(workSample ? { interviewMode: 'hybrid', workSampleTask: workSample as unknown as Prisma.InputJsonValue } : {}),
    rubricSelection: demoRubricSelection(p) as unknown as Prisma.InputJsonValue,
    jdText: p.jdText, jdSource: 'generated',
    techLeadApproved: true, hrApproved: true, rubricApproved: true,
  }
}

/** QuestionSet fields for a demo-shaped interview (caller adds positionId). */
export function demoQuestionSetFields(p: DemoPersona) {
  return {
    technicalQuestions: p.questions.technical as unknown as Prisma.InputJsonValue,
    scenarioQuestions: p.questions.scenario as unknown as Prisma.InputJsonValue,
    behavioralQuestions: p.questions.behavioral as unknown as Prisma.InputJsonValue,
    eqQuestions: p.questions.eq as unknown as Prisma.InputJsonValue,
    whiteboardQuestions: p.questions.whiteboard as unknown as Prisma.InputJsonValue,
    timeAllocation: { totalMinutes: p.durationMin } as Prisma.InputJsonValue,
  }
}
