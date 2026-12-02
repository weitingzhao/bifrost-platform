import { useState, type CSSProperties } from 'react'
import { useNarrow } from './useNarrow'
import { TIMELINE_DEFAULT, hhmm, timelineGeometry, touches, type ChangeMap, type PageRun } from './ciPageModel'

/*
 * Work > CI > By time: one row a run that tested itself, newest on top. The bar's width is seconds; its segments are
 * waiting to start, everything before the tests, and the tests coloured by the side that took longest. Under the bar:
 * the commit, the seconds, and for a red run the task that failed, for a running one where it is, for a selective
 * one that it was. The whole row (at least 40px tall) selects the run; the bar itself stays thin. A phone draws the
 * newest 10 and the rest behind "Show N more".
 */

const PHASE = {
  lag: 'color-mix(in srgb, var(--muted-foreground) 45%, transparent)',
  setup: 'var(--muted-foreground)',
  api: 'var(--color-env-stg)',
  con: 'var(--color-env-prod)',
  tests: 'var(--primary)',
} as const

/** Runs drawn before "show all" at phone width, where each row is a full touch target. */
export const TIMELINE_NARROW = 10

type Segment = { phase: keyof typeof PHASE; seconds: number }
function segments(run: PageRun): Segment[] {
  const took = run.took ?? 0
  // A run in flight has no parts yet; a finished one whose parts were not read is one bar in its tests' colour.
  if (run.ok == null) return [{ phase: 'setup', seconds: took }]
  if (run.lag == null || run.setup == null) return [{ phase: run.testsBy, seconds: took }]
  return [{ phase: 'lag', seconds: run.lag }, { phase: 'setup', seconds: run.setup }, { phase: run.testsBy, seconds: Math.max(0, took - run.lag - run.setup) }]
}

const pct = (part: number, whole: number) => `${Math.max(0, Math.min(100, (part / Math.max(1, whole)) * 100))}%`

export function CiTimeline({ runs, changes, domain, selectedRun, onSelectRun, narrow: forced }: {
  runs: PageRun[]; changes: ChangeMap; domain: string; selectedRun: string; onSelectRun: (name: string) => void; narrow?: boolean
}) {
  const measuredNarrow = useNarrow()
  const narrow = forced ?? measuredNarrow
  const [all, setAll] = useState(false)
  const drawable = runs.filter(r => r.took != null)
  const first = narrow ? TIMELINE_NARROW : TIMELINE_DEFAULT
  const shown = all ? drawable : drawable.slice(0, first)
  if (drawable.length === 0) return <p className="m-0 text-sm text-[var(--muted-foreground)]">No run that tested itself is retained for this repository.</p>
  const maxS = Math.max(...shown.map(r => r.took ?? 0))
  // The tick step keeps the labels apart at the drawing's width; the ticks are placed as a share of the longest run.
  const { step } = timelineGeometry(narrow, maxS)
  const ticks: number[] = []
  for (let s = 0; s <= maxS; s += step) ticks.push(s)
  const grid: CSSProperties = {
    backgroundImage: 'linear-gradient(to right, var(--table-rule) 1px, transparent 1px)',
    backgroundSize: `${(step / Math.max(1, maxS)) * 100}% 100%`,
  }
  return (
    <div className="min-w-0" role="group" aria-label="One bar a run, newest first; width is seconds, colour is phase" data-testid="ci-timeline" data-narrow={narrow ? 'yes' : 'no'}>
      <div aria-hidden="true" className="grid grid-cols-[48px_minmax(0,1fr)] gap-2">
        <span />
        <div className="relative h-4 text-xs text-[var(--muted-foreground)]">
          {ticks.map(s => <span key={s} data-tick={s} className="absolute top-0 whitespace-nowrap pl-1" style={{ left: pct(s, maxS) }}>{`${s} s`}</span>)}
        </div>
      </div>
      <ol className="m-0 flex list-none flex-col p-0">
        {shown.map(run => {
          const dim = !touches(run, domain, changes)
          const picked = selectedRun === run.name
          const label = run.ok === false ? (run.bad.join(', ') || 'failed') : run.running ? `running${run.nowTasks.length ? ` · ${run.nowTasks.join(', ')}` : ''}` : run.scope === 'incremental' ? 'selective' : ''
          return (
            <li key={run.name} data-testid={`ci-bar-${run.name}`} data-dim={dim ? 'yes' : 'no'} className={dim ? 'opacity-30' : undefined}>
              <button type="button" aria-pressed={picked} onClick={() => onSelectRun(picked ? '' : run.name)}
                aria-label={`Run of ${run.sha}, ${hhmm(run.at)}, ${run.took} s${run.ok === false ? `, failed in ${run.bad.join(', ') || 'an unnamed task'}` : run.running ? ', running' : ''}`}
                className={`grid min-h-10 w-full grid-cols-[48px_minmax(0,1fr)] items-center gap-2 rounded-[var(--control-radius)] px-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)] ${picked ? 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] ring-1 ring-[var(--primary)]' : 'hover:bg-[var(--accent)]'}`}>
                <span className="pl-1 font-mono-tabular text-xs text-[var(--muted-foreground)]">{hhmm(run.at)}</span>
                <span className="flex min-w-0 flex-col justify-center gap-1 py-1 pr-1" style={grid}>
                  <span className="flex h-2 min-w-0" style={{ width: pct(run.took ?? 0, maxS) }}>
                    {segments(run).map(seg => <i key={seg.phase} className="block h-full min-w-px first:rounded-l-sm last:rounded-r-sm" style={{ width: pct(seg.seconds, run.took ?? 0), background: PHASE[seg.phase] }} />)}
                  </span>
                  <span className="flex min-w-0 items-center gap-2 text-xs leading-4">
                    <span className="font-mono-tabular text-[var(--muted-foreground)]">{`${run.sha} · ${run.took} s`}</span>
                    {label && <span className={`min-w-0 truncate ${run.ok === false ? 'font-semibold text-[var(--destructive)]' : 'text-[var(--muted-foreground)]'}`}>
                      {run.ok === false && <i aria-hidden="true" className="mr-1 inline-block size-2 rounded-full bg-[var(--destructive)]" />}{label}
                    </span>}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted-foreground)]">
        {([['lag', 'waiting to start'], ['setup', 'clone and scope'], ['api', 'tests, backend longest'], ['con', 'tests, console longest']] as const).map(([phase, text]) =>
          <span key={phase}><i className="mr-1 inline-block size-2 rounded-sm" style={{ background: PHASE[phase] }} />{text}</span>)}
        <span><i className="mr-1 inline-block size-2 rounded-full bg-[var(--destructive)]" />failed, with the task</span>
        <span>newest on top · times Chicago</span>
        {drawable.length > first && <button type="button" className="min-h-10 rounded-[var(--control-radius)] border border-[var(--card-border)] px-3 text-xs text-[var(--foreground)]" onClick={() => setAll(v => !v)}>{narrow ? (all ? 'Show fewer' : `Show ${drawable.length - first} more`) : all ? `show the newest ${first}` : `show all ${drawable.length}`}</button>}
      </div>
    </div>
  )
}
