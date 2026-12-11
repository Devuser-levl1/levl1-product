import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { isEnvOwner } from './session'

// ── Admin console team: who may sign in, with what role (server) ───────────
//   env ADMIN_EMAILS  → permanent owners (bootstrap + safety net)
//   AdminUser rows    → team members added in the console (owner | admin)
// Owners manage the team; admins use the console. Every login and team change
// is written to AdminAuditEvent.

export type AdminRole = 'owner' | 'admin'
export interface AdminAccess { role: AdminRole; source: 'env' | 'team'; name: string | null }

const norm = (e: string) => e.trim().toLowerCase()
export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)

/** Can this email use the admin console right now? null = no. */
export async function adminAccess(email: string | null | undefined): Promise<AdminAccess | null> {
  if (!email) return null
  const e = norm(email)
  if (!validEmail(e)) return null
  if (isEnvOwner(e)) return { role: 'owner', source: 'env', name: null }
  const u = await prisma.adminUser.findUnique({ where: { email: e }, select: { role: true, name: true, removedAt: true } }).catch(() => null)
  if (!u || u.removedAt) return null
  return { role: u.role === 'owner' ? 'owner' : 'admin', source: 'team', name: u.name }
}

/** Persisted audit trail (also logged as one JSON line). Never throws. */
export async function auditAdmin(actor: string, action: string, target?: string | null, detail?: Record<string, unknown>) {
  console.info(JSON.stringify({ evt: `admin_${action}`, actor, target: target ?? null, ...(detail ?? {}), at: new Date().toISOString() }))
  await prisma.adminAuditEvent.create({ data: { actor, action, target: target ?? null, ...(detail ? { detail: detail as Prisma.InputJsonValue } : {}) } })
    .catch((e) => console.error('[admin-audit] write failed', e instanceof Error ? e.message : e))
}

export async function markAdminLogin(email: string) {
  await prisma.adminUser.updateMany({ where: { email: norm(email), removedAt: null }, data: { lastLoginAt: new Date() } }).catch(() => {})
}
