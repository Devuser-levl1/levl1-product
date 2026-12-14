'use client'

import { Shell, Card } from '../ui'
import { PRODUCTS } from '@/config/site'

// Stage 3 of the funnel. Status comes from config/site PRODUCTS — when the
// product goes live, flip it there and give this page real data.
export default function AdminInterviewStage() {
  const p = PRODUCTS.liveInterview
  return (
    <Shell title={p.name} subtitle={`Stage ${p.stage} · ${p.tagline}`}>
      <Card pad>
        <div style={{ fontSize: 14, color: 'var(--lv-text-body)', lineHeight: 1.6, maxWidth: 620 }}>
          {p.name} is live. Agencies schedule it from a position&apos;s Funnel tab, and its running cost is under Costs &amp; margins. A dedicated admin view hasn&apos;t been built yet.
        </div>
      </Card>
    </Shell>
  )
}
