'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { LayoutDashboard, Mic, Code2, Users2, Building2, Megaphone, HeartPulse, LifeBuoy, FlaskConical, TestTubes, LogOut, UserCog, Scale } from 'lucide-react'
import { ScreenLogo } from '@/components/screen/brand/ScreenLogo'
import { PRODUCTS } from '@/config/site'

// ── Internal admin console kit ─────────────────────────────────────────────
// Screen design system tokens (warm paper, indigo accent, light + dark).
// The funnel nav is driven by config/site PRODUCTS — the one place the
// Screen → Solve → Interview product names and status live.

type NavItem = { href: string; label: string; icon: React.ReactNode; badge?: string; ownerOnly?: boolean }
const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const NAV: { group: string | null; items: NavItem[] }[] = [
  { group: null, items: [{ href: '/admin', label: 'Overview', icon: <LayoutDashboard {...ICON} /> }] },
  { group: 'Funnel', items: [
    { href: '/admin/screen', label: PRODUCTS.screen.name, icon: <Mic {...ICON} />, badge: `Stage ${PRODUCTS.screen.stage}` },
    { href: '/admin/solve', label: PRODUCTS.takeHome.name, icon: <Code2 {...ICON} />, badge: `Stage ${PRODUCTS.takeHome.stage}` },
    { href: '/admin/interview', label: PRODUCTS.liveInterview.name, icon: <Users2 {...ICON} />, badge: PRODUCTS.liveInterview.status === 'soon' ? 'Soon' : `Stage ${PRODUCTS.liveInterview.stage}` },
  ] },
  { group: 'Customers', items: [{ href: '/admin/agencies', label: 'Accounts', icon: <Building2 {...ICON} /> }] },
  { group: 'Growth', items: [{ href: '/admin/leads', label: 'Leads', icon: <Megaphone {...ICON} /> }] },
  // Costs and margins: owners only (the API enforces it; hiding the link is just tidy).
  { group: 'Business', items: [{ href: '/admin/economics', label: 'Costs & margins', icon: <Scale {...ICON} />, ownerOnly: true }] },
  { group: 'Operations', items: [
    { href: '/admin/ops', label: 'Report health', icon: <HeartPulse {...ICON} /> },
    { href: '/admin/support', label: 'Support inbox', icon: <LifeBuoy {...ICON} /> },
    { href: '/admin/interview-sandbox', label: 'Interview sandbox', icon: <FlaskConical {...ICON} /> },
    { href: '/admin/interview-harness', label: 'Test harness', icon: <TestTubes {...ICON} /> },
  ] },
  { group: 'Settings', items: [{ href: '/admin/team', label: 'Admin team', icon: <UserCog {...ICON} /> }] },
]

const isActive = (path: string, href: string) => (href === '/admin' ? path === '/admin' : path === href || path.startsWith(`${href}/`))

