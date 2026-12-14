import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { SCORING_MODEL } from "@/lib/screen/interview/model";
import { sanitizeMustHaves } from "@/lib/screen/recruiter/must-haves";
import { readSelection, TIER_INFO } from "@/lib/screen/rubrics/types";
import { STYLE_INFO, isInterviewStyle } from "@/lib/screen/interview-style";
import { formatExperience, isJuniorExperience, isSeniorExperience, parseExperience, sanitizeConceptRubric, sanitizeExperience, sanitizeMix } from "@/lib/screen/position-config";
import { meterClaude } from '@/lib/costs/meter'
import { getSessionFromRequest } from '@/lib/auth'

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/* ── Derive which topic areas to explicitly exclude based on domain ── */
function getExcludedDomains(domain: string, roleType: string): string {
  const d = (domain + " " + roleType).toLowerCase();
  if (/risk|audit|compliance|grc|sox|soc|iso|hitrust|regulatory/.test(d)) {
    return "system architecture, application coding, software development, DevOps, CI/CD, Kubernetes, Docker, frontend engineering, backend engineering, mobile development";
  }
  if (/product manager|product management|pm\b|product owner/.test(d)) {
    return "low-level coding, infrastructure management, DevOps, networking, database administration, system administration";
  }
  if (/business intelligence|bi\b|analytics|reporting|data analyst/.test(d)) {
    return "application development, mobile development, security architecture, DevOps, frontend engineering, microservices";
  }
  if (/marketing|sales|crm|demand gen/.test(d)) {
    return "coding, system design, infrastructure, DevOps, database administration, network engineering";
  }
  if (/it support|helpdesk|service desk|desktop support/.test(d)) {
    return "software architecture, machine learning, data science, product strategy, business intelligence";
  }
  return "topics that are unrelated to the candidate's stated domain, tech stack, and role type";
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    console.log('[generate-questions] Called with body keys:', Object.keys(body))
    console.log('[generate-questions] ANTHROPIC_API_KEY present:', !!process.env.ANTHROPIC_API_KEY)

    const {
      positionTitle, company, experienceLevel, roleType,
      primaryDomain, mustHaveTech, niceToHaveTech, domainContext,
      workMode, weights, interviewStyle,
      interviewDuration, redFlags, approvedJD,
    } = body;
    // Fixpack 3: experience is a min–max range; question mix is configurable;
    // a JD-derived concept rubric steers coverage.
    const exp = sanitizeExperience(body.experienceMin, body.experienceMax) ?? parseExperience(experienceLevel);
    const experienceText = exp ? formatExperience(exp) : (experienceLevel || "Not specified");
    const mix = sanitizeMix(body.questionMix);
    const conceptRubric = sanitizeConceptRubric(body.conceptRubric);
    // Recruiter-marked non-negotiables — every one must be directly assessed.
    const mustHaves = sanitizeMustHaves(body.mustHaves);
    // Rubric library selection (tiered) — must-haves first, add-ons only if room.
    const rubricSel = readSelection(body.rubricSelection);
    const tierOf = (t: "must" | "good" | "addon") => rubricSel.filter((r) => r.tier === t);

    const isSenior    = isSeniorExperience(exp);
    const isJunior    = isJuniorExperience(exp);
    const isHandsOn   = workMode === "Hands-on (writes code/does the work)";
    const isOversight = workMode === "Oversight (leads, does not execute)";

    // DEPTH over breadth (~14 min Q&A, adaptive follow-ups). The mix is
    // recruiter-configurable (#15); basic-concept checks are short and live in
    // the technical section (kind: "concept"), asked BEFORE applied technical.
    const conceptCount = mix.concept, appliedCount = mix.technical;
    const techCount = conceptCount + appliedCount, scenCount = mix.scenario, behavCount = mix.behavioral, eqCount = mix.eq, wbCount = 0;
    const totalCount = techCount + scenCount + behavCount + eqCount;

    const excludedDomains = getExcludedDomains(primaryDomain ?? "", roleType ?? "");

    const systemPrompt = `You are a world-class technical interviewer with 25+ years of experience hiring across software engineering, IT, product management, and enterprise technology roles.

INTERVIEW STRUCTURE — ~14 MINUTE Q&A (each question gets adaptive follow-ups, so DEPTH matters more than count):
- Basic-concept questions (direct fundamentals checks): ${conceptCount}
- Applied technical questions (core skills + project execution): ${appliedCount}
- Scenario questions (workplace situations): ${scenCount}
- Behavioral questions (conversational, about how they work): ${behavCount}
- EQ and soft skills questions: ${eqCount}
- Total pre-set questions: ${totalCount} — pick the HIGHEST-SIGNAL questions.

BASIC-CONCEPT QUESTIONS (kind: "concept") — direct knowledge checks:
- One clear question about a foundational concept the role genuinely relies on (e.g. "What's the difference between a process and a thread?", "How does an index speed up a query, and what does it cost?").
- Answerable in 1-2 minutes from knowledge alone — NOT a scenario, NOT "tell me about a time".
- Calibrate to seniority: junior → core definitions and how they work; senior → the fundamentals that matter at their level (consistency models, failure modes, trade-offs of core primitives) — never trivia.
- expectedKeyPoints are the facts a correct answer must contain. estimatedMinutes: 1-2.
- Put them FIRST in technicalQuestions with "kind": "concept"; applied technical questions follow with "kind": "applied".

ONE ASK PER QUESTION (hard rule, every section): each "question" asks exactly ONE thing — one idea, one question mark, speakable in one breath. Never join two asks with "and", "also", a dash or a second question ("When would you pick Scrum vs Kanban, and what signals tell you WIP limits need tuning?" is TWO questions — keep the first; the second belongs to a follow-up the interviewer asks based on the answer). Put the depth you want in expectedKeyPoints, not in extra clauses.

TECHNICAL QUESTIONS must cover:
- Core technical concepts specific to the EXACT tech stack provided
- Project execution: how they built, deployed, maintained real systems
- Problem solving: debugging, optimization, architecture decisions
- Senior roles (8+ years): architecture decisions, trade-offs, strategy — NO fundamentals
- Junior roles (0-5 years): fundamentals, learning approach, code quality
- DOMAIN GUARD: Never ask a BI manager about Kubernetes. Never ask an IT auditor about coding.

SCENARIO QUESTIONS must be:
- Realistic workplace situations for their specific role and domain
- Open-ended with no single right answer
- Test: judgment, prioritization, stakeholder management, crisis handling
- Example for IT Risk: "The external auditor flags a critical SOX deficiency on day 3 of fieldwork. Your CISO is traveling and the control owner is on leave. Walk me through the next 24 hours."

BEHAVIORAL QUESTIONS — general and conversational, about the PERSON:
- Aim to understand their judgment, how they treat people, and how they handle pressure and disagreement — their EQ and behavior, not their storytelling technique.
- Ask naturally, the way a thoughtful hiring manager would ("How do you usually handle it when a teammate keeps missing deadlines?", "What do you do when you disagree with your manager's call?"). Hypothetical or past-experience phrasing are both fine.
- NEVER mention or require STAR, "situation/task/action/result", or any answer framework — many candidates don't know them and the question must not gate on it.
- expectedKeyPoints describe the qualities/judgment a strong answer shows (e.g. "addresses the issue directly but privately", "considers the other person's constraints") — not framework steps.
- Senior roles: leadership, influence, org-level decisions. Others: collaboration, ownership, conflict, recovering from mistakes.

EQ AND SOFT SKILL QUESTIONS — critical differentiators:
- Self-awareness: "How do you typically respond when you receive critical feedback from someone junior to you?"
- Resilience: "Tell me about a time you made a significant mistake at work."
- Influence without authority: "Tell me about a time you had to get buy-in from someone who had no obligation to help you"
- Emotional regulation: "Describe a time when a project you cared about was cancelled — how did you process that?"
- Adaptability: "How do you manage your energy and focus when working on something that has lost momentum?"

DOMAIN GUARD — STRICTLY ENFORCE:
- IT Risk/Audit/Compliance → NO system architecture, NO coding, NO DevOps, NO Kubernetes
- Business Intelligence/Analytics → NO application development, NO mobile dev, NO security architecture
- Product Management → NO low-level engineering, NO infrastructure, NO DevOps
- Each question must pass: "Would a real hiring manager for THIS EXACT role ask this?"

QUALITY STANDARDS:
- Every question: 3-5 specific, measurable expectedKeyPoints
- followUp: address the most common gap in candidate answers
- estimatedMinutes: technical 2-4 mins, behavioral/scenario 3-5 mins, EQ 2-3 mins
- difficulty: calibrated to experience level
- 12+ year roles: concept checks at senior depth only (no textbook basics); applied questions on leadership, strategy, architecture
- 0-3 year roles: NO org design — fundamentals and problem solving

- Plain text only: no emoji, symbols or decorative characters in any question or key point

OUTPUT: ONLY valid JSON, no markdown, no explanation.`;

    const userPrompt = `Generate interview questions for this role:

Position: ${positionTitle} at ${company}
Experience: ${experienceText}${isJunior ? " (junior)" : isSenior ? " (senior)" : ""} | Role Type: ${roleType} | Work Mode: ${workMode}
Role domain: ${primaryDomain}
Industry context: ${domainContext || "not specified"}${domainContext ? " — tailor scenario and applied questions to this industry's real constraints (e.g. regulation, data sensitivity, scale, failure costs), without making them domain trivia" : ""}
Tech Stack (MUST be covered): ${mustHaveTech?.join(", ")}
Nice-to-have tech: ${niceToHaveTech?.join(", ")}
Interview Duration: ${interviewDuration} mins
Soft Skill Weights: Technical ${weights?.technical}/100, Leadership ${weights?.leadership}/100, Communication ${weights?.communication}/100, Problem Solving ${weights?.problemSolving}/100
Interview Style: ${isInterviewStyle(interviewStyle) ? STYLE_INFO[interviewStyle].prompt : (interviewStyle || "Structured")}
${redFlags ? `Red flags / gaps to probe: ${redFlags}` : ""}
${mustHaves.length ? `
MUST-HAVE REQUIREMENTS (non-negotiable — the recruiter will judge each one as met / not met):
${mustHaves.map((m, i) => `${i + 1}. ${m}`).join("\n")}
Every must-have MUST be directly assessed by at least one question: its expectedKeyPoints must include concrete evidence that would show the requirement is met, and set "mustHaves" on that question to the exact requirement text(s) it assesses. Prefer folding several must-haves into one deep question over adding questions. Questions not tied to a must-have use "mustHaves": [].
` : ""}
${rubricSel.length ? `
SELECTED ROLE RUBRICS (chosen by the recruiter from the rubric library; each is a proficiency standard the interview must assess):
${(["must", "good", "addon"] as const).filter((t) => tierOf(t).length).map((t) => `${TIER_INFO[t].label.toUpperCase()}:\n` + tierOf(t).map((r) => `- ${r.subSkill}: ${r.statement}\n  strong: ${r.strong || "—"}\n  weak: ${r.weak || "—"}${r.probes[0] ? `\n  example probe: ${r.probes[0].question}` : ""}`).join("\n")).join("\n")}
Coverage rules: EVERY must-have rubric gets at least one dedicated question (fold several into one deep question when natural). Good-to-have rubrics get questions only after every must-have is covered, as the mix allows. Add-on rubrics only if questions remain — never at the expense of a must-have. Tag each question with "rubrics": [exact sub-skill names it assesses] ([] if none). Write expectedKeyPoints from the strong/weak anchors.
` : ""}
${conceptRubric.length ? `
ROLE CONCEPT RUBRIC (from the JD — the competencies this role actually needs). Spread questions across these so each concept is assessed at least once where the mix allows; tag every question with "concepts": [exact concept names it assesses]. Use the strong/weak anchors to write expectedKeyPoints:
${conceptRubric.map((c, i) => `${i + 1}. ${c.concept}\n   strong: ${c.strong || "—"}\n   weak: ${c.weak || "—"}`).join("\n")}
` : ""}
IMPORTANT: Only generate questions directly relevant to the ${primaryDomain} domain.
DO NOT generate questions about: ${excludedDomains}

Seniority guidance: ${isSenior && isOversight
  ? "This is a senior leadership role. Focus entirely on strategy, org design, cross-functional influence, executive stakeholder management, and leading teams — NO fundamental technical questions."
  : isSenior
  ? "Senior IC role. Focus on architectural decisions, trade-off reasoning, mentoring others, and owning complex systems — concept checks at senior depth, never textbook basics."
  : isHandsOn
  ? "Hands-on role. Include specific technical depth questions relevant to the stated tech stack — practical implementation, debugging, performance."
  : "Balance domain knowledge with leadership and communication for this mid-level role."}

Approved JD (for context):
${approvedJD ? approvedJD.substring(0, 2000) : "Not provided"}

Generate exactly this structure (${techCount} technical — ${conceptCount} "concept" first, then ${appliedCount} "applied" — plus ${scenCount} scenario, ${behavCount} behavioral, ${eqCount} EQ, ${wbCount} whiteboard questions). Any array whose count is 0 MUST be empty. The whiteboardAssessment array MUST be empty — whiteboard is conducted live during the interview, not pre-set.

{
  "technicalQuestions": [
    {
      "id": "t1",
      "question": "...",
      "expectedKeyPoints": ["...", "..."],
      "followUp": "...",
      "difficulty": "intermediate",
      "techTag": "${mustHaveTech?.[0] ?? primaryDomain}",
      "kind": "concept | applied",
      "concepts": [],
      "mustHaves": [],
      "rubrics": [],
      "estimatedMinutes": 4
    }
  ],
  "scenarioQuestions": [
    {
      "id": "s1",
      "question": "...",
      "expectedKeyPoints": ["...", "..."],
      "followUp": "...",
      "difficulty": "advanced",
      "techTag": "${primaryDomain}",
      "estimatedMinutes": 5
    }
  ],
  "behavioralQuestions": [
    {
      "id": "b1",
      "question": "...",
      "expectedKeyPoints": ["...", "..."],
      "followUp": "...",
      "difficulty": "intermediate",
      "techTag": "Leadership",
      "estimatedMinutes": 4
    }
  ],
  "eqQuestions": [
    {
      "id": "eq1",
      "question": "...",
      "expectedKeyPoints": ["...", "..."],
      "followUp": "...",
      "difficulty": "intermediate",
      "techTag": "EQ",
      "estimatedMinutes": 3
    }
  ],
  "whiteboardAssessment": [],
  "timeAllocation": {
    "technical": 12,
    "scenario": 6,
    "behavioral": 6,
    "eq": 4,
    "whiteboard": 0
  }
}

Output ONLY the JSON object. No other text.`;

    const message = await client.messages.create({
      model: SCORING_MODEL,   // deep tier (lib/screen/interview/model.ts)
      max_tokens: 8000,   // 14-question JSON ~3k tokens; thinking blocks need extra headroom
      thinking: { type: "adaptive" },
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    });
    meterClaude(message, 'question_set', { agencyId: getSessionFromRequest(req)?.agencyId });

    const rawText = message.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { type: "text"; text: string }).text)
      .join("")
      .trim();

    // Strip any accidental markdown code fences
    const jsonText = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let questions
    try {
      questions = JSON.parse(jsonText)
    } catch (parseError: unknown) {
      const msg = parseError instanceof Error ? parseError.message : String(parseError)
      console.error('[generate-questions] JSON parse failed:', msg)
      console.error('[generate-questions] Raw output (first 500 chars):', rawText.slice(0, 500))
      return NextResponse.json(
        { error: 'Question generation failed — invalid response format' },
        { status: 500 }
      )
    }

    return NextResponse.json({ questions });

  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error))
    console.error('[generate-questions] Error:', err.message)
    console.error('[generate-questions] Stack:', err.stack)
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
