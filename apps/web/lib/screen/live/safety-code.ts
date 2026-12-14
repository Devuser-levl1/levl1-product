// ── Security code for the live call (isomorphic, no DOM) ───────────────────
// Browsers find each other through our server. If that server were compromised
// it could hand each side the attacker's keys and sit in the middle. People can
// detect that by reading a short code to each other: it is derived from both
// browsers' encryption key fingerprints, so it only matches when nobody is
// in between.
//
// A short code needs a commitment (as in ZRTP): without one, an attacker could
// generate keys until the two halves show the same digits. Here the initiator
// commits to a random nonce before seeing the other side's, so an attacker gets
// ONE guess in a million per attempt, and every new attempt visibly changes the
// code and clears "checked".
//
//   initiator → commit  H(nonceI, fpI)
//   responder → nonceR
//   initiator → nonceI            (responder verifies the commitment)
//   both        code = H(fpI, fpR, nonceI, nonceR) → 6 digits
//
// What it does NOT prove: that the page itself is honest (it comes from our
// server), or anything about the recording and transcript, which the server
// handles by design. Never describe the product as end-to-end encrypted.

export type SasMessage = { k: 'need' } | { k: 'commit'; c: string } | { k: 'nonce'; n: string } | { k: 'reveal'; n: string }
export const MAX_ROUNDS = 5

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
const sha = async (...parts: string[]) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts))))
const nonce = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)

/** Every key fingerprint in an SDP. The browser refuses a connection whose real key isn't one of these. */
export function fingerprints(sdp: string | null | undefined): string {
  const all = Array.from((sdp ?? '').matchAll(/^a=fingerprint:\s*(\S+)\s+(\S+)\s*$/gim), (m) => `${m[1].toLowerCase()} ${m[2].toUpperCase()}`)
  return Array.from(new Set(all)).sort().join('|')
}

export const commitment = async (n: string, fp: string) => hex(await sha('levl1-sas-commit', n, fp))
export async function codeFrom(fpI: string, fpR: string, nI: string, nR: string): Promise<string> {
  const h = await sha('levl1-sas-code', fpI, fpR, nI, nR)
  const n = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0
  const d = String(n % 1_000_000).padStart(6, '0')
  return `${d.slice(0, 3)} ${d.slice(3)}`
}

/** One pair's exchange over their data channel. Messages are handled strictly in order. */
export class CodeExchange {
  private mine = ''
  private theirCommit: string | null = null
  private state: 'idle' | 'committed' | 'answered' | 'done' = 'idle'
  private rounds = 0
  private chain: Promise<void> = Promise.resolve()

  constructor(private o: {
    initiator: boolean; mine: string; theirs: string      // key fingerprints
    send: (m: SasMessage) => void
    done: (code: string) => void
    reset: () => void                                     // a new round began: any earlier code no longer counts
    failed: (why: string) => void
  }) {}

  /** Channel is open. `have` = a code already stands for these exact keys (a reconnect). */
  start(have: boolean) { this.run(async () => { if (have) { this.state = 'done'; return } if (this.o.initiator) await this.commit(); else this.o.send({ k: 'need' }) }) }
  receive(m: SasMessage) { this.run(() => this.on(m)) }
  /** Resolves when everything received so far has been handled (tests). */
  settled() { return this.chain }

  private run(f: () => Promise<void>) { this.chain = this.chain.then(f).catch((e) => this.o.failed(e instanceof Error ? e.message : String(e))) }
  private newRound() {
    if (!this.o.mine || !this.o.theirs) throw new Error('missing key fingerprint')
    if (++this.rounds > MAX_ROUNDS) { this.state = 'idle'; this.o.reset(); throw new Error('too many attempts') }
    this.o.reset()
  }
  private async commit() {
    this.newRound()
    this.mine = nonce()
    this.o.send({ k: 'commit', c: await commitment(this.mine, this.o.mine) })
    this.state = 'committed'
  }
  private async on(m: SasMessage) {
    if (this.o.initiator) {
      if (m.k === 'need') { if (this.state !== 'committed') await this.commit(); return }
      // Only the FIRST nonce after our commitment counts; revealing ends the round.
      if (m.k === 'nonce' && this.state === 'committed' && isHex64(m.n)) {
        this.state = 'done'
        this.o.send({ k: 'reveal', n: this.mine })
        this.o.done(await codeFrom(this.o.mine, this.o.theirs, this.mine, m.n))
      }
      return
    }
    if (m.k === 'commit' && isHex64(m.c)) {
      this.newRound()
      this.theirCommit = m.c; this.mine = nonce(); this.state = 'answered'
      this.o.send({ k: 'nonce', n: this.mine })
    } else if (m.k === 'reveal' && this.state === 'answered' && isHex64(m.n)) {
      this.state = 'idle'
      if (await commitment(m.n, this.o.theirs) !== this.theirCommit) throw new Error('commitment does not match')
      this.state = 'done'
      this.o.done(await codeFrom(this.o.theirs, this.o.mine, m.n, this.mine))
    }
  }
}
