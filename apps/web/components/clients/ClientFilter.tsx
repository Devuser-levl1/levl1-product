'use client'

import { Building2 } from 'lucide-react'
import { Select } from '@/components/screen/ui'
import { lv, space } from '@/lib/screen/ui/tokens'
import { CLIENT_NONE } from '@/store/appStore'
import { useClients } from '@/hooks/useClients'

/** Shared client filter for Positions / Candidates / Sessions. Hidden for company accounts and agencies with no clients. */
export function ClientFilter() {
  const { enabled, clients, filter, setFilter } = useClients()
  if (!enabled || clients.length === 0) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: space[2] }}>
      <Building2 size={14} color={lv.textMuted} aria-hidden="true" />
      <Select aria-label="Filter by client" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ minWidth: 170, width: 'auto' }}>
        <option value="">All clients</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value={CLIENT_NONE}>No client assigned</option>
      </Select>
    </div>
  )
}
