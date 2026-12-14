import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { SCORING_MODEL } from "@/lib/screen/interview/model";
import { formatExperience, parseExperience, sanitizeExperience } from "@/lib/screen/position-config";
import { meterClaude } from '@/lib/costs/meter'
import { getSessionFromRequest } from '@/lib/auth'

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      positionTitle, company, department, roleType, experienceLevel,
      teamSize, hasBudgetOwnership, hasHiringResponsibility,
      primaryDomain, mustHaveTech, niceToHaveTech, domainContext, companyStage,
      workMode, isNewRole, redFlags,
      weights,
    } = body;

    const isManager = ["Team Lead","People Manager","Director","VP","Engineering Manager"].includes(roleType);
    // Experience is a min–max range now (#4); seniority is derived numerically.
    const exp = sanitizeExperience(body.experienceMin, body.experienceMax) ?? parseExperience(experienceLevel);
    const experienceText = exp ? formatExperience(exp) : (experienceLevel || "Not specified");

    const systemPrompt = `You are a senior technical recruiter and talent strategist with 20+ years of experience writing job descriptions for top-tier tech companies. Write clear, compelling, professional job descriptions that attract exactly the right candidates.

Guidelines:
- Vary tone and depth significantly based on seniority (a 2yr IC JD vs a 15yr VP JD should read completely differently)
- Vary leadership content based on role type
- For hands-on roles: emphasize technical depth, code ownership, architecture decisions
- For oversight/management roles: emphasize team building, strategy, cross-functional influence, org design
- Use markdown headers (## Section Name)
- Be specific — avoid generic buzzwords
- Do NOT include a "Why Join Us" / perks / culture-pitch section
- Do NOT describe the hiring or interview process, its format, or its duration anywhere in the JD
- Output ONLY the JD text, no preamble`;

    const userPrompt = `Write a professional job description for the following role:

**Position:** ${positionTitle}
**Company:** ${company}
**Department:** ${department}
**Role Type:** ${roleType}
**Experience Required:** ${experienceText}
${isManager ? `**Team Size:** ${teamSize}` : ""}
**Budget Ownership:** ${hasBudgetOwnership ? "Yes" : "No"}
**Hiring Responsibility:** ${hasHiringResponsibility ? "Yes" : "No"}

**Technical Context:**
- Primary Domain: ${primaryDomain}
- Must-Have Technologies: ${mustHaveTech?.join(", ") || "Not specified"}
- Nice-to-Have Technologies: ${niceToHaveTech?.join(", ") || "Not specified"}
- Industry Context: ${domainContext}
- Company Stage: ${companyStage}
- Work Mode: ${workMode}
- Role Type: ${isNewRole ? "New headcount" : "Backfill"}
${redFlags ? `- Key probing areas: ${redFlags}` : ""}

**Soft Skill Priorities:**
- Technical Depth: ${weights?.technical ?? 70}/100
- Leadership: ${weights?.leadership ?? 50}/100
- Communication: ${weights?.communication ?? 60}/100
- Problem Solving: ${weights?.problemSolving ?? 65}/100
- Culture Fit: ${weights?.cultureFit ?? 55}/100


Include these sections:
## About the Role
## What You'll Do (Key Responsibilities)
## Technical Requirements
${isManager ? "## Leadership & Management Requirements" : ""}
## Nice to Have
## What Success Looks Like (First 90 Days)

Make it compelling, specific, and appropriately senior for a ${experienceText} ${roleType} in the ${domainContext} space.`;

    const message = await client.messages.create({
      model: SCORING_MODEL,   // deep tier (lib/screen/interview/model.ts)
      max_tokens: 2000,
      thinking: { type: "adaptive" },
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    });
    meterClaude(message, 'jd_generate', { agencyId: getSessionFromRequest(req)?.agencyId });

    const jdText = message.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { type: "text"; text: string }).text)
      .join("");

    const wordCount = jdText.split(/\s+/).filter(Boolean).length;

    return NextResponse.json({ jd: jdText, wordCount, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens });
  } catch (err: unknown) {
    console.error("generate-jd error:", err);
    const message = err instanceof Error ? err.message : "Failed to generate JD";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
