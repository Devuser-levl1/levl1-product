'use client'

import { useParams } from 'next/navigation'
import { LiveReview } from '@/components/live/LiveReview'

// The hiring team's view of a finished interview (signed in, agency-scoped API).
export default function LiveReviewPage() {
  const { id } = useParams<{ id: string }>()
  return <LiveReview id={id} />
}
