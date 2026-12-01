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
          {p.status === 'soon'
            ? <><strong style={{ color: 'var(--lv-text)' }}>Not live yet.</strong> {p.name} is the third stage of the funnel, after {PRODUCTS.screen.name} and {PRODUCTS.takeHome.name}. When it launches, its sessions, outcomes and conversion from {PRODUCTS.takeHome.name} will appear here and in the overview funnel.</>
            : <>{p.name} is live. Its admin view hasn&apos;t been built yet.</>}
        </div>
      </Card>
    </Shell>
  )
}
