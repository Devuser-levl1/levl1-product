import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { sanitizePersona, type Persona } from './persona'

// Server-side persona library: every *.json under lib/screen/harness/personas.
const DIR = path.join(process.cwd(), 'lib', 'screen', 'harness', 'personas')

export function loadPersonas(): Persona[] {
  let files: string[] = []
  try { files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort() } catch { return [] }
  const out: Persona[] = []
  for (const f of files) {
    try { const p = sanitizePersona(JSON.parse(readFileSync(path.join(DIR, f), 'utf8'))); if (p) out.push(p) }
    catch (e) { console.error(JSON.stringify({ evt: 'harness_persona_invalid', file: f, detail: e instanceof Error ? e.message : String(e) })) }
  }
  return out
}
export const getPersona = (id: string) => loadPersonas().find((p) => p.id === id) ?? null

/** INTERVIEW_HARNESS_ENABLED=0 switches the harness off (it also needs the sandbox). */
export const harnessEnabled = () => (process.env.INTERVIEW_HARNESS_ENABLED ?? '1').trim() !== '0'
