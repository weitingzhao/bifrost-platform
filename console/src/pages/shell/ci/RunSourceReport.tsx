import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ObservationReportView } from '@bifrost/ui/city/observationReport'
import { engineNotReachedText, engineServes, useEngineLive } from '@/api/engineLive'
import { StateRow } from '@/components/layout/consoleLayoutV0'
import { ENGINE_REPORT, engineRunReportOptions } from '@/domains/delivery/observation-report/engineRun'

/** The engine's report of the run (/engine/v1/report?kind=run): its failure is shown with the engine's reason. */
function EngineRunReport({ pipeline, run }: { pipeline: string; run: string }) {
  const query = useQuery(engineRunReportOptions(pipeline, run))
  const [selected, onSelect] = useState('')
  const at = query.errorUpdatedAt || query.dataUpdatedAt
  return <ObservationReportView report={query.data} selected={selected} onSelect={onSelect} at={new Date().toISOString()}
    failure={query.error ? { source: 'Engine run report', outcome: 'error', receivedAt: new Date(at).toISOString(), detail: query.error.message } : undefined} />
}

/**
 * An independent exact-run read, from the UI engine only: where there is no engine it is not available (the timings
 * above are the platform's own), and where the engine is down it says so with the reason.
 */
export function RunSourceReport({ pipeline, run }: { pipeline: string; run: string }) {
  const [open, setOpen] = useState(false)
  const live = useEngineLive()
  const served = live.state === 'live' && engineServes(live.data, ENGINE_REPORT)
  return <div className="min-w-0 px-3 py-2 text-xs [overflow-wrap:anywhere]">
    <button type="button" className="min-h-11 underline" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? 'Hide run source report' : 'Read run source report'}</button>
    {open && live.state === 'loading' && <p>…</p>}
    {open && live.state === 'down' && <StateRow kind="failed" title="Run source report not read" detail={engineNotReachedText(live.downReason ?? 'no reason given')} />}
    {open && (live.state === 'absent' || (live.state === 'live' && !served)) &&
      <StateRow kind="notwired" title="Run source report not available here" detail="It is read from the UI engine, which does not serve it in this environment. The run's timings above are read from the platform." />}
    {open && served && <>
      <p>Independent exact-run read from the UI engine. Source times may differ from the retained history above. Logs are read separately.</p>
      <EngineRunReport key={JSON.stringify([pipeline, run])} pipeline={pipeline} run={run} />
    </>}
  </div>
}
