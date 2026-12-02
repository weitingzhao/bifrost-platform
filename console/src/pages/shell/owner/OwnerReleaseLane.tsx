import { ago, plural } from './ownerModel'
import type { OwnerConsoleData } from './useOwnerConsole'
import { ActionLink, GroupHead, HealthWord, Lamp, Panel, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
import { useShowMore, type Health } from '@/components/layout/consoleLayoutV0Model'

/** The lane's lamp: free and held are readings of the window; an unread window is unknown. */
const LANE_HEALTH: Record<string, Health> = { free: 'ok', held: 'degraded', loading: 'unknown', error: 'unknown', 'no-token': 'unknown' }
/** Finished deliveries shown before "Show N more"; runs in flight and failed always show. */
const RECORDS_SHOWN = 5

export function OwnerReleaseLane({ data }: { data: OwnerConsoleData }) {
  const { lane, now } = data
  const running = data.inFlight.filter(r => r.kind === 'running')
  // Nothing delivering needs every run list read; a free window alone does not say it.
  const runsRead = data.runsRead
  const laneHealth = LANE_HEALTH[lane.state] ?? 'unknown'
  const laneHead = lane.state === 'free' ? (running.length ? `${plural(running.length, 'run')} delivering` : 'Free') : lane.state === 'held' ? 'Held' : lane.state === 'error' || lane.state === 'no-token' ? 'unknown' : lane.text
  const laneLine = lane.state !== 'free' ? lane.detail
    : running.length ? 'nobody holds the window' : runsRead ? 'nobody holds it; nothing delivering' : 'nobody holds the window; runs not read yet'
  const records = useShowMore(data.records, RECORDS_SHOWN)
  return <Panel as="section" aria-label="Release lane">
    <GroupHead title="Release lane" actions={<ActionLink href="#releases">Releases ›</ActionLink>} />
    <div className="flex flex-wrap items-center gap-2 rounded-[var(--control-radius)] border border-[var(--card-border)] px-3 py-2">
      <Lamp health={laneHealth} />
      <strong className="text-[13px]">{laneHead}</strong>
      <span className="text-[12px] text-muted-foreground">{laneLine}</span>
    </div>
    {data.runsLoading && <p role="status" className="m-0 text-[13px] text-muted-foreground">Reading release runs…</p>}
    {data.runsError && <StateRow kind="failed" title={`Release runs could not be read: ${data.runsError}`} />}
    <ul className="m-0 flex list-none flex-col p-0 text-[13px]">
      {data.inFlight.map(run => <li key={run.name} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-[var(--table-rule)] py-1 first:border-t-0">
        <span className="min-w-0 break-words">{run.pipeline} <span className="text-[12px] text-muted-foreground">· {run.started}</span></span>
        {/* A delivery running is activity, not a judgement: no lamp, the word says what it is doing. */}
        {run.kind === 'failed'
          ? <HealthWord health="failing" />
          : <span className="text-[12px] font-medium text-muted-foreground" title="Running">running</span>}
      </li>)}
      {records.shown.map(record => <li key={record.run} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-[var(--table-rule)] py-1 first:border-t-0">
        <span className="min-w-0 break-words">{record.lane || record.pipeline} {record.env.toUpperCase()} <span className="text-[12px] text-muted-foreground" title={record.completed_at}>· {ago(record.completed_at, now)}</span></span>
        <span title="Delivered"><HealthWord health="ok" /></span>
      </li>)}
    </ul>
    <ShowMore hidden={records.hidden} all={records.all} onToggle={records.toggle} noun={records.hidden === 1 ? 'more delivery' : 'more deliveries'} />
  </Panel>
}
