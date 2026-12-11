'use client'

import { useState } from 'react'
import Link from 'next/link'
import toast from 'react-hot-toast'
import { Button, Select } from '@/components/screen/ui'
import { lv, space, text } from '@/lib/screen/ui/tokens'
import { useClients } from '@/hooks/useClients'

/**
 * Assign / change which client (agency sub-org) a position belongs to — mainly
 * for older positions created before a client was required. Server validates
 * the client against the agency (PATCH /api/positions/[id]). Agency accounts only.
 */
export function PositionClientField({ positionId, clientId, onSaved }: { positionId: string; clientId: string | null; onSaved: (clientId: string) => void }) {
  const { enabled, loaded, clients, nameOf } = useClients()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(clientId ?? '')
  const [saving, setSaving] = useState(false)
  if (!enabled) return null

  const name = nameOf(clientId)
  async function save() {
    if (!draft || draft === clientId) { setEditing(false); return }
    setSaving(true)
    try {
      const res = await fetch(`/api/positions/${positionId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: draft }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error ?? 'Couldn\'t update the client')
      onSaved(draft); setEditing(false)
      toast.success(`Position assigned to ${nameOf(draft) ?? 'client'}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Couldn\'t update the client')
    } finally { setSaving(false) }
  }

  if (editing) return (
    <div style={{ display: 'flex', alignItems: 'center', gap: space[2], flexWrap: 'wrap' }}>
      <span style={{ fontSize: text.sm, color: lv.textBody, fontWeight: 600 }}>Client</span>
      <Select aria-label="Client for this position" value={draft} onChange={(e) => setDraft(e.target.value)} style={{ width: 'auto', minWidth: 200 }}>
        <option value="">{loaded ? (clients.length ? 'Select a client' : 'No clients yet — add one on the Clients page') : 'Loading clients…'}</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <Button size="sm" onClick={() => void save()} loading={saving} disabled={!draft || draft === clientId}>Save</Button>
      <Button size="sm" variant="ghost" onClick={() => { setDraft(clientId ?? ''); setEditing(false) }} disabled={saving}>Cancel</Button>
    </div>
  )

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: space[2], flexWrap: 'wrap', fontSize: text.sm, color: lv.textBody }}>
      <span style={{ fontWeight: 600 }}>Client</span>
      {clientId
        ? <Link href={`/clients/${clientId}`} style={{ color: lv.text, fontWeight: 600 }}>{name ?? (loaded ? 'Unknown client' : '…')}</Link>
        : <span style={{ color: lv.textMuted }}>No client assigned</span>}
      <Button size="sm" variant={clientId ? 'ghost' : 'secondary'} onClick={() => setEditing(true)}>{clientId ? 'Change' : 'Assign client'}</Button>
    </div>
  )
}
