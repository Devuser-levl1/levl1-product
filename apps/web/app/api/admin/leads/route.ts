import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/adminAuth'
import { leads } from '@/lib/admin/data'

export const dynamic = 'force-dynamic'

// GET — try-it-live demo leads (Screen + Solve) and "Talk to us" requests.
// ?format=csv&kind=demo|requests downloads a spreadsheet.
export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req); if (denied) return denied
  const data = await leads()
  const q = new URL(req.url).searchParams
  if (q.get('format') !== 'csv') return NextResponse.json(data)
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const kind = q.get('kind') === 'requests' ? 'requests' : 'demo'
  const rows = kind === 'demo'
    ? [['Name', 'Work email', 'Product', 'Role tried', 'Marketing consent', 'Captured at'], ...data.demo.map((l) => [l.name, l.email, l.product, l.role, l.marketingConsent ? 'yes' : 'no', l.at.toISOString()])]
    : [['Name', 'Email', 'Company', 'Role', 'Team size', 'Message', 'Received at'], ...data.requests.map((r) => [r.name, r.email, r.company, r.role, r.teamSize, r.message, r.at.toISOString()])]
  return new NextResponse(rows.map((r) => r.map(esc).join(',')).join('\n'), {
    headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="levl1-${kind === 'demo' ? 'demo-leads' : 'demo-requests'}-${new Date().toISOString().slice(0, 10)}.csv"` },
  })
}
