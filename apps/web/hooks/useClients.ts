'use client'

import { useCallback, useEffect, useMemo } from 'react'
import { useAppStore, CLIENT_NONE, type ClientRef } from '@/store/appStore'
import { useAccountType } from '@/hooks/useAccountType'

// ── Agency sub-orgs (Clients) on the client side ────────────────────────────
// One shared, lightweight list (GET /api/clients?lite=1, agency-scoped on the
// server) in the app store. Slice 1 segments everything through
// Position.clientId: a candidate / interview belongs to a client through its
// position. When Candidate.clientId lands (later slice) only `clientOfPosition`
// callers need a direct field — the filter API stays the same.

let inflight: Promise<void> | null = null

export function loadClients(force = false): Promise<void> {
  const { clients, setClients } = useAppStore.getState()
  if (clients && !force) return Promise.resolve()
  if (inflight && !force) return inflight
  inflight = fetch('/api/clients?lite=1', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => { if (Array.isArray(d)) setClients(d as ClientRef[]) })
    .catch(() => {})
    .finally(() => { inflight = null })
  return inflight
}

/** The agency's clients + the shared list filter. Company accounts have no clients. */
export function useClients() {
  const clients = useAppStore((s) => s.clients)
  const positions = useAppStore((s) => s.positions)
  const clientFilter = useAppStore((s) => s.clientFilter)
  const setClientFilter = useAppStore((s) => s.setClientFilter)
  const { isCompany } = useAccountType()
  useEffect(() => { if (!clients && !isCompany) void loadClients() }, [clients, isCompany])

  const clientOfPosition = useMemo(() => new Map(positions.map((p) => [p.id, p.clientId ?? null])), [positions])
  // Company accounts never filter (no clients); a stale filter is ignored.
  const active = isCompany ? '' : clientFilter
  const matches = useCallback((positionId: string | undefined | null) => {
    if (!active) return true
    const cid = positionId ? clientOfPosition.get(positionId) ?? null : null
    return active === CLIENT_NONE ? cid === null : cid === active
  }, [active, clientOfPosition])

  return {
    clients: clients ?? [],
    loaded: !!clients,
    enabled: !isCompany,
    filter: active,
    setFilter: setClientFilter,
    /** true when a row on this position passes the current client filter */
    matchesPosition: matches,
    nameOf: (id: string | null | undefined) => (id ? clients?.find((c) => c.id === id)?.name ?? null : null),
    refresh: () => loadClients(true),
  }
}
