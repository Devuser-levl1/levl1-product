import { Frame } from './frame'

// Recreated previews of Interview (Stage 3), in light tokens with AA contrast.
// Names and values are made up; the page captions them as illustrative. Each one
// mirrors a screen that exists (components/live).

function Tick({ ok }: { ok: boolean }) {
  return ok
    ? <span className="flex h-4 w-4 flex-none items-center justify-center rounded-full bg-emerald-600 text-[9px] font-bold text-white">✓</span>
    : <span className="h-4 w-4 flex-none rounded-full border-[1.5px] border-dashed border-amber-600" />
}

/** The room: interviewer + candidate video, and the copilot panel beside them. */
export function InterviewCopilotMock() {
  const coverage: [string, boolean][] = [['System design', true], ['Data modeling', true], ['Concurrency', false]]
  return (
    <Frame title="levl1 · interview · copilot" label="Interview room preview: the interviewer and candidate on video, and an AI copilot panel with a suggested follow-up, rubric coverage with concurrency not yet assessed, and identity confirmed by the interviewer.">
      <div className="grid gap-3 bg-zinc-50 p-3 sm:grid-cols-[1fr_1.1fr] sm:p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-1 sm:gap-3">
          <div className="relative flex aspect-[4/3] items-center justify-center rounded-lg bg-zinc-200">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[12px] font-semibold text-zinc-600">RM</span>
            <span className="absolute bottom-1.5 left-1.5 rounded bg-zinc-900/85 px-1.5 py-0.5 text-[9.5px] font-medium text-white">Interviewer</span>
          </div>
          <div className="relative flex aspect-[4/3] items-center justify-center rounded-lg bg-zinc-300">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[12px] font-semibold text-zinc-600">AK</span>
            <span className="absolute bottom-1.5 left-1.5 rounded bg-zinc-900/85 px-1.5 py-0.5 text-[9.5px] font-medium text-white">Candidate</span>
            <span className="absolute right-1.5 top-1.5 rounded bg-white/90 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-zinc-800">24:10</span>
          </div>
        </div>
        <div className="space-y-2.5 rounded-lg border border-zinc-200 bg-white p-3">
          <p className="font-mono text-[10px] font-medium text-indigo-700">COPILOT · ONLY YOU SEE THIS</p>
          <div className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-2">
            <p className="text-[10px] font-medium text-indigo-800">Suggested follow-up</p>
            <p className="mt-0.5 text-[11.5px] leading-snug text-zinc-900">You said the cache is per-region. What happens to in-flight writes during a region failover?</p>
            <p className="mt-1 font-mono text-[9.5px] text-zinc-600">grounded in answer at 21:52</p>
          </div>
          <div>
            <p className="text-[10px] font-medium text-zinc-600">Coverage · shared rubric</p>
            <ul className="mt-1.5 space-y-1.5">
              {coverage.map(([c, ok]) => (
                <li key={c} className="flex items-center gap-2 text-[11.5px] text-zinc-800"><Tick ok={ok} />{c}{!ok && <span className="ml-auto text-[10px] font-medium text-amber-800">not yet assessed</span>}</li>
              ))}
            </ul>
          </div>
          <p className="flex items-center gap-2 border-t border-zinc-200 pt-2 text-[10.5px] text-zinc-700"><span className="h-1.5 w-1.5 flex-none rounded-full bg-emerald-600" />Same person as at Screen, confirmed by you</p>
        </div>
      </div>
    </Frame>
  )
}

