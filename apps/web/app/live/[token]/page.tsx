'use client'

import { useParams } from 'next/navigation'
import { LivePage } from '@/components/live/LivePage'

// One personal link per person (candidate or interviewer). See lib/screen/live/session.ts.
export default function LiveTokenPage() {
  const { token } = useParams<{ token: string }>()
  return <LivePage token={token} />
}
