import { PRODUCTS } from '@/config/site'
import { interview } from '@/content/interview'
import { pageMetadata } from '@/lib/marketing/metadata'
import { Hero } from '@/components/marketing/sections/hero'
import { ProblemGrid, Steps } from '@/components/marketing/sections/grids'
import { Phases } from '@/components/marketing/sections/phases'
import { SplitFeature } from '@/components/marketing/sections/split-feature'
import { FeatureGroups } from '@/components/marketing/sections/feature-groups'
import { TabSection } from '@/components/marketing/sections/tab-sections'
import { Funnel } from '@/components/marketing/sections/funnel'
import { TrustRow } from '@/components/marketing/sections/trust-row'
import { CTABand, FAQ } from '@/components/marketing/sections/bands'
import { InterviewCopilotMock } from '@/components/marketing/mocks/interview'

// Interview (Stage 3) is LIVE. Copy in content/interview.ts (present tense, only
// what is built), product names from config/site.ts. The slug stays
// /products/live-interview (/products/interview redirects here).
export const metadata = pageMetadata({ ...interview.meta, path: '/products/live-interview', og: 'liveInterview' })

export default function InterviewPage() {
  return (
    <>
      <Hero {...interview.hero} visual={<InterviewCopilotMock />} visualCaption={interview.previewNote} />
      <ProblemGrid heading={interview.problem.heading} items={interview.problem.items} />
      <Phases heading={interview.how.heading} phases={interview.how.phases} />
      <SplitFeature block={interview.copilot} tone="mist" />
      <FeatureGroups heading={interview.features.heading} groups={interview.features.groups} />
      <TabSection heading={interview.audience.heading} items={interview.audience.items} label={`Who ${PRODUCTS.liveInterview.name} is for`} />
      <TrustRow heading={interview.candidates.heading} items={interview.candidates.items} link={interview.candidates.link} tone="mist" />
      <Steps heading={{ eyebrow: 'Getting started', title: 'Three steps from a role to a decision.' }} steps={interview.steps} />
      <Funnel heading={interview.funnel.heading} current="liveInterview" details={interview.funnel.details} />
      <FAQ heading={{ eyebrow: 'FAQ', title: 'Questions, answered.' }} items={interview.faq} tone="mist" />
      <CTABand {...interview.cta} />
    </>
  )
}
