'use client'

import { useCallback, useEffect, useState } from 'react'
import { Shell, SectionTitle, Card, Table, Td, Pill, Empty, ago } from '../ui'
import { Alert, Button, Field, Input } from '@/components/screen/ui'

interface Member { id: string; email: string; name: string | null; role: 'owner' | 'admin'; addedBy: string; lastLoginAt: string | null; createdAt: string }
interface Audit { id: string; actor: string; action: string; target: string | null; detail: Record<string, unknown> | null; at: string }
interface Team { me: { email: string; role: 'owner' | 'admin' }; permanentOwners: string[]; members: Member[]; audit: Audit[] }

const ACTION: Record<string, string> = {
  login: 'Signed in', login_failed: 'Failed sign-in', logout: 'Signed out', token_login: 'Emergency token sign-in',
  member_added: 'Added', member_removed: 'Removed', role_changed: 'Changed role of',
}

export default function AdminTeam() {
  const [t, setT] = useState<Team | null>(null)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<'admin' | 'owner'>('admin')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const load = useCallback(() => fetch('/api/admin/team', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then(setT).catch(() => setT(null)), [])
  useEffect(() => { void load() }, [load])
  const owner = t?.me.role === 'owner'

  async function call(method: string, body?: unknown, qs = '') {
    const r = await fetch(`/api/admin/team${qs}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error || 'Something went wrong.')
    return d
  }
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null)
    try {
      const d = await call('POST', { email, name, role })
      setMsg({ tone: 'success', text: d.emailed ? `${email} added and emailed how to sign in.` : `${email} added. Email isn't configured, so tell them to sign in at /admin/login with this address.` })
      setEmail(''); setName(''); setRole('admin'); void load()
    } catch (err) { setMsg({ tone: 'danger', text: err instanceof Error ? err.message : String(err) }) } finally { setBusy(false) }
  }
  async function changeRole(m: Member, r: 'admin' | 'owner') {
    setMsg(null)
    try { await call('PATCH', { id: m.id, role: r }); void load() } catch (err) { setMsg({ tone: 'danger', text: err instanceof Error ? err.message : String(err) }) }
  }
  async function remove(m: Member) {
    if (!window.confirm(`Remove ${m.email} from the admin console? They lose access immediately.`)) return
    setMsg(null)
    try { await call('DELETE', undefined, `?id=${encodeURIComponent(m.id)}`); void load() } catch (err) { setMsg({ tone: 'danger', text: err instanceof Error ? err.message : String(err) }) }
  }

  return (
    <Shell title="Admin team" subtitle="Levl1 staff who can sign in to this console. No passwords — they sign in with a code sent to their email. Removing someone ends their access immediately.">
      {msg && <Alert tone={msg.tone} style={{ marginBottom: 12 }}>{msg.text}</Alert>}

      {owner ? (
        <Card pad>
          <form onSubmit={add} style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', alignItems: 'end' }}>
            <Field label="Work email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@levl1.io" /></Field>
            <Field label="Name (optional)"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Role">
              <select className="lv-input" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'owner')}>
                <option value="admin">Admin — uses the console</option>
                <option value="owner">Owner — also manages the team</option>
              </select>
            </Field>
            <div><Button type="submit" loading={busy} disabled={!email.includes('@')}>Add to team</Button></div>
          </form>
        </Card>
      ) : t && (
        <Alert tone="info">Only owners can add or remove people. Ask an owner if someone needs access.</Alert>
      )}

      <SectionTitle>Team</SectionTitle>
      <Card>
        <Table head={['Person', 'Role', 'Added by', 'Last sign-in', '']}>
          {t?.permanentOwners.map((e) => (
            <tr key={`env-${e}`}>
              <Td>{e.startsWith('@') ? <>Anyone at <strong>{e}</strong></> : e}</Td>
              <Td><Pill tone="brand">Owner</Pill></Td>
              <Td><span style={{ color: 'var(--lv-text-muted)' }}>Permanent (ADMIN_EMAILS)</span></Td>
              <Td>—</Td><Td>{' '}</Td>
            </tr>
          ))}
          {t?.members.map((m) => (
            <tr key={m.id}>
              <Td>{m.name ? <><strong style={{ color: 'var(--lv-text)', fontWeight: 600 }}>{m.name}</strong><div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{m.email}</div></> : m.email}</Td>
              <Td>{owner && m.email !== t.me.email
                ? <select className="lv-input" style={{ height: 30, width: 'auto' }} value={m.role} onChange={(e) => changeRole(m, e.target.value as 'admin' | 'owner')}><option value="admin">Admin</option><option value="owner">Owner</option></select>
                : <Pill tone={m.role === 'owner' ? 'brand' : 'neutral'}>{m.role === 'owner' ? 'Owner' : 'Admin'}</Pill>}</Td>
              <Td>{m.addedBy}<div style={{ fontSize: 12, color: 'var(--lv-text-muted)' }}>{ago(m.createdAt)}</div></Td>
              <Td>{m.lastLoginAt ? ago(m.lastLoginAt) : 'Never'}</Td>
              <Td>{owner && m.email !== t.me.email && <Button variant="tertiary" size="sm" onClick={() => remove(m)}>Remove</Button>}</Td>
            </tr>
          ))}
          {t && t.members.length === 0 && t.permanentOwners.length === 0 && <tr><Td colSpan={5}><Empty>No one yet.</Empty></Td></tr>}
        </Table>
      </Card>

      <SectionTitle>Activity</SectionTitle>
      <Card>
        <Table head={['When', 'Who', 'What']}>
          {t?.audit.map((a) => (
            <tr key={a.id}>
              <Td>{ago(a.at)}</Td>
              <Td>{a.actor}</Td>
              <Td>{ACTION[a.action] ?? a.action}{a.target && a.target !== a.actor ? ` ${a.target}` : ''}{a.action === 'role_changed' && a.detail ? ` (${String(a.detail.from)} → ${String(a.detail.to)})` : a.action === 'member_added' && a.detail?.role ? ` as ${String(a.detail.role)}` : ''}</Td>
            </tr>
          ))}
          {t && t.audit.length === 0 && <tr><Td colSpan={3}><Empty>No activity yet.</Empty></Td></tr>}
        </Table>
      </Card>
    </Shell>
  )
}
