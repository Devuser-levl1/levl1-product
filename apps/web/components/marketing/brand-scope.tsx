import { Fraunces } from 'next/font/google'

// Levl1 brand system (the pilot-deck look): white paper, near-black ink, ONE
// indigo accent, Fraunces display + Inter body, indigo brand bar on the left.
// Tokens live in app/(marketing)/marketing.css (".mk-brand" block) as overrides
// of the shared --mk-* tokens, so every marketing component picks them up with
// no per-component styling. Wrap a page in <BrandScope> to opt it in; the nav,
// footer and modals of that page follow via .mk-root:has(.mk-brand).
// next/font self-hosts Fraunces at build time — no runtime Google request.
const fraunces = Fraunces({ subsets: ['latin'], axes: ['opsz'], display: 'swap', variable: '--font-fraunces' })

export function BrandScope({ children }: { children: React.ReactNode }) {
  return <div className={`mk-brand ${fraunces.variable}`}>{children}</div>
}

/** Browser-chrome colour for brand pages (white paper, both schemes). */
export const BRAND_VIEWPORT = { themeColor: '#ffffff' }
