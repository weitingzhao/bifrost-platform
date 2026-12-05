import { useQueries, useQuery } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import { fetchQueue, fetchRunning, fetchUnreleased, type Queued } from './releaseReportReads'
import { formatShellHash } from '@/lib/shell/consoleRoutes'
import { CiDaily } from './CiDaily'
import { before, byUnit, ciPipelines, one, REPORT_DAYS, REPORT_READINGS, queueHeadline, queueView, rowsOf, shown, sumBy, unmeasured, type Readout, type Reading } from './releaseReportModel'

async function fetchReadout(signal: AbortSignal): Promise<Readout> {
  const params = { days: String(REPORT_DAYS), compare: '1', name: REPORT_READINGS.join(',') }
  return readThroughEngine<Readout>('bus', 'evaluation', params, async () =>
    (await authedFetch('release readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, { signal })).json(), signal)
}

const CARD = 'min-w-0 rounded-xl border border-[var(--card-border)] bg-[var(--card-fill)] p-3.5'
const MUTED = 'text-xs text-muted-foreground'
const day = (iso?: string) => (iso ? iso.slice(0, 16).replace('T', ' ') : '')

function Tile({ label, x, rows, loading, failed = false }: { label: string; x?: Reading; rows?: string; loading: boolean; failed?: boolean }) {
  const prev = before(x)
  return <div className="flex min-h-16 flex-col justify-center rounded-lg border border-[var(--card-border)] px-3 py-2" title={x?.note || undefined}>
    <span className="text-lg font-semibold tabular-nums">{failed ? 'not read' : loading ? '…' : rows ?? shown(x)}</span>
    <span className={MUTED}>{label}{prev ? ` · was ${prev}` : ''}</span>
    {!loading && x?.value != null && x.note ? <span className={`${MUTED} line-clamp-2`}>{x.note}</span> : null}
  </div>
}

function Section({ title, source, children }: { title: string; source: string; children: React.ReactNode }) {
  return <section className={CARD} aria-label={title}>
    <h3 className="m-0 mb-2 text-sm font-semibold">{title}</h3>
    {children}
    <p className={`m-0 mt-2 ${MUTED}`}>Source: {source}</p>
  </section>
}

const detail = (label: string, hash: string) => <a key={label} href={hash} className="inline-flex min-h-9 items-center rounded-lg border border-[var(--card-border)] px-3 text-sm no-underline">{label}</a>

/** Work → Report: the release line on one page, every number the platform's. */
export function ReleaseReport() {
  const readout = useQuery({ queryKey: ['release-report', 'readings'], queryFn: ({ signal }) => fetchReadout(signal), staleTime: 300_000, retry: 1 })
  const running = useQuery({ queryKey: ['release-report', 'running'], queryFn: ({ signal }) => fetchRunning(signal), refetchInterval: 60_000, retry: 1 })
  const queue = useQuery({ queryKey: ['release-report', 'queue'], queryFn: ({ signal }) => fetchQueue(signal), refetchInterval: 60_000, retry: 1 })
  // Not yet on PROD, for every repository that lands through ready/ (the queue read names them).
  const repos = (queue.data ?? []).map(q => q.repo)
  const unreleased = useQueries({ queries: repos.map(repo => ({ queryKey: ['release-report', 'unreleased', repo], queryFn: ({ signal }: { signal: AbortSignal }) => fetchUnreleased(repo, signal), refetchInterval: 60_000, retry: 1 })) })
  const r = readout.data
  const w = r?.window
  const landed = sumBy(rowsOf(r, 'land_outcomes'), 'outcome')
  const walls = sumBy(rowsOf(r, 'wall_blocks'), 'wall')
  const deploys = rowsOf(r, 'prod_deploys').reduce((n, x) => n + (x.value ?? 0), 0)
  const readError = readout.error instanceof Error ? readout.error.message : null
  return <div className="flex min-w-0 flex-col gap-3" data-release-report>
    <p className={`m-0 ${MUTED}`}>
      {w ? `${w.days} days ${day(w.from)} → ${day(w.to)} (${w.zone ?? 'UTC'}), against the ${r?.previous_window?.days ?? w.days} before. ` : ''}
      Every number is the platform's evaluation readout{r?.definition_version != null ? ` (definitions v${r.definition_version})` : ''} or its delivery read; none is computed here.
    </p>
    {readError && <p role="alert" className="m-0 text-sm">{`The readout could not be read: ${readError}. Unknown.`}</p>}

    <CiDaily start={!readout.isLoading} />
    <Section title="This week" source="GET /api/v1/readings/evaluation">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        <Tile failed={readout.isError} loading={!r} label="Delivery success" x={one(r, 'delivery_success_ratio')} />
        <Tile failed={readout.isError} loading={!r} label="PROD deploys" rows={r ? String(deploys) : undefined} />
        <Tile failed={readout.isError} loading={!r} label="Main → PROD, median" x={one(r, 'main_to_prod_p50_seconds')} />
        <Tile failed={readout.isError} loading={!r} label="Landed" rows={r ? String(landed.find(([k]) => k === 'landed')?.[1] ?? 0) : undefined} />
        <Tile failed={readout.isError} loading={!r} label="Walls hit" rows={r ? String(walls.reduce((n, [, v]) => n + v, 0)) : undefined} />
        <Tile failed={readout.isError} loading={!r} label="Fixes after a release" x={one(r, 'post_release_fixes')} />
      </div>
    </Section>

    <Section title="Running now" source="GET /api/v1/delivery/released (each deliverable's newest successful delivery)">
      {running.isError ? <p role="alert" className="m-0 text-sm">{`Not read: ${running.error instanceof Error ? running.error.message : 'request failed'}`}</p>
        : !running.data ? <p className={`m-0 ${MUTED}`}>Reading…</p>
        : <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0 lg:grid-cols-2">{running.data.map(x => <li key={`${x.deliverable}-${x.environment ?? ''}`} className="rounded-lg border border-[var(--table-rule)] p-2.5 text-sm">
          <span className="font-semibold">{x.deliverable}</span>{x.environment ? <span className={MUTED}>{` · ${x.environment}`}</span> : null}
          {x.reason ? <p className={`m-0 ${MUTED}`}>{x.reason}</p>
            : <p className="m-0 break-all font-mono text-xs">{Object.entries(x.commits ?? {}).map(([repo, sha]) => `${repo.replace(/^bifrost-/, '')} ${sha.slice(0, 8)}`).join(' · ')}{x.since ? <span className="text-muted-foreground">{` · since ${day(x.since)}`}</span> : null}</p>}
        </li>)}</ul>}
    </Section>

    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      <Section title="Waiting to land" source="GET /api/v1/delivery/ready-queue (ready/ branches of each landing repository)">
        {queue.isError ? <p role="alert" className="m-0 break-words text-sm">{`Not read: ${queue.error instanceof Error ? queue.error.message : 'request failed'}`}</p> : !queue.data ? <p className={`m-0 ${MUTED}`}>Reading…</p>
          : (() => {
            const v = queueView(queue.data)
            const item = ({ repo, x }: { repo: string; x: Queued }) => <li key={`${repo}-${x.branch}`} className="border-t border-[var(--table-rule)] py-1.5 first:border-t-0">
              <span className="font-semibold">{x.state}</span><span className={MUTED}>{` · ${repo.replace(/^bifrost-/, '')} · ${x.branch}${x.pushed_at ? ` · pushed ${day(x.pushed_at)}` : ''}`}</span>
              {x.title ? <p className="m-0 text-xs">{x.title}</p> : null}{x.reason ? <p className={`m-0 ${MUTED}`}>{x.reason}</p> : null}
            </li>
            return <>
              {/* A repository read with only a reason is not read, never "nothing waiting" (STG 3009b7ab9 review). */}
              {v.unread.map(u => <p key={u.repo} role="alert" className="m-0 break-words text-sm">{`Not read: ${u.repo.replace(/^bifrost-/, '')} — ${u.reason}`}</p>)}
              {/* With no repository read there is nothing to say of the ones read (STG 4b846d3a5 review). */}
              {v.waiting.length === 0
                ? v.unread.length >= queue.data.length ? null
                  : <p className={`m-0 ${MUTED}`}>{v.unread.length > 0 ? 'Nothing waiting in the repositories read.' : v.stopped.length > 0 ? 'Nothing waiting to land.' : 'Nothing waiting: every ready/ branch is on main.'}</p>
                : <>
                  <p className={`m-0 ${MUTED}`}>{queueHeadline(v)}</p>
                  <ul className="m-0 list-none p-0 text-sm">{v.waiting.slice(0, 8).map(item)}</ul>
                  {v.waiting.length > 8 && <details className="text-xs"><summary className="min-h-10 cursor-pointer py-3 leading-4 text-muted-foreground">{`${v.waiting.length - 8} older`}</summary><ul className="m-0 list-none p-0 text-sm">{v.waiting.slice(8).map(item)}</ul></details>}
                </>}
              {v.stopped.length > 0 && <details className="text-xs"><summary className="min-h-10 cursor-pointer py-3 leading-4 text-muted-foreground">{`${v.stopped.length} stopped: refused, CI red or idle; only a new push moves them`}</summary><ul className="m-0 list-none p-0 text-sm">{v.stopped.map(item)}</ul></details>}
            </>
          })()}
      </Section>
      <Section title="On main, not yet on PROD" source="GET /api/v1/delivery/unreleased?repo= (per landing repository)">
        {repos.length === 0 ? <p className={`m-0 ${MUTED}`}>{queue.isError ? 'Not read: the landing repositories come with the ready queue.' : queue.data ? 'No landing repository named.' : 'Reading…'}</p>
          : <ul className="m-0 list-none p-0 text-sm">{repos.map((repo, k) => { const u = unreleased[k]?.data; return <li key={repo} className="border-t border-[var(--table-rule)] py-1.5 first:border-t-0">
            <span className="font-semibold">{repo.replace(/^bifrost-/, '')}</span>{' '}
            {unreleased[k]?.isError ? <span className={MUTED}>not read</span> : !u ? <span className={MUTED}>…</span>
              : u.reason ? <span className={MUTED}>{u.reason}</span>
              : <span>{`${u.count ?? 0}${u.complete === false ? '+' : ''} commits`}{u.oldest?.waiting_seconds != null ? <span className={MUTED}>{` · oldest waiting ${byUnit(u.oldest.waiting_seconds, 'seconds')}`}</span> : null}</span>}
          </li> })}</ul>}
      </Section>
    </div>

    <Section title="CI by pipeline" source="ci_success_ratio, ci_run_p50_seconds, ci_failures (label pipeline, failed_task)">
      {!r ? <p className={`m-0 ${MUTED}`}>{readout.isError ? 'Not read.' : 'Reading…'}</p>
        : ciPipelines(r).length === 0 ? <p className={`m-0 ${MUTED}`}>No CI run recorded in the window.</p>
        : <div className="overflow-x-auto" role="region" aria-label="CI by pipeline" tabIndex={0}>
        <table className="w-full text-xs tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 [&_td]:align-top">
          <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Pipeline</th><th className="font-normal">Success</th><th className="font-normal">Median run</th><th className="font-normal">Failed tasks</th></tr></thead>
          <tbody>{ciPipelines(r).map(p => <tr key={p.pipeline} className="border-t border-[var(--table-rule)]">
            <td className="font-mono">{p.pipeline}</td>
            <td>{shown(p.success)}{before(p.success) ? <span className="text-muted-foreground">{` (was ${before(p.success)})`}</span> : null}</td>
            <td>{shown(p.p50)}{before(p.p50) ? <span className="text-muted-foreground">{` (was ${before(p.p50)})`}</span> : null}</td>
            <td>{p.failures.length ? p.failures.map(([t, n]) => `${t} ${n}`).join(' · ') : '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </Section>

    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      <Section title="Landing" source="land_run_p50_seconds (label repo), land_outcomes, land_reruns">
        {!r ? <p className={`m-0 ${MUTED}`}>{readout.isError ? 'Not read.' : 'Reading…'}</p> : <ul className="m-0 list-none p-0 text-sm">
          {rowsOf(r, 'land_run_p50_seconds').map(x => <li key={x.labels?.repo}>{`${x.labels?.repo ?? '?'}: median ${shown(x)}`}</li>)}
          <li>{`Outcomes: ${landed.map(([k, v]) => `${k} ${v}`).join(' · ') || 'not measured'}`}</li>
          <li>{`CI reruns at landing: ${sumBy(rowsOf(r, 'land_reruns'), 'rerun').map(([k, v]) => `${k} ${v}`).join(' · ') || 'not measured'}`}</li>
          {rowsOf(r, 'ci_queue_p50_seconds').length > 0 && <li>{`Queue before a run starts, median: ${rowsOf(r, 'ci_queue_p50_seconds').map(x => `${x.labels?.run_prefix ?? '?'} ${x.value == null ? 'too few' : byUnit(x.value, x.unit)}`).join(' · ')}`}</li>}
        </ul>}
      </Section>
      <Section title="Walls hit" source="wall_blocks (label wall, kind, seat)">
        {walls.length === 0 ? <p className={`m-0 ${MUTED}`}>{r ? 'None recorded' : readout.isError ? 'Not read.' : 'Reading…'}</p>
          : <>
            <ul className="m-0 grid list-none grid-cols-1 gap-x-4 p-0 text-sm sm:grid-cols-2">{walls.slice(0, 8).map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span className="min-w-0 truncate">{k}</span><span className="tabular-nums">{v}</span></li>)}</ul>
            {walls.length > 8 && <details className="mt-1 text-xs"><summary className="min-h-10 cursor-pointer py-3 leading-4 text-muted-foreground">{`${walls.length - 8} more`}</summary>
              <ul className="m-0 list-none p-0">{walls.slice(8).map(([k, v]) => <li key={k}>{`${k}: ${v}`}</li>)}</ul></details>}
          </>}
      </Section>
    </div>

    <Section title="Not measured" source="the readout's own status and note">
      {unmeasured(r).length === 0 ? <p className={`m-0 ${MUTED}`}>{r ? 'Every reading above has a value.' : readout.isError ? 'Not read.' : 'Reading…'}</p>
        : <ul className="m-0 list-none p-0 text-xs">{unmeasured(r).map((x, k) => <li key={k}>{`${x.name}${x.labels && Object.keys(x.labels).length ? ` (${Object.values(x.labels).join(', ')})` : ''}: ${x.status === 'too_few' ? 'too few samples' : x.note || 'unmeasured'}`}</li>)}</ul>}
    </Section>

    <nav aria-label="Details" className="flex flex-wrap gap-2">
      {[detail('CI runs', formatShellHash('work', 'section=ci')), detail('Delivery lanes', formatShellHash('work', 'section=delivery')), detail('Releases', formatShellHash('releases', '')), detail('Commit lineage', formatShellHash('work', 'section=commit-lineage')), detail('Versions', formatShellHash('services', 'section=versions'))]}
    </nav>
  </div>
}
