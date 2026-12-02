import { fetchLineReadings, LINE_READING_DAYS, lineReadingText } from '@/api/lineReadings'
import { useEngineLive } from '@/api/engineLive'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'
import { SectionBand, ViewState } from '@bifrost/ui'
import { ACTIVITY_FOLD_KEY, lineDot, lineHealth, linesCounts } from './linesNowModel'
import { useQuery } from '@tanstack/react-query'
import { fetchAgentThreads, formatSeconds } from '@/api/agentThreads'
import { fetchApprovalList } from '@/api/approvals'
import { fetchLineage } from '@/api/lineage'
import { fetchSeatBoard, LINE_ACTIVE_HOURS, linesOf, type LineRow } from '@/api/seatStatus'
import { conclusionOn, verdictOf } from '@/api/auditConclusions'
import { useAuditConclusions } from '@/pages/shell/owner/useAuditConclusions'
import { GroupFold, HealthWord, Lamp, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
import { isSignedOutError, useNarrow, useShowMore } from '@/components/layout/consoleLayoutV0Model'

const REFRESH_MS = 30_000
/** The lineage window the commit stages are counted over. */
const LINEAGE_DAYS = 2
/** Lines shown before "Show N more": fewer on a phone. */
const LINES_SHOWN = 6
const LINES_SHOWN_NARROW = 4

/** The line's state: lamp and four-status word, then what it is doing (running, waiting, idle, no heartbeat). */
function Dot({ r }: { r: LineRow }) {
  const d = lineDot(r)
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground" title={`${d.word} · ${d.note}`}>
      <HealthWord health={lineHealth(d)} />
      <span>· {d.note}</span>
    </span>
  )
}

/** Whether the audit judged this seat's report (a conclusion on seat_report <seat>); otherwise it is the seat's own word. */
function Checked({ seat, charter }: { seat: string; charter?: string }) {
  const { conclusions } = useAuditConclusions()
  const c = conclusionOn(conclusions, 'seat_report', seat)
  if (c) {
    const v = verdictOf(c.verdict)
    return <span className="text-[12px] font-medium" style={{ color: v.color }} title={`Audit conclusion ${c.artifact}`}>{`Checked ${c.at.slice(0, 10)} · ${v.en}`}</span>
  }
  return <span className="text-[12px] text-muted-foreground" title="Written by the session itself; no audit conclusion points at it">
    {`Not checked: ${charter ?? seat} self-reported`}
  </span>
}

function age(minutes: number): string {
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
}

function ForYou({ n }: { n: number }) {
  if (n <= 0) return null
  return <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-foreground"><Lamp health="degraded" size="sm" />{n} for you</span>
}

const lineCard = 'flex w-full min-w-0 list-none flex-col gap-1 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card)] px-3 py-2'

