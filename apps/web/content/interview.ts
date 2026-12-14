import { PRODUCTS, ROUTES, TALK_TO_US } from '@/config/site'
import type { CTA, FAQItem, Heading, Item, SplitBlock, Step, TabItem } from './types'
import type { FeatureGroup } from '@/components/marketing/sections/feature-groups'
import type { Phase } from '@/components/marketing/sections/phases'

// Interview — Stage 3 (human-led, AI-assisted technical interview). LIVE.
// Copy rules for this page:
//  - Present tense, and only what exists (lib/screen/live, lib/screen/funnel).
//    If a claim isn't built, it doesn't go here.
//  - A human runs the interview; the AI assists. Never "AI replaces the interviewer".
//  - Honest claims: "reduces bias", "flags for review" — never "eliminates bias",
//    "100% fair", "cheat-proof", or automatic face matching.
//  - No logos, testimonials or metrics. Mock values are illustrative UI.
// Product names come from config/site.ts (PRODUCTS) — never hardcode them.

const I = PRODUCTS.liveInterview.name
const S = PRODUCTS.screen.name
const SOLVE = PRODUCTS.takeHome.name
const SET_UP: CTA = { label: 'Sign in to schedule one', href: ROUTES.signIn }

export const interview = {
  meta: {
    title: `${I} — live technical interviews with an AI copilot — Levl1`,
    description: `Your interviewer runs the technical interview in a browser video room. A private AI copilot prepares résumé questions, suggests follow-ups, takes notes and tracks rubric coverage, then helps write an evidence-based scorecard.`,
  },

  hero: {
    badge: `Stage ${PRODUCTS.liveInterview.stage} · Available now`,
    badgeTone: 'live' as const,
    title: 'Make every interviewer as good as your best one.',
    lead: `Your engineer talks to the candidate. A private copilot hands them the next good question, takes the notes and shows what still needs covering. The interviewer runs the conversation and makes the call.`,
    primary: TALK_TO_US as CTA,
    secondary: SET_UP,
    microcopy: 'In the browser, nothing to install · interviewers don’t need a Levl1 account',
  },

  problem: {
    heading: {
      eyebrow: 'The problem',
      title: 'The outcome depends on who interviewed, not just who applied.',
      lead: 'Live technical interviews are where most hiring decisions are made, and where they are least consistent.',
    } as Heading,
    items: [
      { title: 'Different questions', body: 'Two candidates for the same role get different interviews, so their results can’t be compared.' },
      { title: 'Different bars', body: 'Some interviewers score hard and some soft. A “4” from one person isn’t a “4” from another.' },
      { title: 'Missed ground', body: 'Time runs out before a must-have skill comes up, and nobody notices until the debrief.' },
      { title: 'Thin notes', body: 'It’s hard to listen and write at once. The scorecard arrives two days later, from memory.' },
      { title: 'Hard to defend', body: '“We felt they were strong” doesn’t hold up when a hiring manager asks why.' },
    ] as Item[],
  },

  how: {
    heading: {
      eyebrow: 'How it works',
      title: 'Your interviewer leads. The copilot keeps up.',
      lead: 'A live video interview in Levl1’s own room, with code and a whiteboard built in.',
    } as Heading,
    phases: [
      {
        label: 'Before',
        title: 'Questions for this person, not any person',
        points: [
          'Questions written from the candidate’s résumé and the role: what to ask, why, and what a strong answer includes',
          'What earlier stages left open, so you pick up where they stopped',
          'Earlier scores stay hidden, so they don’t sway the interviewer',
          'Calendar invites for everyone, and a warning if an interviewer is already booked',
        ],
      },
      {
        label: 'During',
        title: 'One useful prompt at a time',
        points: [
          'A single follow-up that comes from what the candidate just said, to use or skip',
          'Notes filed under each competency, with the moment they came from',
          'A running view of which must-haves still have no evidence',
          'A live transcript, shared code and a shared whiteboard',
        ],
      },
      {
        label: 'After',
        title: 'A scorecard with reasons',
        points: [
          'Scores start empty. The interviewer enters each one with a reason',
          'An AI reading of the transcript to compare against, never filled in for them',
          'Every score can link to the moment in the conversation behind it',
        ],
      },
    ] as Phase[],
  },

  copilot: {
    eyebrow: 'The copilot',
    title: 'It helps the interviewer. It never speaks to the candidate.',
    lead: 'The panel is private to your interviewers. Nothing in it is sent to the candidate’s browser.',
    bullets: [
      'Ask it for a question on any competency or topic, mid-interview',
      'One question at a time, tied to the résumé or the last answer',
      'When a candidate admits a gap, it suggests a fair way to explore what they do know',
      'Correct or delete any note it gets wrong',
    ],
    visual: 'ivResume',
  } as SplitBlock,

  features: {
    heading: {
      eyebrow: 'What’s in it',
      title: 'Everything a fair, consistent interview needs.',
    } as Heading,
    groups: [
      {
        id: 'room', icon: 'video', title: 'A room built for technical interviews',
        lead: 'Video, code and whiteboard in one browser tab.',
        items: [
          { title: 'Shared code and whiteboard', body: 'Watch the candidate write, run or draw as it happens. Bring back their earlier code and talk it through.' },
          { title: 'Panels of up to four', body: 'Several interviewers can join one call. Each gets their own link and their own scorecard.' },
          { title: 'Picks up after a dropped connection', body: 'The call reconnects by itself, and work is saved as it goes. Reopening the link returns you to the same interview.' },
          { title: 'Rescheduling without the email chain', body: 'Candidates can ask for another time from their link. Moving it updates everyone’s calendar.' },
        ],
      },
      {
        id: 'scorecards', icon: 'clipboard', title: 'Scorecards people can trust',
        lead: 'The interviewer’s judgment, with the evidence attached.',
        items: [
          { title: 'One rubric per role', body: 'Every interviewer scores the same competencies on the same written scale, must-haves first.' },
          { title: 'A reason for every score', body: 'A scorecard can’t be submitted with an unexplained number.' },
          { title: 'Independent panels', body: 'Interviewers see each other’s scores only after submitting their own.' },
          { title: 'Disagreement stays visible', body: 'If a panel splits, you see the split. It isn’t averaged into a verdict.' },
        ],
      },
      {
        id: 'integrity', icon: 'shield', title: 'Integrity, with a person deciding',
        lead: `The same integrity engine as ${S}, working live.`,
        items: [
          { title: 'Prompts during the call', body: 'Signals such as another person in frame, a second voice, leaving the tab or a large paste appear with a suggestion of what to ask.' },
          { title: 'The same person at every stage', body: `The interviewer sees the photo from ${S} beside the one taken at check-in, and confirms the match themselves.` },
          { title: 'Separate from the score', body: 'Integrity signals never change a score and never reject anyone.' },
        ],
      },
      {
        id: 'funnel', icon: 'route', title: 'A funnel for each role',
        lead: `Use ${S}, ${SOLVE} and ${I} in the mix that suits the job.`,
        items: [
          { title: 'Choose the stages', body: `${S} then ${I}, all three, or ${I} on its own. ${SOLVE} is always optional.` },
          { title: 'Decide who moves on', body: 'Move candidates yourself, or set a score that moves them on. Below it, they wait for you; nobody is rejected automatically.' },
          { title: 'One record throughout', body: 'Results from every stage sit together, with a history of who moved the candidate and why.' },
        ],
      },
      {
        id: 'insights', icon: 'chart', title: 'See how your interviews are run',
        lead: 'Improve the process, not just the pipeline.',
        items: [
          { title: 'What gets skipped', body: 'Which must-haves interviewers aren’t reaching, and how much of the talking they do.' },
          { title: 'Who scores harder or softer', body: 'Interviewers compared on the same rubric, once there’s enough data to be fair. Visible to workspace admins.' },
          { title: 'Panels to discuss', body: 'Large scoring gaps are listed so people can compare notes before deciding.' },
        ],
      },
    ] as FeatureGroup[],
  },

  audience: {
    heading: { eyebrow: 'Who it’s for', title: 'Built for the people who own the hiring bar.' } as Heading,
    items: [
      {
        id: 'interviewers', label: 'Interviewers', visual: 'ivCopilot',
        title: 'Spend the hour on the candidate.',
        body: 'Walk in with questions about this person’s actual work, listen properly, and leave with the notes already written.',
        bodyShort: 'Walk in prepared, listen properly, leave with the notes written.',
        bullets: ['Opens from a personal link, no account needed', 'A follow-up when an answer leaves something worth asking', 'The scorecard saves as you type'],
      },
      {
        id: 'hm', label: 'Hiring managers', shortLabel: 'Managers', visual: 'ivCompare',
        title: 'Read the reason, not just the number.',
        body: 'Each score comes with the interviewer’s reason and, where they linked one, the moment in the transcript. Play that part of the conversation and judge for yourself.',
        bodyShort: 'Each score comes with a reason you can check.',
        bullets: ['Panel scores side by side for each competency', 'A clear warning when a must-have wasn’t met or wasn’t assessed', 'Audio playback alongside the transcript'],
      },
      {
        id: 'ta', label: 'Talent Acquisition', shortLabel: 'TA teams', visual: 'ivCalibration',
        title: 'Bring interviewers to one standard.',
        body: 'See where interviews are weak and which interviewers score away from the rest, so you can bring the panel together over time.',
        bodyShort: 'See where interviews are weak and who scores differently.',
        bullets: ['Rubric coverage across every interview', 'Scorecards that are late or missing', 'Agencies can look at one client at a time'],
      },
    ] as TabItem[],
  },

  candidates: {
    heading: { eyebrow: 'For candidates', title: 'Clear, fair and easy to join.', lead: 'Candidates know what to expect and what is captured before they agree to anything.' } as Heading,
    items: [
      { icon: 'scroll', title: 'Told up front', body: 'They see that an AI assists the interviewer, what is recorded, who processes it and when it’s deleted.' },
      { icon: 'userCheck', title: 'A person, throughout', body: 'A human asks the questions and makes the decision. The AI never talks to them.' },
      { icon: 'eye', title: 'Video isn’t recorded', body: 'Audio is recorded and transcribed. Video is live only.' },
      { icon: 'trash', title: 'Free to stop', body: 'Withdrawing consent takes one button. The interview ends, and the recording and photo are deleted.' },
    ] as Item[],
    link: { label: 'Read about security', href: ROUTES.security } as CTA,
  },

  steps: [
    { title: 'Open the role’s funnel', body: `Choose which stages the role uses. ${I} works after ${S} or on its own.` },
    { title: 'Schedule the interview', body: 'Pick a time and add interviewers by email. Everyone gets a personal link and a calendar invite.' },
    { title: 'Interview and decide', body: 'The copilot helps during the call. Scorecards, transcript and recording are waiting afterwards.' },
  ] as Step[],

  funnel: {
    heading: {
      eyebrow: 'How it fits',
      title: 'Stage three of three.',
      lead: `${I} is the deeper, human stage. It starts from what ${S} and ${SOLVE} already found, so nobody repeats the basics.`,
    } as Heading,
    details: {
      screen: 'AI technical screening with integrity checks and an evidence report.',
      takeHome: 'A real-world take-home, then a short interview defending it.',
      liveInterview: 'Your interviewers, with an AI copilot and a shared rubric.',
    },
  },

  faq: [
    { q: 'Does the AI interview the candidate?', a: `No. In ${I}, a person asks every question. The AI works only for the interviewer, in a panel the candidate can’t see. If you want an AI-led first round, that’s ${S}.` },
    { q: 'Do we need Zoom or Teams?', a: 'No. The interview runs in Levl1’s own room in the browser, which is how shared code, live integrity signals and the transcript work together. It doesn’t run inside Zoom or Teams today.' },
    { q: 'Does the AI score candidates?', a: 'It offers its reading of the transcript as a second opinion. The interviewer’s own scores are the record, and they start blank.' },
    { q: 'Does it remove bias?', a: 'No system can. A shared rubric, independent scorecards and reasons for every score reduce it, and make it easier to spot.' },
    { q: `Can we use ${I} without ${S} or ${SOLVE}?`, a: `Yes. Each role can use any mix of the three. Photo comparison needs an earlier ${S} stage.` },
    { q: 'Is there face recognition?', a: 'No. Your interviewer compares two photos and decides.' },
  ] as FAQItem[],

  cta: {
    title: 'See it on one of your roles.',
    lead: 'Bring a job description and an interviewer. We’ll set up the rubric and run one with you.',
    primary: TALK_TO_US as CTA,
    secondary: SET_UP,
  },

  /** Caption under the product preview. */
  previewNote: 'Illustrative preview with made-up names.',
}
