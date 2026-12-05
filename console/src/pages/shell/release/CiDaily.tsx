import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import {
  at, DAILY_DAYS, DAILY_READINGS, dayBefore, dayLabel, daysOf, failuresOn, linesOf, oneLine, short, unitOf, valueText,
  type DaySeries, type Line, type Point,
} from './ciDailyModel'

async function fetchDaily(signal: AbortSignal): Promise<DaySeries> {
  const params = { days: String(DAILY_DAYS), series: 'day', name: DAILY_READINGS.join(',') }
  return readThroughEngine<DaySeries>('bus', 'evaluation', params, async () =>
    (await authedFetch('daily readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, { signal })).json(), signal)
}

const MUTED = 'text-xs text-muted-foreground'

/** The line's days as a small trace; the day being read is the dot. A day with no value is a gap. */
function Spark({ line, day, label }: { line: Line; day: string; label: string }) {
  const W = 84, H = 22, P = 2
  const vals = line.points.map(p => p.value).filter((v): v is number => v != null)
  if (vals.length === 0) return <span className={MUTED} aria-hidden="true">—</span>
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const x = (i: number) => P + (i * (W - 2 * P)) / Math.max(1, line.points.length - 1)
  const y = (v: number) => (hi === lo ? H / 2 : H - P - ((v - lo) * (H - 2 * P)) / (hi - lo))
  const segs: string[] = []
  let cur = ''
  line.points.forEach((p, i) => {
    if (p.value == null) { if (cur) segs.push(cur); cur = ''; return }
    cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`
  })
  if (cur) segs.push(cur)
  const i = line.points.findIndex(p => p.day === day)
  const sel = line.points[i]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-[22px] w-14 shrink-0 overflow-visible text-muted-foreground sm:w-[84px]" role="img" aria-label={`${label}, ${line.points.length} days`}>
      {segs.map((d, k) => <path key={k} d={d} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round" strokeLinecap="round" />)}
      {sel?.value != null ? <circle cx={x(i)} cy={y(sel.value)} r={2.5} className="text-foreground" fill="currentColor" /> : null}
    </svg>
  )
}

function Was({ p, unit }: { p?: Point; unit?: string }) {
  if (!p) return null
  return <span className={MUTED}>{` · was ${valueText(p.value, unit, p.status)}`}</span>
}

function Tile({ label, line, day, unit }: { label: string; line: Line; day: string; unit?: string }) {
  const p = at(line, day)
  return (
    <div className="flex min-h-16 min-w-0 items-center justify-between gap-2 rounded-lg border border-[var(--card-border)] px-3 py-2">
      <div className="flex min-w-0 flex-col">
        <span className="text-lg font-semibold tabular-nums">{valueText(p?.value, unit, p?.status)}</span>
        <span className={`${MUTED} truncate`}>{label}<Was p={dayBefore(line, day)} unit={unit} /></span>
      </div>
      <Spark line={line} day={day} label={label} />
    </div>
  )
}

/** A pipeline's one measure: the day's value over the day before, its days beside. */
function Measure({ label, line, day, unit, name }: { label: string; line?: Line; day: string; unit: string; name: string }) {
  const p = at(line, day)
  const was = dayBefore(line, day)
  return (
    <span className="flex min-w-0 items-center justify-between gap-2 text-xs tabular-nums">
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-semibold">{valueText(p?.value, unit, p?.status)}</span>
        <span className={MUTED}>{label}{was ? <> · <span className="whitespace-nowrap">{`was ${valueText(was.value, unit, was.status)}`}</span></> : null}</span>
      </span>
      {line ? <Spark line={line} day={day} label={`${name} ${label}`} /> : null}
    </span>
  )
}

/**
 * Work → Report, top: one day of CI and landing, stepped day by day, each number beside the day before and its days.
 * start: the page holds the day series back until the week's readout has settled, since both read the same event
 * ledger and, asked together on a cold read, the week ran past its timeout (STG 2a0df3630 review, 2026-12-04).
 */
export function CiDaily({ start = true }: { start?: boolean }) {
  const q = useQuery({ queryKey: ['release-report', 'daily'], queryFn: ({ signal }) => fetchDaily(signal), staleTime: 600_000, retry: 1, enabled: start })
  const days = daysOf(q.data)
  const last = days[days.length - 1] ?? ''
  const [day, setDay] = useState('')
  useEffect(() => { if (!day && last) setDay(last) }, [day, last])
  const d = day || last
  const k = days.indexOf(d)
  const s = q.data

  const success = linesOf(s, 'ci_success_ratio', days)
  const runs = linesOf(s, 'ci_run_p50_seconds', days)
  const lands = linesOf(s, 'land_run_p50_seconds', days)
  const outcomes = linesOf(s, 'land_outcomes', days)
  const landed = outcomes.find(l => l.labels.outcome === 'landed') ?? oneLine(undefined, 'land_outcomes', days)
  const failures = failuresOn(s, days, d)
  // A pipeline with no value on any day of the window has nothing to show: it is not listed.
  const hasValue = (l: { points: { value: number | null }[] }) => l.points.some(p => p.value != null)
  const pipelines = [...new Set([...success, ...runs].filter(hasValue).map(l => l.labels.pipeline ?? '?'))].sort((a, b) => {
    // The day's weakest pipeline first; one with no value that day last.
    const va = at(success.find(l => l.labels.pipeline === a), d)?.value
    const vb = at(success.find(l => l.labels.pipeline === b), d)?.value
    return (va ?? 2) - (vb ?? 2) || a.localeCompare(b)
  })

  return (
    <section className="min-w-0 rounded-xl border border-[var(--card-border)] bg-[var(--card-fill)] p-3.5" aria-label="Day by day">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="m-0 text-sm font-semibold">{d ? dayLabel(d) : 'Day by day'}</h3>
        {d && k > 0 ? <span className={MUTED}>{`against ${dayLabel(days[k - 1])} · Chicago day`}</span> : null}
        <span className="ml-auto inline-flex gap-1">
          <button type="button" aria-label="Day before" disabled={k <= 0} onClick={() => setDay(days[k - 1])} className="grid size-11 place-items-center rounded-lg border border-[var(--card-border)] bg-transparent text-foreground disabled:opacity-40"><ChevronLeft className="size-4" aria-hidden /></button>
          <button type="button" aria-label="Day after" disabled={k < 0 || k >= days.length - 1} onClick={() => setDay(days[k + 1])} className="grid size-11 place-items-center rounded-lg border border-[var(--card-border)] bg-transparent text-foreground disabled:opacity-40"><ChevronRight className="size-4" aria-hidden /></button>
        </span>
      </div>

      {q.isError ? <p role="alert" className="m-0 text-sm">{`The day series could not be read: ${q.error instanceof Error ? q.error.message : 'request failed'}. Unknown.`}</p>
        : !s ? <p className={`m-0 ${MUTED}`}>{start ? `Reading ${DAILY_DAYS} days…` : `Reading the week first, then ${DAILY_DAYS} days…`}</p>
        : days.length === 0 ? <p className={`m-0 ${MUTED}`}>The readout has no days yet: unmeasured.</p>
        : <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Tile label="Landings on main" line={landed} day={d} unit={unitOf(s, 'land_outcomes')} />
            <Tile label="Main → PROD, median" line={oneLine(s, 'main_to_prod_p50_seconds', days)} day={d} unit={unitOf(s, 'main_to_prod_p50_seconds')} />
            <Tile label="PROD deploys" line={oneLine(s, 'prod_deploys', days)} day={d} unit={unitOf(s, 'prod_deploys')} />
          </div>

          <h4 className="m-0 mb-1 mt-3 text-xs font-semibold">CI by pipeline</h4>
          {/* One row a pipeline; on a phone its name takes a line and its two measures sit side by side under it. */}
          <ul className="m-0 list-none p-0" aria-label="CI by pipeline, this day">{pipelines.map(p => {
            const sl = success.find(l => l.labels.pipeline === p)
            const rl = runs.find(l => l.labels.pipeline === p)
            return <li key={p} className="grid grid-cols-2 items-center gap-x-3 gap-y-1 border-t border-[var(--table-rule)] py-1.5 first:border-t-0 sm:grid-cols-[7rem_1fr_1fr]">
              <span className="col-span-2 font-mono text-xs sm:col-span-1">{short(p)}</span>
              <Measure label="green" line={sl} day={d} unit="ratio" name={short(p)} />
              <Measure label="median run" line={rl} day={d} unit="seconds" name={short(p)} />
            </li>
          })}</ul>

          <div className="mt-3 grid grid-cols-1 gap-3 xl:grid-cols-2">
            <div className="min-w-0">
              <h4 className="m-0 mb-1 text-xs font-semibold">Failed most</h4>
              {failures.length === 0 ? <p className={`m-0 ${MUTED}`}>No failed CI run recorded this day.</p>
                : <ul className="m-0 list-none p-0 text-sm">{failures.slice(0, 8).map(f => <li key={`${f.pipeline}-${f.task}`} className="flex items-baseline justify-between gap-2 border-t border-[var(--table-rule)] py-1 first:border-t-0">
                  <span className="block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"><span className="font-mono text-xs">{f.task}</span><span className={MUTED}>{` · ${short(f.pipeline)}`}</span></span>
                  <span className="shrink-0 tabular-nums">{f.value}<span className={MUTED}>{f.before != null ? ` · was ${f.before}` : ''}</span></span>
                </li>)}</ul>}
              {failures.length > 8 && <p className={`m-0 mt-1 ${MUTED}`}>{`${failures.length - 8} more tasks failed`}</p>}
            </div>
            <div className="min-w-0">
              <h4 className="m-0 mb-1 text-xs font-semibold">Landing run, median</h4>
              <ul className="m-0 list-none p-0 text-sm">{lands.map(l => <li key={l.key} className="flex items-center justify-between gap-2 border-t border-[var(--table-rule)] py-1 first:border-t-0">
                <span className="min-w-0 truncate">{short(l.labels.repo ?? '?')}</span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">{valueText(at(l, d)?.value, 'seconds', at(l, d)?.status)}<Was p={dayBefore(l, d)} unit="seconds" /><Spark line={l} day={d} label={`${short(l.labels.repo ?? '?')} landing`} /></span>
              </li>)}</ul>
            </div>
          </div>
        </>}
      <p className={`m-0 mt-2 ${MUTED}`}>Source: GET /api/v1/readings/evaluation?series=day, the platform's readout from the event ledger{s?.definition_version != null ? ` (definitions v${s.definition_version})` : ''}; none is computed here.</p>
    </section>
  )
}
