import { fetchLineReadings, LINE_READING_DAYS, lineReadingText } from '@/api/lineReadings'
import { useEngineLive } from '@/api/engineLive'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'
import { STATUS } from '@bifrost/ui/city/world'
import { lineDot, linesTitle } from './linesNowModel'
import { useQuery } from '@tanstack/react-query'
import { fetchAgentThreads, formatSeconds } from '@/api/agentThreads'
import { fetchApprovalList } from '@/api/approvals'
import { fetchLineage } from '@/api/lineage'
import { fetchSeatBoard, LINE_ACTIVE_HOURS, linesOf, type LineRow } from '@/api/seatStatus'
import { OpsSection } from '@/components/layout/OpsSection'
import { conclusionOn, verdictOf } from '@/api/auditConclusions'
import { useAuditConclusions } from '@/pages/shell/owner/useAuditConclusions'

const REFRESH_MS = 30_000
/** The lineage window the commit stages are counted over. */
const LINEAGE_DAYS = 2

function Dot({ r }: { r: LineRow }) {
  const d = lineDot(r)
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={`${d.word} · ${d.note}`}>
      <span
        className={`inline-block h-2 w-2 rounded-full ${d.word === 'unknown' ? 'border border-dashed border-muted-foreground' : ''}`}
        style={d.word === 'unknown' ? undefined : { background: STATUS[d.word].fill }}
        aria-hidden
      />
      {d.word} · {d.note}
    </span>
  )
}

/** Whether the audit judged this seat's report (a conclusion on seat_report <seat>); otherwise it is the seat's own word. */
function Checked({ seat, charter }: { seat: string; charter?: string }) {
  const { conclusions } = useAuditConclusions()
  const c = conclusionOn(conclusions, 'seat_report', seat)
  if (c) {
    const v = verdictOf(c.verdict)
    return <span className="text-xs font-medium" style={{ color: v.color }} title={`Audit conclusion ${c.artifact}`}>{`Checked ${c.at.slice(0, 10)} · ${v.en}`}</span>
  }
  return <span className="text-xs text-muted-foreground" title="Written by the session itself; no audit conclusion points at it">
    {`Not checked: ${charter ?? seat} self-reported`}
  </span>
}

function age(minutes: number): string {
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
}

function NotYetItem({ r, system, activeHours }: { r: LineRow; system: string; activeHours: number }) {
  const c = r.commits
  return (
    <li className="flex w-full min-w-0 list-none flex-col gap-1 rounded-[var(--card-radius)] border border-dashed border-[var(--card-border)] px-3 py-2" data-line={r.session} data-not-reporting>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Dot r={r} />
        <span className="min-w-0 truncate text-sm font-medium">{r.title}</span>
        <span className="text-xs font-medium text-muted-foreground">No status yet</span>
        {r.ownerCards > 0 ? <span className="text-xs font-medium text-warning">{r.ownerCards} for you</span> : null}
        <span className="ml-auto text-xs text-muted-foreground">
          {r.thread ? `session ${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
        </span>
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        Active in the last {activeHours} h, not yet reporting its status. Commits (last {LINEAGE_DAYS} days): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
      </p>
      <p className="m-0 text-xs" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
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
    <li className="flex w-full min-w-0 list-none flex-col gap-1 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card-fill)] px-3 py-2.5" data-line={r.session}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Dot r={r} />
        <span className="min-w-0 truncate text-sm font-medium">{r.title}</span>
        <span className="text-xs text-muted-foreground">{st.percent}% · {st.percent_basis}</span>
        <Checked seat={st.seat} charter={st.charter} />
        {r.ownerCards > 0 ? <span className="text-xs font-medium text-warning">{r.ownerCards} for you</span> : null}
        {/* Older than the declared freshness is the vocabulary's Stale: fail. */}
        <span className={`ml-auto text-xs ${stale ? 'font-medium text-destructive' : 'text-muted-foreground'}`}>
          status {age(minutes)}{stale ? ' · fail · stale' : ''}
        </span>
      </div>
      {st.problem ? (
        <p className="m-0 text-sm font-medium text-destructive">Format wrong ({st.seat}): {st.problem}{st.summary ? ` · it said: ${st.summary}` : ''}</p>
      ) : null}
      <p className="m-0 text-sm"><span className="text-muted-foreground">Doing </span>{st.doing}</p>
      {st.waiting_on ? <p className="m-0 text-sm"><span className="text-muted-foreground">Waiting on </span>{st.waiting_on}</p> : null}
      <p className="m-0 text-sm"><span className="text-muted-foreground">Next </span>{st.next}</p>
      <p className="m-0 text-xs" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">Goal, commits, session</summary>
        <p className="m-0 mt-1">Goal: {st.goal}</p>
        <p className="m-0">
          Commits (last {LINEAGE_DAYS} days, furthest stage): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
        </p>
        <p className="m-0">
          Session: {r.thread ? `${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
        </p>
      </details>
    </li>
  )
}

/**
 * Work → Activity: where every line stands. The seat sends doing, waiting
 * on, next, goal and percent as a status message (report_status); the platform adds what it
 * counts: cards waiting for the Owner, how far the line's commits got, and
 * the session's heartbeat (2026-11-17, ISSUE-1: progress is asked for
 * because Ops does not show it).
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
  const forOwner = rows.reduce((n, r) => n + r.ownerCards, 0)
  const reporting = rows.filter(r => r.status).length
  const notYet = rows.length - reporting
  const unread = [
    statuses.isError ? 'statuses' : '', threads.isError ? 'heartbeats' : '', approvals.isError ? 'cards' : '', lineage.isError ? 'commits' : '',
  ].filter(Boolean)
  const readAt = statuses.dataUpdatedAt ? new Date(statuses.dataUpdatedAt).toLocaleTimeString() : '…'

  let body
  if (statuses.isError) {
    body = <p className="m-0 text-sm text-muted-foreground">{`Could not read line statuses: ${statuses.error instanceof Error ? statuses.error.message : 'request failed'}`}</p>
  } else if (statuses.data == null) {
    body = <p className="m-0 text-sm text-muted-foreground">Loading…</p>
  } else if (rows.length === 0) {
    body = <p className="m-0 text-sm text-muted-foreground">No line has reported its status, and none was active in the last {activeHours} h.</p>
  } else {
    body = <ul className="m-0 grid w-full min-w-0 grid-cols-1 items-start gap-2 p-0 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Lines">{rows.map(r => <LineItem key={r.session} r={r} system={systemOf(r.session)} activeHours={activeHours} />)}</ul>
  }
  return (
    <section aria-label="Lines" className="flex w-full min-w-0 flex-col">
      <OpsSection title={linesTitle({ statusesRead: statuses.data != null, cardsRead: approvals.data != null, reporting, notYet, forOwner })} bodyPadding="compact">
        <div className="flex w-full min-w-0 flex-col gap-2">
          <p className="m-0 text-xs text-muted-foreground">
            Read {readAt}. {thresholds ? `A status older than ${thresholds.stale_after_minutes} min is marked stale, as the platform judges it.` : 'The platform does not say when a status is stale.'} Percent is the line's own count; its basis is beside it.
            {unread.length > 0 ? ` Not read: ${unread.join(', ')}.` : ''}
          </p>
          {body}
        </div>
      </OpsSection>
    </section>
  )
}
