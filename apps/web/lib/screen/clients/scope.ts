import { prisma } from '@/lib/prisma'
import { effectiveAccountType } from '@/lib/screen/account-type'

// ── Agency → Client (sub-org) scoping, slice 1 ──────────────────────────────
// The AGENCY is the tenant and the security boundary; a Client is a segment
// inside it. Every query filters by agencyId FIRST, then optionally narrows to
// one client. Slice 1 segments only through Position.clientId (no migration):
// candidates / interviews / Solve rows reach their client via their position.
//
// Built to extend: the later shared scope `{ agencyId, clientIds | null }`
// (client-only logins) replaces `clientId` here with an id list, and when
// Candidate / Interview / StageUsageEvent gain their own clientId + agencyId the
// `position: positionScope(...)` relation filters become direct column filters.

/** Agency accounts (and legacy null) hire for clients; company accounts don't. */
export function clientRequired(accountType: unknown): boolean {
  return effectiveAccountType(accountType) === 'agency'
}

/** The client, only if it belongs to this agency. Never trust a client id from the request. */
export function agencyClient(agencyId: string, clientId: unknown) {
  if (typeof clientId !== 'string' || !clientId) return Promise.resolve(null)
  return prisma.client.findFirst({ where: { id: clientId, agencyId } })
}

/**
 * Position filter: agency first, then the client segment.
 * clientId undefined = all of the agency's positions; null = positions with no client.
 */
export function positionScope(agencyId: string, clientId?: string | null) {
  return clientId === undefined ? { agencyId } : { agencyId, clientId }
}