/** Page frame: sidebar nav + content. `onSignOut` is accepted for older callers (ignored). */
export function Shell({ children, title, subtitle, actions }: { children: React.ReactNode; onSignOut?: () => void; title?: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode }) {
  const path = usePathname() ?? '/admin'
  const router = useRouter()
  const [me, setMe] = useState<{ email: string; method: string; role?: string } | null>(null)
  useEffect(() => {
    fetch('/api/admin/me', { cache: 'no-store' }).then((r) => {
      if (r.status === 401) { router.replace('/admin/login'); return null }
      return r.ok ? r.json() : null
    }).then((d) => d && setMe(d)).catch(() => {})
  }, [router])
  async function signOut() {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {})
    router.push('/admin/login'); router.refresh()
  }
  return (
    <div className="adm-root">
      {/* Raw CSS (selectors contain quotes) — injected as-is so server and client HTML match. */}
      <style dangerouslySetInnerHTML={{ __html: ADMIN_CSS }} />
      <aside className="adm-side" aria-label="Admin navigation">
        <Link href="/admin" className="adm-brand"><ScreenLogo height={22} tone="auto" /><span>Admin</span></Link>
        <nav className="adm-nav">
          {NAV.map((g) => ({ ...g, items: g.items.filter((it) => !it.ownerOnly || me?.role === 'owner') })).filter((g) => g.items.length).map((g, i) => (
            <div key={i} className="adm-group">
              {g.group && <div className="adm-group-label">{g.group}</div>}
              {g.items.map((it) => (
                <Link key={it.href} href={it.href} className={`adm-link${isActive(path, it.href) ? ' is-active' : ''}`} aria-current={isActive(path, it.href) ? 'page' : undefined}>
                  {it.icon}<span>{it.label}</span>{it.badge && <em>{it.badge}</em>}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="adm-me">
          {me && <div className="adm-me-email" title={me.method === 'token' ? 'Signed in with the emergency token' : undefined}>{me.method === 'token' ? 'Emergency token session' : me.email}</div>}
          <button type="button" onClick={signOut} className="lv-btn lv-btn--tertiary lv-btn--sm"><LogOut size={14} aria-hidden="true" /> Sign out</button>
        </div>
      </aside>
      <main className="adm-main">
        {(title || actions) && (
          <header className="adm-head">
            <div>
              {title && <h1>{title}</h1>}
              {subtitle && <p>{subtitle}</p>}
            </div>
            {actions && <div className="adm-actions">{actions}</div>}
          </header>
        )}
        {children}
      </main>
    </div>
  )
}

export function Metric({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="adm-metric">
      <div className="adm-metric-label">{label}</div>
      <div className="adm-metric-value">{value}</div>
      {hint && <div className="adm-metric-hint">{hint}</div>}
    </div>
  )
}

export function SectionTitle({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return <div className="adm-section"><h2>{children}</h2>{actions}</div>
}

export function Card({ children, pad }: { children: React.ReactNode; pad?: boolean }) {
  return <div className="adm-card" style={pad ? { padding: 16 } : undefined}>{children}</div>
}

/** head items: a label, or { num: label } to right-align it over a numeric column. */
export function Table({ head, children }: { head: (string | { num: string })[]; children: React.ReactNode }) {
  return (
    <div className="adm-table-wrap">
      <table className="adm-table">
        <thead><tr>{head.map((h, i) => (typeof h === 'string' ? <th key={i} scope="col">{h}</th> : <th key={i} scope="col" style={{ textAlign: 'right' }}>{h.num}</th>))}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function Td({ children, colSpan, numeric }: { children: React.ReactNode; colSpan?: number; numeric?: boolean }) {
  return <td colSpan={colSpan} className={numeric ? 'adm-num' : undefined}>{children}</td>
}

type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'
export function Pill({ tone = 'neutral', children, title }: { tone?: Tone; children: React.ReactNode; title?: string }) {
  return <span className={`lv-badge lv-badge--${tone}`} title={title}>{children}</span>
}

export function PlanBadge({ plan }: { plan: string }) {
  const tone: Record<string, Tone> = { trial: 'warning', starter: 'brand', professional: 'success', enterprise: 'info', expired: 'danger' }
  return <Pill tone={tone[plan] ?? 'neutral'}>{plan}</Pill>
}

const STATUS_TONE: Record<string, Tone> = {
  completed: 'success', ready: 'success', submitted: 'success',
  scheduled: 'brand', in_progress: 'warning', interviewing: 'warning', started: 'warning', generating: 'info',
  invited: 'neutral', pending: 'neutral', not_started: 'neutral',
  failed: 'danger', interrupted: 'danger', cancelled: 'neutral', expired: 'neutral', no_show: 'neutral', withdrawn: 'danger', terminated: 'warning', live: 'warning',
}
export function StatusBadge({ status }: { status: string }) {
  return <Pill tone={STATUS_TONE[status] ?? 'neutral'}>{status.replace(/_/g, ' ')}</Pill>
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="adm-empty">{children}</div>
}

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`
export const ago = (iso: string | null) => {
  if (!iso) return '—'
  const d = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(d / 60000)
  if (mins < 60) return mins <= 1 ? 'Just now' : `${mins} min ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} h ago`
  const days = Math.floor(d / 86400000)
  if (days === 1) return 'Yesterday'
  if (days < 30) return `${days} d ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

const ADMIN_CSS = `
.adm-root{--adm-series:#4F46E5;--adm-grid:var(--lv-border);min-height:100vh;display:flex;background:var(--lv-bg);color:var(--lv-text-body);font-family:var(--lv-font-sans)}
.adm-side{width:232px;flex-shrink:0;border-right:1px solid var(--lv-border);background:var(--lv-surface);display:flex;flex-direction:column;position:sticky;top:0;height:100vh}
.adm-brand{display:flex;align-items:center;gap:8px;padding:18px 16px 14px;text-decoration:none;color:var(--lv-text);font-weight:600;font-size:13px}
.adm-brand span{color:var(--lv-text-muted);font-weight:500;border-left:1px solid var(--lv-border);padding-left:8px}
.adm-nav{flex:1;overflow:auto;padding:4px 10px 12px}
.adm-group{margin-bottom:12px}
.adm-group-label{font-size:11px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--lv-text-subtle);padding:8px 8px 4px}
.adm-link{display:flex;align-items:center;gap:9px;padding:7px 8px;border-radius:6px;font-size:13.5px;color:var(--lv-text-body);text-decoration:none}
.adm-link:hover{background:var(--lv-surface-sunken)}
.adm-link.is-active{background:var(--lv-brand-soft);color:var(--lv-brand-text);font-weight:600}
.adm-link em{margin-left:auto;font-style:normal;font-size:11px;color:var(--lv-text-subtle)}
.adm-me{border-top:1px solid var(--lv-border);padding:12px 14px;display:grid;gap:6px}
.adm-me-email{font-size:12px;color:var(--lv-text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.adm-main{flex:1;min-width:0;padding:28px 32px 48px;max-width:1240px}
.adm-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:20px}
.adm-head h1{font-family:var(--lv-font-display);font-size:24px;font-weight:600;color:var(--lv-text);margin:0}
.adm-head p{margin:4px 0 0;font-size:13.5px;color:var(--lv-text-muted)}
.adm-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.adm-section{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:28px 0 10px}
.adm-section h2{font-size:15px;font-weight:600;color:var(--lv-text);margin:0}
.adm-card{background:var(--lv-surface);border:1px solid var(--lv-border);border-radius:8px;overflow:hidden}
.adm-metric{background:var(--lv-surface);border:1px solid var(--lv-border);border-radius:8px;padding:14px 16px}
.adm-metric-label{font-size:12px;color:var(--lv-text-muted)}
.adm-metric-value{font-family:var(--lv-font-display);font-size:26px;font-weight:600;color:var(--lv-text);margin-top:4px;font-variant-numeric:tabular-nums}
.adm-metric-hint{font-size:12px;color:var(--lv-text-subtle);margin-top:2px}
.adm-table-wrap{overflow-x:auto}
.adm-table{width:100%;border-collapse:collapse;font-size:13px}
.adm-table th{text-align:left;padding:10px 14px;color:var(--lv-text-muted);font-weight:600;font-size:12px;border-bottom:1px solid var(--lv-border);background:var(--lv-surface-sunken);white-space:nowrap}
.adm-table td{padding:10px 14px;border-bottom:1px solid var(--lv-border);color:var(--lv-text-body);vertical-align:top}
.adm-table tr:last-child td{border-bottom:0}
.adm-table a{color:var(--lv-brand-text);text-decoration:none;font-weight:500}
.adm-num{text-align:right;font-variant-numeric:tabular-nums}
.adm-empty{padding:28px 16px;text-align:center;color:var(--lv-text-muted);font-size:13px}
.adm-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.adm-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px}
.adm-filters select,.adm-filters input{height:32px;border:1px solid var(--lv-border-control);border-radius:6px;background:var(--lv-surface);color:var(--lv-text-body);padding:0 10px;font-size:13px}
/* chart series: validated steps (dataviz validator) — light #4F46E5, dark #7378F2 */
[data-lv-theme="dark"] .adm-root{--adm-series:#7378F2}
@media screen and (prefers-color-scheme: dark){html[data-lv-app]:not([data-lv-theme="light"]) .adm-root{--adm-series:#7378F2}}
@media (max-width:860px){
  .adm-main .lv-tabs{overflow-x:auto}
  .adm-main .lv-tab{flex-shrink:0;white-space:nowrap}
  .adm-root{flex-direction:column}
  .adm-side{width:auto;height:auto;position:static;border-right:0;border-bottom:1px solid var(--lv-border)}
  .adm-nav{display:flex;gap:4px;overflow-x:auto;padding:0 10px 10px}
  .adm-group{display:flex;gap:4px;margin:0}
  .adm-group-label,.adm-link em,.adm-me-email{display:none}
  .adm-group,.adm-link{flex-shrink:0}
  .adm-link{white-space:nowrap}
  .adm-me{border-top:0;padding:0 14px 10px}
  .adm-main{padding:20px 16px 40px}
}
`