function NotYetItem({ r, system, activeHours }: { r: LineRow; system: string; activeHours: number }) {
  const c = r.commits
  return (
    <li className={`${lineCard} border-dashed`} data-line={r.session} data-not-reporting>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 truncate text-[13px] font-semibold">{r.title}</span>
        <Dot r={r} />
        <span className="text-[12px] font-medium text-muted-foreground">No status yet</span>
        <ForYou n={r.ownerCards} />
      </div>
      <p className="m-0 text-[12px] text-muted-foreground">
        {r.thread ? `session ${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
      </p>
      <details className="text-[12px] text-muted-foreground">
        <summary className="flex min-h-10 cursor-pointer items-center">Commits and system readings</summary>
        <p className="m-0">
          Active in the last {activeHours} h, not yet reporting its status. Commits (last {LINEAGE_DAYS} days): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
        </p>
        <p className="m-0 text-foreground" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
      </details>
    </li>
  )
}

function LineItem({ r, system, activeHours }: { r: LineRow; system: string; activeHours: number }) {
  const st = r.status
  if (!st) return <NotYetItem r={r} system={system} activeHours={activeHours} />
  const minutes = st.age_minutes ?? r.statusAgeMinutes ?? 0
  const stale = st.stale === true
  const c = r.commits
  return (
    <li className={lineCard} data-line={r.session}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 truncate text-[13px] font-semibold">{r.title}</span>
        <Dot r={r} />
        <span className="text-[12px] text-muted-foreground">{st.percent}% · {st.percent_basis}</span>
        <ForYou n={r.ownerCards} />
      </div>
      {st.problem ? (
        <p className="m-0 flex items-start gap-1 text-[13px] font-medium text-foreground"><Lamp health="failing" size="sm" className="mt-1.5" />Format wrong ({st.seat}): {st.problem}{st.summary ? ` · it said: ${st.summary}` : ''}</p>
      ) : null}
      <p className="m-0 line-clamp-2 text-[13px]" title={st.doing}><span className="text-muted-foreground">Doing </span>{st.doing}</p>
      {st.waiting_on ? <p className="m-0 text-[13px]"><span className="text-muted-foreground">Waiting on </span>{st.waiting_on}</p> : null}
      <p className="m-0 text-[13px]"><span className="text-muted-foreground">Next </span>{st.next}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {/* Older than the declared freshness is stale: failing. */}
        <span className={`inline-flex items-center gap-1 text-[12px] ${stale ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
          {stale ? <Lamp health="failing" size="sm" /> : null}
          status {age(minutes)}{stale ? ' · failing · stale' : ''}
        </span>
        <Checked seat={st.seat} charter={st.charter} />
      </div>
      <details className="text-[12px] text-muted-foreground">
        <summary className="flex min-h-10 cursor-pointer items-center">Goal, commits, session, system</summary>
        <p className="m-0">Doing: {st.doing}</p>
        <p className="m-0">Goal: {st.goal}</p>
        <p className="m-0">
          Commits (last {LINEAGE_DAYS} days, furthest stage): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
        </p>
        <p className="m-0">
          Session: {r.thread ? `${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
        </p>
        <p className="m-0 text-foreground" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
      </details>
    </li>
  )
}

/**
 * Work → Activity: where every line stands. The seat sends doing, waiting on, next, goal and percent as a status
 * message (report_status); the platform adds what it counts: cards waiting for the Owner, how far the line's commits
 * got, and the session's heartbeat. The first lines show; the rest open with "Show N more".
 */
export function LinesNow() {
  const board = useQuery({ queryKey: ['seat-board'], queryFn: fetchSeatBoard, refetchInterval: REFRESH_MS, retry: false })
  const statuses = { ...board, data: board.data?.seats }
  // The platform's cuts (GET /seats thresholds); lineage's 24 h stands in only for an older platform that gives none.
  const thresholds = board.data?.thresholds ?? null
  const activeHours = thresholds?.line_active_hours ?? LINE_ACTIVE_HOURS
  const threads = useQuery({ queryKey: ['agent-threads'], queryFn: fetchAgentThreads, refetchInterval: REFRESH_MS, retry: false })
  const approvals = useQuery({ queryKey: ['approvals', 'pending'], queryFn: () => fetchApprovalList('pending'), refetchInterval: REFRESH_MS, retry: false })
  const lineage = useQuery({ queryKey: ['lineage-lines', LINEAGE_DAYS], queryFn: () => fetchLineage(LINEAGE_DAYS), staleTime: 60_000, retry: false })
  // The evaluation readout's numbers per domain, beside each line's own report; a line's domain is its seat's in the roster.
  const readings = useQuery({ queryKey: ['readings', 'lines', LINE_READING_DAYS], queryFn: ({ signal }) => fetchLineReadings(signal), staleTime: 300_000, retry: false })
  const engineLive = useEngineLive()
  const seatsViaEngine = engineSeatsOn(engineLive.data)
  const roster = useQuery({ queryKey: seatsQueryKey(seatsViaEngine), queryFn: ({ signal }) => fetchSeatRoster(seatsViaEngine, signal), enabled: !engineLive.isLoading, staleTime: 300_000, retry: false })
  const domainOf = (session: string) => roster.data?.seats.find(seat => seat.thread === session || seat.thread === `thread:${session}`)?.domain ?? null
  const systemOf = (session: string) => readings.isError ? `could not be read: ${readings.error instanceof Error ? readings.error.message : 'request failed'}` : lineReadingText(readings.data, domainOf(session))

  const rows = linesOf(statuses.data ?? [], threads.data?.threads ?? [], approvals.data ?? [], lineage.data?.threads ?? [], new Date(), activeHours)
  const narrow = useNarrow()
  const more = useShowMore(rows, narrow ? LINES_SHOWN_NARROW : LINES_SHOWN)
  const forOwner = rows.reduce((n, r) => n + r.ownerCards, 0)
  const reporting = rows.filter(r => r.status).length
  const notYet = rows.length - reporting
  const unread = [
    statuses.isError ? 'statuses' : '', threads.isError ? 'heartbeats' : '', approvals.isError ? 'cards' : '', lineage.isError ? 'commits' : '',
  ].filter(Boolean)
  const readAt = statuses.dataUpdatedAt ? new Date(statuses.dataUpdatedAt).toLocaleTimeString() : '…'
  const counts = linesCounts({ statusesRead: statuses.data != null, cardsRead: approvals.data != null, reporting, notYet, forOwner })

  let body
  if (statuses.isError) {
    const message = `Could not read line statuses: ${statuses.error instanceof Error ? statuses.error.message : 'request failed'}`
    body = <StateRow kind={isSignedOutError(statuses.error) ? 'signedout' : 'failed'} title={message} />
  } else if (statuses.data == null) {
    body = <ViewState kind="loading" title="Loading line statuses…" rows={3} cols={4} />
  } else if (rows.length === 0) {
    body = <StateRow kind="empty" title={`No line has reported its status, and none was active in the last ${activeHours} h.`} />
  } else {
    body = <>
      <ul className="m-0 grid w-full min-w-0 grid-cols-1 items-start gap-2 p-0 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Lines">
        {more.shown.map(r => <LineItem key={r.session} r={r} system={systemOf(r.session)} activeHours={activeHours} />)}
      </ul>
      <ShowMore hidden={more.hidden} all={more.all} onToggle={more.toggle} noun={more.hidden === 1 ? 'more line' : 'more lines'} />
    </>
  }
  return (
    <section aria-label="Lines" className="flex w-full min-w-0 flex-col gap-3">
      <SectionBand id="lines" title="Lines" meta={counts} persistKey={ACTIVITY_FOLD_KEY} />
      <div className="flex w-full min-w-0 flex-col gap-3">
        {unread.length > 0 && !statuses.isError ? <StateRow kind="notwired" title={`Not read: ${unread.join(', ')}`} /> : null}
        {body}
        <GroupFold title="How this is read">
          <p className="m-0 max-w-[72ch] text-[12px] text-muted-foreground">
            Read {readAt}. {thresholds ? `A status older than ${thresholds.stale_after_minutes} min is marked stale, as the platform judges it.` : 'The platform does not say when a status is stale.'} Percent is the line&apos;s own count; its basis is beside it.
            {unread.length > 0 ? ` Not read: ${unread.join(', ')}.` : ''}
          </p>
        </GroupFold>
      </div>
    </section>
  )
}
