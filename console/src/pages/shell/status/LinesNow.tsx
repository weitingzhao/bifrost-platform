import { fetchLineReadings, LINE_READING_DAYS, lineReadingText } from '@/api/lineReadings'
import { useEngineLive } from '@/api/engineLive'
import { engineSeatsOn, fetchSeatRoster, seatsQueryKey } from '@/domains/coordination/communication/seatRoster'
import { SectionBand, ViewState, StatusChip } from '@bifrost/ui'
import { ACTIVITY_FOLD_KEY, lineDot, lineHealth, linesCounts, statedBy } from './linesNowModel'
import { useQueries, useQuery } from '@tanstack/react-query'
import { fetchAgentThreads, formatSeconds } from '@/api/agentThreads'
import { fetchApprovalList } from '@/api/approvals'
import { fetchLineage } from '@/api/lineage'
import { fetchSeatBoard, linesOf, type LineRow } from '@/api/seatStatus'
import { fetchLedgerLine, fetchLedgerLines, ledgerOf, ledgerText, workOf, type LedgerLine } from '@/api/ledgerLines'
import { ageText, fetchProgressReadings, landingText, lanesOf, stalledOf, type LaneAge, type ProgressReadings } from '@/api/progressReadings'
import { conclusionOn, verdictOf } from '@/api/auditConclusions'
import { useAuditConclusions } from '@/pages/shell/owner/useAuditConclusions'
import { GroupFold, ShowMore, StateRow } from '@/components/layout/consoleLayoutV0'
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
      <StatusChip status={lineHealth(d)} />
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
  return <span className="text-[12px] text-muted-foreground" title={`${charter ?? seat}: no audit conclusion points at this report`}>
    The line&apos;s own report; the audit has not checked it
  </span>
}

/** The line's standing as the platform computes it from its ledger (items' states from commits and audit conclusions). */
type LedgerRead = { line: LedgerLine | undefined; read: boolean; error: string | null; notSeated?: boolean }
function Ledger({ l }: { l: LedgerRead }) {
  if (l.error) return <span className="text-[12px] text-muted-foreground" title={l.error}>Ledger not read</span>
  if (!l.read) return null
  if (l.notSeated) return <span className="text-[12px] text-muted-foreground" data-line-not-seated title="The seat roster names another session for this charter; its ledger goes with that session">Not seated · ledger with the seated session</span>
  if (!l.line) return <span className="text-[12px] text-muted-foreground" title="No ledger entry names this line or its session">No ledger</span>
  return <span className="text-[12px] font-medium text-foreground" data-line-ledger title={`Computed by the platform from the line's ledger (${l.line.id}): items' states from commits and audit conclusions`}>{`Ledger ${ledgerText(l.line)}`}</span>
}

/**
 * The line's progress as the system reads it: its domain's law landing and its lanes' days since their last landed
 * commit (the evaluation readout). A lane the platform calls stopped wears "stalled"; the page judges nothing itself.
 */
type ProgressRead = {
  readings: ProgressReadings | undefined; error: string | null; domain: string | null; work: string[] | null
  /** Why work is null: the ledger is still being read, could not be read, or was read and names no lane for the line. */
  workGap?: { kind: 'reading' } | { kind: 'error'; message: string } | { kind: 'none' }
}
const workGapText = (gap: ProgressRead['workGap']): string =>
  gap?.kind === 'reading' ? 'lanes: reading the ledger…' : gap?.kind === 'error' ? `lanes: ledger not read: ${gap.message}` : 'lanes: no ledger names them'
