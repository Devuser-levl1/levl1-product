'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, Button, Field, Input } from '@/components/screen/ui'
import { ScreenLogo } from '@/components/screen/brand/ScreenLogo'

// Internal admin console sign-in: team email → one-time code (no password).
// The shared emergency token is a fallback for when email delivery is down.
export default function AdminLogin() {
  const router = useRouter()
  const [step, setStep] = useState<'email' | 'code' | 'token'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  async function post(url: string, body: unknown) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error || 'Something went wrong. Try again.')
    return d
  }

  async function requestCode(e?: React.FormEvent) {
    e?.preventDefault(); setBusy(true); setError(null)
    try { const d = await post('/api/admin/otp/request', { email }); setNote(d.message); setStep('code') }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/api/admin/otp/verify', { email, code }); router.push('/admin'); router.refresh() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false) }
  }
  async function useToken(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null)
    try { await post('/api/admin/login', { token }); router.push('/admin'); router.refresh() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false) }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--lv-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: 'var(--lv-font-sans)' }}>
      <div style={{ width: '100%', maxWidth: 380 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 20 }}><ScreenLogo height={28} tone="auto" /></div>
        <div className="lv-card" style={{ padding: 24, boxShadow: 'none' }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, color: 'var(--lv-text)', margin: '0 0 4px', fontFamily: 'var(--lv-font-display)' }}>Admin console</h1>
          <p style={{ fontSize: 13, color: 'var(--lv-text-muted)', margin: '0 0 18px' }}>Levl1 team only. Access is by invitation: an owner adds you under Admin team, then you sign in here with your work email — no password.</p>

          {step === 'email' && (
            <form onSubmit={requestCode} style={{ display: 'grid', gap: 14 }}>
              <Field label="Work email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@levl1.io" /></Field>
              <Button type="submit" loading={busy} fullWidth disabled={!email.includes('@')}>Email me a sign-in code</Button>
            </form>
          )}
          {step === 'code' && (
            <form onSubmit={verify} style={{ display: 'grid', gap: 14 }}>
              {note && <Alert tone="info">{note}</Alert>}
              <Field label="6-digit code" hint={`Sent to ${email}. It expires in 10 minutes.`}>
                <Input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="123456" style={{ letterSpacing: 6, fontSize: 18 }} />
              </Field>
              <Button type="submit" loading={busy} fullWidth disabled={code.length !== 6}>Sign in</Button>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                <button type="button" className="lv-btn lv-btn--tertiary lv-btn--sm" onClick={() => { setStep('email'); setCode(''); setError(null) }}>Use a different email</button>
                <button type="button" className="lv-btn lv-btn--tertiary lv-btn--sm" onClick={() => requestCode()} disabled={busy}>Resend code</button>
              </div>
            </form>
          )}
          {step === 'token' && (
            <form onSubmit={useToken} style={{ display: 'grid', gap: 14 }}>
              <Alert tone="warning">Emergency access with the shared token. Every use is logged; the session lasts 2 hours.</Alert>
              <Field label="Emergency token"><Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
              <Button type="submit" variant="secondary" loading={busy} fullWidth disabled={!token}>Sign in with token</Button>
              <button type="button" className="lv-btn lv-btn--tertiary lv-btn--sm" onClick={() => { setStep('email'); setError(null) }}>Back to email sign-in</button>
            </form>
          )}
          {error && <Alert tone="danger" style={{ marginTop: 14 }}>{error}</Alert>}
        </div>
        {step !== 'token' && (
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <button type="button" onClick={() => { setStep('token'); setError(null) }} style={{ all: 'unset', cursor: 'pointer', fontSize: 12, color: 'var(--lv-text-subtle)' }}>Email not arriving? Use the emergency token</button>
          </div>
        )}
      </div>
    </div>
  )
}
