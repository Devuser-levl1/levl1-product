import { CONTACT_EMAIL, INTERVIEW_LENGTH_LABEL, PRODUCTS, ROUTES, TRY_LIVE } from '@/config/site'
import type { CTA, FAQItem, Heading, Item, Step } from './types'

const TALK: CTA = { label: 'Talk to us', href: ROUTES.demo }

export const security = {
  meta: {
    title: 'Security & data handling — Levl1',
    description: 'How Levl1 handles candidate and customer data today: encryption in transit and at rest, automatic retention, logged consent, tenant isolation, role-based access and named subprocessors.',
  },
  hero: {
    eyebrow: 'Security',
    title: 'How we handle your data.',
    highlight: 'your data.',
    lead: 'What Levl1 does today, stated plainly. If something you need isn’t listed, ask us.',
  },
  facts: [
    { icon: 'lock', title: 'Encrypted in transit', body: 'Levl1 is served over HTTPS, so data is encrypted between the browser and our servers.' },
    { icon: 'fingerprint', title: 'Interview data encrypted at rest', body: 'Candidate photos, audio recordings, transcripts and responses are encrypted with AES-256-GCM before they reach the database.' },
    { icon: 'trash', title: 'Automatic retention', body: 'Recordings and transcripts are purged automatically after fixed periods, which are shown to candidates.' },
    { icon: 'clipboard', title: 'Logged consent', body: 'Separate consents for the AI interview and for recording, each logged with a timestamp and notice version. Withdrawal is logged too.' },
    { icon: 'layers', title: 'Tenant isolation', body: 'Every customer’s data is scoped to its own workspace. Queries are filtered by workspace on the server.' },
    { icon: 'key', title: 'Role-based access', body: 'Access is controlled by role, so people see only what their role allows.' },
    { icon: 'userCheck', title: 'Humans make the decisions', body: 'AI scores and integrity flags inform your team. Nothing is auto-rejected.' },
    { icon: 'server', title: 'Keys stay on the server', body: 'Voice and AI provider keys are server-only. Interview voice sessions use single-use tokens.' },
  ] as Item[],
  // TODO(abhijit): confirm and add — "candidate data is not used to train models" (check provider terms)
  // and data residency options. Render nothing until confirmed.
  subprocessors: [
    ['Anthropic', 'AI evaluation and scoring'],
    ['ElevenLabs', 'Interview voice and transcription'],
    ['Judge0 (via RapidAPI)', 'Runs candidate code in work samples'],
    ['Twilio', 'WhatsApp messaging, and relaying encrypted interview video when that is turned on'],
    ['Resend', 'Transactional email'],
    ['Cashfree', 'Payments and billing'],
    ['Render', 'Hosting and managed database'],
  ] as [string, string][],
  contact: `Security questions or a vendor questionnaire? Email ${CONTACT_EMAIL}.`,
}

export const pricingPage = {
  meta: {
    title: 'Pricing — Levl1',
    description: `Plans for ${PRODUCTS.screen.name}: pay-as-you-go credit packs and volume plans. Contact us for pricing.`,
  },
  heading: { eyebrow: 'Pricing', title: 'Plans that fit how you hire.', lead: `${PRODUCTS.screen.name} is available now. Tell us about your interview volume and we’ll put together a plan.` } as Heading,
  faq: [
    { q: 'Why don’t you publish prices?', a: 'Plans depend on interview volume and how you’ll use them. Talk to us and we’ll give you a clear quote.' },
    { q: 'Do candidates know they’re being interviewed by AI?', a: `Yes. In ${PRODUCTS.screen.name}, candidates are told the interview is AI-led by email and WhatsApp, and give separate, logged consent to the interview and to recording.` },
    { q: 'How long does an interview take?', a: `${INTERVIEW_LENGTH_LABEL}, including a short guided tour of the interface.` },
    { q: 'Does the AI make hiring decisions?', a: 'No. It recommends and flags; your team decides. Integrity flags always go to a person, and nothing is auto-rejected.' },
    { q: 'What happens to candidate data?', a: 'It’s used to run interviews and produce reports for your team. Recordings and transcripts are encrypted at rest and purged automatically after fixed periods. We don’t sell personal data.' },
    { q: 'Can we try it first?', a: 'Yes — take a live demo interview with no sign-up, then talk to us about trying it on your own roles.' },
    { q: `Are ${PRODUCTS.takeHome.name} and ${PRODUCTS.liveInterview.name} available?`, a: `Yes. Both are in the same workspace as ${PRODUCTS.screen.name}. Choose which stages each role uses on its Funnel tab.` },
  ] as FAQItem[],
}

export const demoPage = {
  meta: {
    title: 'Talk to us — Levl1',
    description: `See ${PRODUCTS.screen.name} on your own roles — or take a live interview right now, no sign-up.`,
  },
  heading: { eyebrow: 'Talk to us', title: 'See Levl1 on your roles.', lead: 'Tell us a little about your technical hiring and we’ll set up a walkthrough on one of your job descriptions.' } as Heading,
  gallery: {
    title: `Can’t wait? Try ${PRODUCTS.screen.name} live now.`,
    body: 'Pick a technical role and talk it through by voice in your browser. No sign-up.',
    cta: TRY_LIVE as CTA,
  },
}
