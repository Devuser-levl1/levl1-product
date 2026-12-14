// ── ICE servers for the interview room (server-only) ───────────────────────
// STUN finds a direct path on most networks. Strict office / mobile networks
// need a TURN relay, which costs money per GB, so it is OPT-IN:
//   INTERVIEW_TURN=twilio          short-lived relay credentials from the Twilio
//                                  account already used for WhatsApp
//   INTERVIEW_TURN_URLS + INTERVIEW_TURN_USERNAME + INTERVIEW_TURN_CREDENTIAL
//                                  any other relay (comma-separated urls)
//   INTERVIEW_STUN_URLS            override the default public STUN
// No relay configured or the provider failing is REPORTED to the interviewer
// (relay: false), never hidden.

export interface IceServer { urls: string | string[]; username?: string; credential?: string }
export interface IceConfig { iceServers: IceServer[]; relay: boolean; relayProblem: string | null }

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const TTL_SECS = 4 * 3600
let cache: { at: number; cfg: IceConfig } | null = null

export async function iceConfig(): Promise<IceConfig> {
  const stun = list(process.env.INTERVIEW_STUN_URLS)
  const base: IceServer[] = [{ urls: stun.length ? stun : ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]

  const urls = list(process.env.INTERVIEW_TURN_URLS)
  if (urls.length && process.env.INTERVIEW_TURN_USERNAME && process.env.INTERVIEW_TURN_CREDENTIAL) {
    return { iceServers: [...base, { urls, username: process.env.INTERVIEW_TURN_USERNAME, credential: process.env.INTERVIEW_TURN_CREDENTIAL }], relay: true, relayProblem: null }
  }
  if (process.env.INTERVIEW_TURN?.trim().toLowerCase() !== 'twilio') return { iceServers: base, relay: false, relayProblem: null }

  if (cache && Date.now() - cache.at < 30 * 60_000) return cache.cfg
  const sid = process.env.TWILIO_ACCOUNT_SID, auth = process.env.TWILIO_AUTH_TOKEN
  if (!sid || !auth) return { iceServers: base, relay: false, relayProblem: 'Twilio is not configured' }
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Tokens.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ Ttl: String(TTL_SECS) }), signal: AbortSignal.timeout(6000),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    const d = await r.json() as { ice_servers?: { url?: string; urls?: string; username?: string; credential?: string }[] }
    const servers = (d.ice_servers ?? []).map((s) => ({ urls: (s.urls ?? s.url) as string, ...(s.username ? { username: s.username, credential: s.credential } : {}) })).filter((s) => s.urls)
    if (!servers.some((s) => s.username)) throw new Error('no relay in response')
    cache = { at: Date.now(), cfg: { iceServers: servers, relay: true, relayProblem: null } }
    return cache.cfg
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    console.error(JSON.stringify({ evt: 'live_relay_unavailable', provider: 'twilio', detail: why.slice(0, 160) }))
    return { iceServers: base, relay: false, relayProblem: 'The video relay is not responding' }
  }
}