function Progress({ p }: { p: ProgressRead }) {
  if (p.error) return <p className="m-0 text-[12px] text-muted-foreground" data-line-progress>{`Progress readings not read: ${p.error}`}</p>
  if (!p.readings) return null
  const lanes = p.work == null ? null : lanesOf(p.readings, p.work)
  // Up to three lanes that still move, most recent first; the stopped ones as a count with the oldest, all a tap away.
  const moving = lanes?.filter(l => !l.age?.stopped) ?? []
  const stalled = lanes ? stalledOf(lanes) : { n: 0, oldest: null }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" data-line-progress>
      <span className="text-foreground">{landingText(p.readings, p.domain)}</span>
      {lanes == null ? <span className="text-muted-foreground" data-line-lanes-gap={p.workGap?.kind ?? 'none'}>{workGapText(p.workGap)}</span>
        : lanes.length === 0 ? <span className="text-muted-foreground">lanes: none named in the ledger</span>
          : <>
            {moving.slice(0, 3).map(({ lane, age }) => <Lane key={lane} lane={lane} age={age} />)}
            {stalled.n > 0 || lanes.length > 3
              ? <details className="w-full" data-line-lanes>
                  <summary className="flex min-h-10 cursor-pointer items-center gap-2">
                    {stalled.n > 0 ? <StatusChip status="degraded">{`${stalled.n} stalled · oldest ${ageText(stalled.oldest)}`}</StatusChip> : null}
                    <span className="text-muted-foreground">{`All ${lanes.length} lanes`}</span>
                  </summary>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">{lanes.map(({ lane, age }) => <Lane key={lane} lane={lane} age={age} />)}</div>
                </details>
              : null}
          </>}
    </div>
  )
}

function Lane({ lane, age }: { lane: string; age: LaneAge | null }) {
  return (
    <span className="inline-flex items-center gap-1" title={age?.note ?? `${lane}: the readout has no row`} data-lane={lane}>
      <span className="text-muted-foreground">{lane}</span>
      <span className={age == null || age.days == null ? 'text-muted-foreground' : 'text-foreground'}>{age == null || age.days == null ? 'not measured' : `last commit ${ageText(age)} ago`}</span>
      {age?.stopped ? <StatusChip status="degraded">stalled</StatusChip> : null}
    </span>
  )
}

function age(minutes: number): string {
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`
}

function ForYou({ n }: { n: number }) {
  if (n <= 0) return null
  return <StatusChip status="degraded">{`${n} for you`}</StatusChip>
}

const lineCard = 'flex w-full min-w-0 list-none flex-col gap-1 rounded-[var(--card-radius)] border border-[var(--card-border)] bg-[var(--card)] px-3 py-2'

function NotYetItem({ r, system, activeHours, ledger, progress }: { r: LineRow; system: string; activeHours: number | null; ledger: LedgerRead; progress: ProgressRead }) {
  const c = r.commits
  return (
    <li className={`${lineCard} border-dashed`} data-line={r.session} data-not-reporting>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-[13px] font-semibold [overflow-wrap:anywhere]">{r.title}</span>
        <Dot r={r} />
        <span className="text-[12px] font-medium text-muted-foreground">No status yet</span>
        <Ledger l={ledger} />
        <ForYou n={r.ownerCards} />
      </div>
      <p className="m-0 text-[12px] text-muted-foreground">
        {r.thread ? `session ${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
      </p>
      <Progress p={progress} />
      <details className="text-[12px] text-muted-foreground">
        <summary className="flex min-h-10 cursor-pointer items-center">Commits and system readings</summary>
        <p className="m-0">
          Active in the last {activeHours ?? '?'} h, not yet reporting its status. Commits (last {LINEAGE_DAYS} days): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
        </p>
        <p className="m-0 text-foreground" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
      </details>
    </li>
  )
}

const NO_LEDGER: LedgerRead = { line: undefined, read: false, error: null }
const NO_PROGRESS: ProgressRead = { readings: undefined, error: null, domain: null, work: null }

