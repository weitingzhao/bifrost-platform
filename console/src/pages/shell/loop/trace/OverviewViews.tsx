import type { ReactNode } from 'react'
import { useHashParam } from '@/lib/shell/useHashSection'
import { lensOf, TraceSwitch, TraceView } from './TraceView'

/** Loop › Overview: Now (the loop and what waits on you), or the trace by plans, agents or domains (trace= in the address). */
export function OverviewViews({ now }: { now: ReactNode }) {
  const lens = lensOf(useHashParam('trace'))
  return <>
    <TraceSwitch lens={lens} />
    {lens ? <TraceView lens={lens} /> : now}
  </>
}
