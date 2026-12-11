// CI entry point for the interviewer test harness (not wired into CI yet).
//   BASE_URL=https://<staging> ADMIN_SECRET_TOKEN=… node scripts/interview-harness.mjs [all|id,id] [production|demo]
// Needs `npm i -D playwright` + `npx playwright install chromium` in the CI image.
// Exits 1 if any persona fails. Prints a JSON summary.
import { chromium } from 'playwright'

const base = process.env.BASE_URL ?? 'http://localhost:3000'
const token = process.env.ADMIN_SECRET_TOKEN
if (!token) { console.error('ADMIN_SECRET_TOKEN is required'); process.exit(2) }
const which = process.argv[2] ?? 'all'
const mode = process.argv[3] === 'demo' ? 'demo' : 'production'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
const login = await page.request.post(`${base}/api/admin/login`, { data: { token } })
if (!login.ok()) { console.error('admin login failed', login.status()); process.exit(2) }
await page.goto(`${base}/admin/interview-harness?auto=${encodeURIComponent(which)}&concurrency=2&mode=${mode}`)
await page.waitForFunction(() => window.__levl1HarnessSuite?.done === true, null, { timeout: 4 * 60 * 60_000, polling: 10_000 })
const suite = await page.evaluate(() => window.__levl1HarnessSuite)
console.log(JSON.stringify({ passed: suite.passed, total: suite.total, runs: suite.runs.map((r) => ({ persona: r.personaId, stage: r.stage, pass: r.summary?.pass ?? false, failed: r.summary?.failed ?? [], error: r.error })) }, null, 2))
await browser.close()
process.exit(suite.passed === suite.total ? 0 : 1)