export function LineItem({ r, system, activeHours, ledger = NO_LEDGER, progress = NO_PROGRESS }: { r: LineRow; system: string; activeHours: number | null; ledger?: LedgerRead; progress?: ProgressRead }) {
  const st = r.status
  if (!st) return <NotYetItem r={r} system={system} activeHours={activeHours} ledger={ledger} progress={progress} />
  const said = statedBy(st)
  const minutes = st.age_minutes ?? r.statusAgeMinutes ?? 0
  const stale = st.stale === true
  const c = r.commits
  // The face is name, state, what it waits on and how old the status is; everything else opens on tap.
  return (
    <li className={lineCard} data-line={r.session}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-[13px] font-semibold [overflow-wrap:anywhere]">{r.title}</span>
        <Dot r={r} />
        <Ledger l={ledger} />
        <ForYou n={r.ownerCards} />
      </div>
      <Progress p={progress} />
      {st.problem ? (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[13px] font-medium text-foreground" data-line-problem>
          <StatusChip status="failing" />Status format wrong, not read
        </p>
      ) : null}
      {st.waiting_on ? <p className="m-0 text-[13px]"><span className="text-muted-foreground">Waiting on </span>{st.waiting_on}</p> : null}
      {/* Older than the declared freshness is stale: failing. */}
      <span className={`inline-flex items-center gap-2 text-[12px] ${stale ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
        updated {age(minutes)}
        {stale ? <StatusChip status="failing">stale</StatusChip> : null}
      </span>
      <details className="text-[12px] text-muted-foreground" data-line-more>
        <summary className="flex min-h-10 cursor-pointer items-center">Doing, next and more</summary>
        <div className="flex flex-col gap-1">
          {st.problem ? <p className="m-0 [overflow-wrap:anywhere]">Format problem ({st.seat}): {st.problem}{st.summary ? ` · it said: ${st.summary}` : ''}</p> : null}
          {/* The seat's own statement: what it says it does, its percent and basis, under its author and time. */}
          <div className="flex min-w-0 flex-col gap-0.5 border-l-2 border-[var(--card-border)] pl-2" data-self-statement>
            <p className="m-0 text-[12px] text-muted-foreground" title={said.title}>{said.text}</p>
            <p className="m-0 text-[13px] text-foreground"><span className="text-muted-foreground">Doing </span>{st.doing}</p>
            <p className="m-0 text-[13px] text-foreground"><span className="text-muted-foreground">Next </span>{st.next}</p>
            {st.goal ? <p className="m-0"><span>Goal </span>{st.goal}</p> : null}
            <p className="m-0">{`Says ${st.percent}% · ${st.percent_basis}`}</p>
          </div>
          {ledger.line?.goal ? <p className="m-0 text-foreground"><span className="text-muted-foreground">Goal, ledger {ledger.line.id} </span>{ledger.line.goal}</p> : null}
          <Checked seat={st.seat} charter={st.charter} />
          <p className="m-0">
            Commits (last {LINEAGE_DAYS} days, furthest stage): written {c.written} · main {c.main} · STG {c.stg} · PROD {c.prod}
          </p>
          <p className="m-0">
            Session: {r.thread ? `${r.thread.status}, last beat ${formatSeconds(r.thread.quiet_seconds)} ago` : 'no heartbeat known'}
          </p>
          <p className="m-0 text-foreground" data-line-system><span className="text-muted-foreground">System, {LINE_READING_DAYS} days </span>{system}</p>
        </div>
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
  // The platform's cuts (GET /seats thresholds); not read, no line is called active (only those that reported list).
  const thresholds = board.data?.thresholds ?? null
  const activeHours = thresholds?.line_active_hours ?? null
  // Each line's ledger, as the platform computes it: the fact beside the line's own statement.
  const ledgers = useQuery({ queryKey: ['ledger', 'lines'], queryFn: fetchLedgerLines, refetchInterval: 60_000, retry: false })
  // The system's progress readings, by the line's domain (law landing) and by the Work ids its ledger names (lanes).
  const progress = useQuery({ queryKey: ['readings', 'progress'], queryFn: ({ signal }) => fetchProgressReadings(signal), staleTime: 300_000, retry: false })
  const ledgerIds = (ledgers.data?.lines ?? []).map(l => l.id)
  const details = useQueries({ queries: ledgerIds.map(id => ({ queryKey: ['ledger', 'line', id], queryFn: () => fetchLedgerLine(id), staleTime: 300_000, retry: false })) })
  // A ledger is the seated session's: when the roster names another session for the charter, this one is not seated.
  const seatedElsewhere = (r: LineRow, line: LedgerLine | undefined) => {
    if (!line || !roster.data) return false
    const seat = roster.data.seats.find(s => s.seat === line.id && !s.ended)
    return seat?.thread != null && seat.thread !== r.session && seat.thread !== `thread:${r.session}`
  }
  const ledgerFor = (r: LineRow): LedgerRead => {
    const line = ledgerOf(ledgers.data?.lines, r.status?.charter, r.session)
    const notSeated = seatedElsewhere(r, line)
    return {
      line: notSeated ? undefined : line,
      read: ledgers.data != null,
      error: ledgers.isError ? (ledgers.error instanceof Error ? ledgers.error.message : 'request failed') : null,
      notSeated,
    }
  }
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

  const workGapOf = (i: number, detail: { isError: boolean; error: unknown; data?: unknown } | undefined): ProgressRead['workGap'] => {
    if (ledgers.isError) return { kind: 'error', message: ledgers.error instanceof Error ? ledgers.error.message : 'request failed' }
    if (ledgers.data == null) return { kind: 'reading' }
    if (i < 0) return { kind: 'none' }
    if (detail?.isError) return { kind: 'error', message: detail.error instanceof Error ? detail.error.message : 'request failed' }
    return detail?.data == null ? { kind: 'reading' } : undefined
  }
  const progressFor = (r: LineRow): ProgressRead => {
    const found = ledgerOf(ledgers.data?.lines, r.status?.charter, r.session)
    const line = seatedElsewhere(r, found) ? undefined : found
    const i = line ? ledgerIds.indexOf(line.id) : -1
    return {
      readings: progress.data,
      error: progress.isError ? (progress.error instanceof Error ? progress.error.message : 'request failed') : null,
      domain: domainOf(r.session),
      work: i >= 0 && details[i]?.data ? workOf(details[i].data) : null,
      workGap: workGapOf(i, details[i]),
    }
  }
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
    body = <StateRow kind="empty" title={activeHours != null ? `No line has reported its status, and none was active in the last ${activeHours} h.` : 'No line has reported its status. Lines not reporting are not listed: the platform did not say how recent counts as active.'} />
  } else {
    body = <>
      <ul className="m-0 grid w-full min-w-0 grid-cols-1 items-start gap-2 p-0 lg:grid-cols-2 2xl:grid-cols-3" aria-label="Lines">
        {more.shown.map(r => <LineItem key={r.session} r={r} system={systemOf(r.session)} activeHours={activeHours} ledger={ledgerFor(r)} progress={progressFor(r)} />)}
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
            Read {readAt}. {thresholds ? `A status older than ${thresholds.stale_after_minutes} min is marked stale, and a line counts as active within ${thresholds.line_active_hours} h, as the platform judges it.` : 'The platform\'s thresholds were not read: no status is called stale and lines not reporting are not listed.'} Ledger counts are the platform&apos;s, computed from each line&apos;s ledger (items&apos; states from commits and audit conclusions){ledgers.isError ? ', not read now' : ''}. Progress is the system&apos;s: the domain&apos;s law landing and each lane&apos;s days since its last landed commit, from the evaluation readout{progress.isError ? ' (not read now)' : ''}; a lane marked stalled is one the platform calls stopped{progress.data?.laneRule ? ` (${progress.data.laneRule})` : ''}. Doing, next, goal and percent are the line&apos;s own statement, marked with who wrote it and when; the percent is never drawn as progress.
            {unread.length > 0 ? ` Not read: ${unread.join(', ')}.` : ''}
          </p>
        </GroupFold>
      </div>
    </section>
  )
}
