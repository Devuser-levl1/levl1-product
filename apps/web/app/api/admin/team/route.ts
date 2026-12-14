import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { adminIdentity, requireOwner } from '@/lib/adminAuth'
import { adminAllowlist, isEnvOwner } from '@/lib/admin/session'
import { auditAdmin, validEmail } from '@/lib/admin/team'
import { sendEmail } from '@/lib/emailService'
import { appUrl } from '@/lib/screen/app-url'

export const dynamic = 'force-dynamic'

// Admin console team. GET: any admin. POST / PATCH / DELETE: owners only.
// Permanent owners come from env ADMIN_EMAILS and can't be changed here.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

export async function GET(req: NextRequest) {
  const me = await adminIdentity(req)
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const [members, audit] = await Promise.all([
    prisma.adminUser.findMany({ where: { removedAt: null }, orderBy: [{ role: 'desc' }, { createdAt: 'asc' }] }),
    prisma.adminAuditEvent.findMany({ where: { NOT: { action: { startsWith: 'economics_' } } }, /* cost changes are for owners only */ orderBy: { createdAt: 'desc' }, take: 100 }),
  ])
  return NextResponse.json({
    me: { email: me.method === 'token' ? 'Emergency token session' : me.email, role: me.role },
    permanentOwners: adminAllowlist(),
    members: members.map((m) => ({ id: m.id, email: m.email, name: m.name, role: m.role, addedBy: m.addedBy, lastLoginAt: m.lastLoginAt, createdAt: m.createdAt })),
    audit: audit.map((a) => ({ id: a.id, actor: a.actor, action: a.action, target: a.target, detail: a.detail, at: a.createdAt })),
  })
}

export async function POST(req: NextRequest) {
  const g = await requireOwner(req); if ('denied' in g) return g.denied
  const actor = g.who.method === 'token' ? 'break-glass' : g.who.email
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; name?: unknown; role?: unknown }
  const email = String(body.email ?? '').trim().toLowerCase()
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) || null : null
  const role = body.role === 'owner' ? 'owner' : 'admin'
  if (!validEmail(email)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  if (isEnvOwner(email)) return NextResponse.json({ error: 'That email is already a permanent owner (ADMIN_EMAILS).' }, { status: 409 })
  const existing = await prisma.adminUser.findUnique({ where: { email } })
  if (existing && !existing.removedAt) return NextResponse.json({ error: 'That person is already on the admin team.' }, { status: 409 })
  const member = existing
    ? await prisma.adminUser.update({ where: { email }, data: { name: name ?? existing.name, role, addedBy: actor, removedAt: null, removedBy: null } })
    : await prisma.adminUser.create({ data: { email, name, role, addedBy: actor } })
  await auditAdmin(actor, 'member_added', email, { role, readded: !!existing })

  // Tell them how to get in (no password — they sign in with an email code).
  let emailed = false
  if (process.env.RESEND_API_KEY) {
    try {
      const url = `${appUrl()}/admin/login`
      await sendEmail({
        to: email,
        subject: 'You have been added to the Levl1 admin console',
        html: `<div style="font-family:Inter,system-ui,sans-serif;font-size:14px;color:#111114;line-height:1.6">
          <p>Hi${name ? ` ${esc(name.split(' ')[0])}` : ''},</p>
          <p>${esc(actor === 'break-glass' ? 'A Levl1 admin' : actor)} added you to the Levl1 internal admin console as ${role === 'owner' ? 'an <strong>owner</strong> (you can also manage the team)' : 'an <strong>admin</strong>'}.</p>
          <p>There is no password. Go to <a href="${url}">${esc(url)}</a>, enter this email address, and type the 6-digit code we send you.</p>
          <p style="color:#71717A">If you weren't expecting this, you can ignore it.</p></div>`,
      })
      emailed = true
    } catch (e) { console.error('[admin/team] invite email failed:', e instanceof Error ? e.message : e) }
  }
  return NextResponse.json({ ok: true, member: { id: member.id, email: member.email, role: member.role }, emailed })
}

async function ownersLeft(excludingId?: string) {
  const team = await prisma.adminUser.count({ where: { removedAt: null, role: 'owner', ...(excludingId ? { id: { not: excludingId } } : {}) } })
  return team + adminAllowlist().filter((e) => !e.startsWith('@')).length
}

export async function PATCH(req: NextRequest) {
  const g = await requireOwner(req); if ('denied' in g) return g.denied
  const actor = g.who.method === 'token' ? 'break-glass' : g.who.email
  const body = (await req.json().catch(() => ({}))) as { id?: unknown; role?: unknown }
  const role = body.role === 'owner' ? 'owner' : 'admin'
  const m = await prisma.adminUser.findFirst({ where: { id: String(body.id ?? ''), removedAt: null } })
  if (!m) return NextResponse.json({ error: 'Team member not found.' }, { status: 404 })
  if (m.role === role) return NextResponse.json({ ok: true })
  if (role === 'admin' && (await ownersLeft(m.id)) === 0) return NextResponse.json({ error: 'There must always be at least one owner.' }, { status: 409 })
  await prisma.adminUser.update({ where: { id: m.id }, data: { role } })
  await auditAdmin(actor, 'role_changed', m.email, { from: m.role, to: role })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const g = await requireOwner(req); if ('denied' in g) return g.denied
  const actor = g.who.method === 'token' ? 'break-glass' : g.who.email
  const id = new URL(req.url).searchParams.get('id') ?? ''
  const m = await prisma.adminUser.findFirst({ where: { id, removedAt: null } })
  if (!m) return NextResponse.json({ error: 'Team member not found.' }, { status: 404 })
  if (m.email === g.who.email) return NextResponse.json({ error: 'You can\'t remove yourself. Ask another owner.' }, { status: 409 })
  if (m.role === 'owner' && (await ownersLeft(m.id)) === 0) return NextResponse.json({ error: 'There must always be at least one owner.' }, { status: 409 })
  await prisma.adminUser.update({ where: { id: m.id }, data: { removedAt: new Date(), removedBy: actor } })
  await auditAdmin(actor, 'member_removed', m.email, { role: m.role })
  return NextResponse.json({ ok: true })
}