/** Résumé questions, as the interviewer sees them before and during the call. */
export function InterviewResumeMock() {
  const qs: [string, string, string, string | null][] = [
    ['In your ledger migration, how did you stop a redelivered event being processed twice?', 'From their résumé · Event-driven design', 'duplicate checks tied to the write, not just a mention of Kafka', 'Led the migration of the payments ledger to event-driven services'],
    ['What have you personally done with Kubernetes in production?', 'Role needs this, résumé doesn’t show it', 'hands-on rollouts or debugging', null],
  ]
  return (
    <Frame title="levl1 · interview · questions for A. Kapoor" label="Résumé questions preview: two questions written for one candidate, each with the reason for asking, the résumé line it comes from where there is one, and what a strong answer includes. Only the interviewer sees it.">
      <div className="p-4 sm:p-5">
        <p className="font-mono text-[10px] font-medium text-indigo-700">ONLY INTERVIEWERS SEE THIS</p>
        <ul className="mt-2 divide-y divide-zinc-200">
          {qs.map(([q, why, listen, quote]) => (
            <li key={q} className="py-3 last:pb-0">
              <p className="text-[12.5px] font-medium leading-snug text-zinc-900">{q}</p>
              <p className="mt-1 text-[10.5px] text-zinc-600">{why}</p>
              {quote && <p className="mt-1 font-mono text-[10px] leading-relaxed text-zinc-700">“{quote}”</p>}
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-700"><span className="font-medium text-zinc-900">Listen for:</span> {listen}</p>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  )
}

/** Admin view: how each interviewer's scores sit against peers on the same rubric. */
export function InterviewCalibrationMock() {
  // points out of 10 against peers on the same rubric (illustrative)
  const rows: [string, number][] = [['R. Mehta', 0.2], ['S. Iyer', -1.6], ['D. Khan', 1.3], ['A. Rao', -0.3], ['P. Nair', 0.4]]
  return (
    <Frame title="levl1 · interview · panel calibration" label="Panel calibration preview: five interviewers, each shown scoring harder or softer than peers on the same rubric, with a note that two of them should compare notes.">
      <div className="p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[12.5px] font-semibold text-zinc-900">5 interviewers · last 90 days</p>
          <p className="text-[10px] text-zinc-600">vs peers, same rubric</p>
        </div>
        <div className="mt-2 flex items-center gap-3 text-[9.5px] font-medium text-zinc-600">
          <span className="w-[4.75rem] flex-none" />
          <span className="flex flex-1 justify-between"><span>← scores harder</span><span>softer →</span></span>
          <span className="w-8 flex-none" />
        </div>
        <ul className="mt-1.5 space-y-2.5">
          {rows.map(([n, v]) => {
            const w = Math.min(Math.abs(v) / 2, 1) * 50
            const far = Math.abs(v) >= 1
            return (
              <li key={n} className="flex items-center gap-3">
                <span className="w-[4.75rem] flex-none text-[11.5px] font-medium text-zinc-800">{n}</span>
                <div className="relative h-2 flex-1 rounded-full bg-zinc-100">
                  <span aria-hidden className="absolute left-1/2 top-[-3px] h-[14px] w-px bg-zinc-400" />
                  <span className={`absolute top-0 h-2 rounded-full ${far ? 'bg-amber-500' : 'bg-indigo-600'}`} style={v < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }} />
                </div>
                <span className={`w-8 flex-none text-right font-mono text-[10.5px] ${far ? 'text-amber-800' : 'text-zinc-700'}`}>{v > 0 ? '+' : ''}{v.toFixed(1)}</span>
              </li>
            )
          })}
        </ul>
        <p className="mt-4 rounded-md border border-zinc-200 bg-[#FBFAF7] px-3 py-2 text-[11px] leading-relaxed text-zinc-700">S. Iyer and D. Khan score away from the rest. They saw different candidates, so compare notes before drawing conclusions.</p>
      </div>
    </Frame>
  )
}

/** Hiring-manager view: one candidate, the panel's scores by competency, with a reason. */
export function InterviewCompareMock() {
  const rows: [string, string, number, number, boolean][] = [['Event-driven design', 'Must-have', 8, 7, false], ['SQL performance', 'Must-have', 7, 3, true], ['Kubernetes', 'Good-to-have', 5, 6, false]]
  return (
    <Frame title="levl1 · interview · panel review" label="Panel review preview: two interviewers' scores out of ten for one candidate on three competencies, with a gap on SQL performance marked to discuss and the reason behind a score linked to a transcript time.">
      <div className="p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[12.5px] font-semibold text-zinc-900">A. Kapoor · Senior Backend</p>
          <p className="text-[10px] text-zinc-600">2 of 2 scorecards in</p>
        </div>
        <table className="mt-3 w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-zinc-200 text-[10px] text-zinc-600">
              <th className="py-1.5 pr-2 font-medium">Competency</th>
              <th className="px-1 py-1.5 text-center font-medium">R. Mehta</th>
              <th className="px-1 py-1.5 text-center font-medium">S. Iyer</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([n, t, a, b, gap]) => (
              <tr key={n} className="border-b border-zinc-100 last:border-0">
                <td className="py-2 pr-1 text-[11.5px] font-medium text-zinc-900">{n}<span className="block text-[10px] font-normal text-zinc-600">{t}{gap && <span className="ml-1.5 rounded bg-amber-50 px-1 py-0.5 font-medium text-amber-800">discuss</span>}</span></td>
                {[a, b].map((x, i) => <td key={i} className={`px-1 py-2 text-center font-mono text-[11px] ${gap ? 'text-amber-800' : 'text-zinc-800'}`}>{x}<span className="text-zinc-500">/10</span></td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 rounded-md border border-zinc-200 bg-[#FBFAF7] px-3 py-2 text-[11px] leading-relaxed text-zinc-700"><span className="font-medium text-zinc-900">S. Iyer, SQL performance:</span> adds an index first and couldn’t read a query plan. <span className="font-mono text-[10px] text-indigo-700">24:43</span></div>
      </div>
    </Frame>
  )
}
