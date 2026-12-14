import type { Metadata } from 'next'
import { PRODUCTS } from '@/config/site'

// Personal interview links are private: keep them out of search engines and referrers.
export const metadata: Metadata = { title: PRODUCTS.liveInterview.name, robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function LiveTokenLayout({ children }: { children: React.ReactNode }) {
  return children
}
