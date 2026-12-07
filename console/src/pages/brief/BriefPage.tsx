import { type ReactNode, useEffect, useState } from 'react'
import { fetchReleaseWindow } from '@/domains/delivery/api/delivery'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'
import {
  DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow, InfoDot, SegmentControl, ViewState,
} from '@bifrost/ui'
import { fetchActionCatalog } from '@/api/actions'
import { NoteView } from './BriefNoteView'
import { NowOnly, type NowPartId, PlanDrawing } from './PlanDrawing'
import { AuditScope, PlanCardsView, PlanScope } from './PlanCardsView'
import { BriefHead, type HeadKind } from './BriefHead'
import { UserMenu } from '@/components/UserMenu'
import { headAgentOf, headSeatOf } from './aliveBlocks'
import { fetchSeatCard } from '@/api/seatCard'
import { fetchAgentThreads } from '@/api/agentThreads'
import { UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { headParts } from './headParts'
import { blocksBesideCards, briefCards, builtPlan, fullAddress, planAddress } from './briefCards'
import { FullHead, ItemsFull } from './FullForm'
import { itemsFull } from './itemsFull'
import type { PlanCardId } from './planCards'
import { fetchHandedTasks, fetchArtifactList, fetchArtifactText, fetchBriefEvaluation, fetchBriefSeries, fetchHookSets, fetchLedger, fetchMcpOverview, fetchAliveMap, fetchCards, fetchLineage, fetchLineDebt, fetchDebtAll, fetchLedgerLines, fetchTeamIdle, fetchStationAsks, fetchStationTasks, fetchAuditTasks, fetchAllIdle, fetchGuardHints, fetchUnanswered, fetchOwnerQuestions, fetchOwnerRequests, fetchReach, fetchSeats, fetchServicesManifest, fetchSessionManifests, fetchCiLineage } from '@/api/briefReads'
import { LIVE_REFRESH_MS } from './liveActivity'
import { type BriefNote, latestLineNote, readNotes, slottedNote, withSeat } from './briefNotes'
import { seatByThread } from './briefCells'
import { reloadIfNewer } from './briefReload'
import { readLineTasks } from './handedOut'
import { fetchMcpDirectory } from '@/api/governanceMcp'
import { fetchPlatformIdentity } from '@/api/platformIdentity'
import { type Block, type BriefSources, type Cell, type Read, buildBlocks } from './briefModel'
import { type BlockId, type BriefSpec, briefHash, briefViewHeader, parseBriefHash } from './briefSpec'
import { CI_SECTION_TITLES, ciPage, ciSeriesDays, isCiPage, reporterOf } from './ciPage'
import { CI_LINE, type CiTarget, ciTargetsOf } from './ciGlance'
import { CiDrawing } from './CiDrawing'
import { briefPlan, briefText, headLine, pageItems } from './briefText'
import './brief.css'

/*
 * #brief: a line's answer as blocks, opened beside the conversation or on a phone. The address is the recipe
 * (briefSpec); every number is read here, now, from the system.
 */


function readOf<T>(q: { data?: T; error: unknown; isError: boolean }): Read<T> | undefined {
  if (q.data !== undefined) return { ok: true, data: q.data }
  if (q.isError) return { ok: false, reason: q.error instanceof Error ? q.error.message : String(q.error) }
  return undefined
}

function useSpec(): BriefSpec {
  const [spec, setSpec] = useState(() => parseBriefHash(window.location.hash))
  useEffect(() => {
    const on = () => {
      setSpec(parseBriefHash(window.location.hash))
      void reloadIfNewer()
    }
    void reloadIfNewer()
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return spec
}



/** A failed step may be a long Go test name: it may fold after each "/" before it folds anywhere else. */
function stepText(text: string) {
  const parts = text.split('/')
  return parts.map((p, i) => (i < parts.length - 1 ? <span key={i}>{p}/<wbr /></span> : <span key={i}>{p}</span>))
}

/** One bar per day, scaled to the row's largest; a day with no reading is a dash on the baseline. */
function Bars({ values, top: shared, few }: { values: (number | null)[]; top?: number | undefined; few?: boolean[] | undefined }) {
  const top = shared ?? Math.max(0, ...values.map(v => v ?? 0))
  const w = 100 / Math.max(values.length, 1)
  // A value above zero stands at least 3 of 24 high, so on a shared scale one failure is still a bar and not the flat
  // line of a day with no record (STG 2026-12-04).
  const h = (v: number) => (top > 0 && v > 0 ? Math.max(3, (v / top) * 24) : 1)
  return (
    <svg className="brief-bars" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) =>
        v == null && few?.[i] ? <rect key={i} x={i * w + w * 0.25} y={17} width={w * 0.5} height={6.5} className="brief-bar-few" vectorEffect="non-scaling-stroke" />
        : v == null ? <rect key={i} x={i * w + w * 0.3} y={23} width={w * 0.4} height={1} className="brief-bar-gap" />
          : <rect key={i} x={i * w + w * 0.15} y={24 - h(v)} width={w * 0.7} height={h(v)} className="brief-bar" />,
      )}
    </svg>
  )
}

/** Text that may break after _ - / . or between camelCase words at a narrow width instead of in the middle of a word (STG walk 2026-12-04:
 *  release_window_hol/d, PipelineRunTimeou/t). <wbr> is not copied with the text. */
function Breakable({ text }: { text: string }) {
  const parts = text.split(/(?<=[_\-/.])|(?<=[a-z])(?=[A-Z])/)
  return <>{parts.map((p, i) => (i < parts.length - 1 ? <span key={i}>{p}<wbr /></span> : <span key={i}>{p}</span>))}</>
}

/** A row's bars, one per day. A tap (or Enter) shows the day-by-day values under them: a phone has no hover for the cell's
 *  title (design walk 2026-12-04). Closed, the values stay in the text for a screen reader. */
function TrendCell({ cell, bars }: { cell: Cell; bars: (number | null)[] }) {
  const [open, setOpen] = useState(false)
  return (
    <button type="button" className="brief-trend" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <Bars values={bars} top={cell.barsTop} few={cell.barsFew} />
      <span className={open ? 'brief-trend-values' : 'brief-visually-hidden'}>{cell.text}</span>
    </button>
  )
}

function CellText({ block, index, cell }: { block: BlockId; index: number; cell: Cell }) {
  const text = (block === 'ci-failures' && index === 1) || (block === 'ci-highlights' && index === 0) ? stepText(cell.text) : cell.text
  // The values stay in the text for a screen reader and the agent's face; the bars are for the eye.
  if (cell.bars) return <TrendCell cell={cell} bars={cell.bars} />
  if (cell.share != null)
    return <span className="brief-share"><span className="brief-share-bar" style={{ width: `${Math.round(cell.share * 100)}%` }} /><span className="brief-share-text">{cell.text}</span></span>
  return (
    <>
      <span data-tone={cell.tone}>{typeof text === 'string' ? <Breakable text={text} /> : text}</span>
      {cell.sub ? <span className="brief-cell-sub">{cell.sub}</span> : null}
    </>
  )
}

/** Which columns are text, not numbers: names and descriptions fold, numbers sit right. */
function colOf(block: BlockId, i: number, column?: string): 'entity' | 'num' | 'text' | 'wrap' {
  if (i === 0) return 'entity'
  // The other views' drawn columns (bars, a share bar) take the room the way text does.
  if (column === 'By day' || column === 'Share') return 'text'
  if (block === 'ci-failures' && i === 1) return 'wrap'
  if ((block === 'services-actions' && (i === 1 || i === 2)) || (block === 'services-can' && i >= 1) || block === 'services-gaps' || (block === 'services-current' && i === 1) || (block === 'services-reach' && i === 1) || (block === 'line-plan' && (i === 1 || i === 2)) || (block === 'needs-owner' && i <= 1) || (block === 'line-alive' && i !== 2)) return 'text'
  return 'num'
}


function BlockView({ block, days, named = true, fullHead }: { block: Block; days: number; /** false: the page head already says its name. */ named?: boolean; /** A plan block's full form head, above the plan's sections (they then draw no head of their own). */ fullHead?: ReactNode }) {
  return (
    <section className="brief-block" aria-labelledby={`brief-${block.id}`} data-block={block.id} {...(block.columns[1] === 'By day' ? { 'data-view': 'trend' } : block.columns[1] === 'Share' ? { 'data-view': 'share' } : {})} {...(fullHead ? { 'data-full': '' } : {})}>
      {fullHead}
      <h2 id={`brief-${block.id}`} {...(named ? {} : { className: 'brief-name-said' })}>{block.title}</h2>
      {/* A plan block's drawing says its lead in a bar; the lead stays for the text face. */}
      {block.lead && !block.plan ? <p className="brief-lead">{block.lead}</p> : null}
      {/* Why the asked view is not drawn, before the table it falls back to (STG walk 2026-12-04). */}
      {block.noView && block.notes?.[0] ? <p className="brief-source brief-view-note">{block.notes[0]}</p> : null}
      {block.rows.length === 0 && block.empty ? (
        <p className="brief-empty">{block.empty}</p>
      ) : block.plan ? (
        <PlanDrawing plan={block.plan} sections={block.sections} days={days} headless={fullHead != null} />
      ) : block.rows.length === 0 ? (
        <p className="brief-empty">{block.empty}</p>
      ) : (
        <DenseDataTable standard scrollX={false} stickyHeader={false}>
          <DenseTableHeader>
            <DenseTableHeadRow>
              {block.columns.map((c, i) => <DenseTableHead key={c} col={colOf(block.id, i, c)}>{c}{i === 1 && block.axis ? <span className="brief-cell-sub brief-axis">{block.axis}</span> : null}</DenseTableHead>)}
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {block.rows.map((row, r) => (
              <DenseTableRow key={r}>
                {row.map((cell, i) => (
                  <DenseTableCell key={i} col={colOf(block.id, i, block.columns[i])} {...(cell.title ? { title: cell.title } : {})} {...(cell.span ? { colSpan: cell.span } : {})}>
                    <CellText block={block.id} index={i} cell={cell} />
                  </DenseTableCell>
                ))}
              </DenseTableRow>
            ))}
          </DenseTableBody>
        </DenseDataTable>
      )}
      {block.plan ? (
        // A plan's method notes sit behind one fold under the drawing, not in the body (plan-page layout §三).
        <details className="brief-method"><summary>How it is measured · sources</summary>
          {block.notes?.map(n => <p key={n} className="brief-source">{n}</p>)}
          <p className="brief-source">{block.source}</p>
        </details>
      ) : <>
        {(block.noView ? block.notes?.slice(1) : block.notes)?.map(n => <p key={n} className="brief-source">{n}</p>)}
        {block.details?.length ? <RawErrors details={block.details} /> : null}
        <p className="brief-source">{block.source}</p>
      </>}
    </section>
  )
}

export function BriefPage() {
  const spec = useSpec()
  const plan = briefPlan(spec)
  // One read per opening says the brief was viewed, on which face and with which blocks (brief-use). A failure costs
  // the page nothing.
  const view = briefViewHeader(spec)
  useEffect(() => {
    serverFetch('/health', { cache: 'no-store', headers: { 'X-Bifrost-View': view } }, { observe: false }).catch(() => undefined)
  }, [view])
  const { names, twoNames, twoDays } = plan
  const ev = useQuery({ queryKey: ['brief', 'evaluation', spec.days, names.join(',')], queryFn: ({ signal }) => fetchBriefEvaluation(spec.days, names, signal), enabled: names.length > 0, staleTime: 60_000 })
  const { tools: wantsTools, actions: wantsActions, hooks: wantsHosts, overview: wantsOverview } = plan
  const wantsSeries = plan.series.length > 0
  const noteIds = spec.notes.map(n => n.id)
  const lineNoteFor = spec.blocks.includes('line-plan') ? spec.line : null
  const lineNote = useQuery({ queryKey: ['brief', 'line-note', lineNoteFor], queryFn: ({ signal }) => latestLineNote(lineNoteFor as string, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: lineNoteFor != null, staleTime: 60_000, retry: false, refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false })
  const notes = useQuery({ queryKey: ['brief', 'notes', noteIds.join(',')], queryFn: ({ signal }) => readNotes(noteIds, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: noteIds.length > 0, staleTime: 300_000, retry: false })
  const series = useQuery({ queryKey: ['brief', 'series', spec.days, plan.series.join(',')], queryFn: ({ signal }) => fetchBriefSeries(spec.days, plan.series, signal), enabled: wantsSeries, staleTime: 60_000, retry: false })
  const mcp = useQuery({ queryKey: ['brief', 'mcp-tools'], queryFn: ({ signal }) => fetchMcpDirectory(signal), enabled: wantsTools, staleTime: 300_000 })
  const actions = useQuery({ queryKey: ['actions', 'catalog'], queryFn: fetchActionCatalog, enabled: wantsActions, staleTime: 60_000 })
  const overview = useQuery({ queryKey: ['brief', 'mcp-overview'], queryFn: ({ signal }) => fetchMcpOverview(signal), enabled: wantsOverview, staleTime: 60_000 })
  const mainLists = useQuery({ queryKey: ['brief', 'services-manifest'], queryFn: ({ signal }) => fetchServicesManifest(signal), enabled: wantsOverview, staleTime: 60_000, retry: 1 })
  const sessionLists = useQuery({ queryKey: ['brief', 'session-manifests'], queryFn: ({ signal }) => fetchSessionManifests(signal), enabled: plan.sessions, staleTime: 60_000 })
  // The roster also signs the notes by seat: read whenever a note is shown (a note page, a plan's line note).
  const wantsSeats = plan.seats || noteIds.length > 0 || lineNoteFor != null
  const seats = useQuery({ queryKey: ['brief', 'seats'], queryFn: ({ signal }) => fetchSeats(signal), enabled: wantsSeats, staleTime: 300_000, retry: false })
  const signers = seats.data ? seatByThread(seats.data) : null
  const taskSession = seats.data?.find(s => s.seat === spec.line)?.thread
  // line-plan asks again every LIVE_REFRESH_MS while the page is open and in front (not while the tab is hidden): the items' activity, Recent and the ledger move by themselves.
  const live = plan.tasks ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}
  // The task letters need the map for the sub-lines: the same cached read as the workforce query, so one request serves both.
  const client = useQueryClient()
  const aliveMap = () => client.fetchQuery({ queryKey: ['brief', 'workforce'], queryFn: ({ signal }) => fetchAliveMap(signal), staleTime: 30_000, retry: false })
  const tasks = useQuery({ queryKey: ['brief', 'tasks', spec.line, taskSession], queryFn: ({ signal }) => readLineTasks(spec.line!, taskSession!, x => fetchHandedTasks(x, signal), aliveMap), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  // Round 3 (LANE-FACE3-NOW): who is idle and why, and the asks with no letter back; asked with the task letters.
  const teamIdle = useQuery({ queryKey: ['brief', 'team-idle', taskSession], queryFn: ({ signal }) => fetchTeamIdle(taskSession!, signal), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  const unanswered = useQuery({ queryKey: ['brief', 'unanswered', taskSession], queryFn: ({ signal }) => fetchUnanswered(taskSession!, Date.now(), signal), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  const debt = useQuery({ queryKey: ['brief', 'debt', spec.line], queryFn: ({ signal }) => fetchLineDebt(spec.line!, signal), enabled: plan.debt, staleTime: 300_000, retry: false })
  const debtAll = useQuery({ queryKey: ['brief', 'debt-all'], queryFn: ({ signal }) => fetchDebtAll(signal), enabled: plan.debtAll, staleTime: 300_000, retry: false })
  const lineage = useQuery({ queryKey: ['brief', 'lineage'], queryFn: ({ signal }) => fetchLineage(signal), enabled: plan.lineage, staleTime: 30_000, retry: false, ...live })
  const ledger = useQuery({ queryKey: ['brief', 'ledger', plan.ledger], queryFn: ({ signal }) => fetchLedger(plan.ledger as string, signal), enabled: plan.ledger != null, staleTime: 60_000, retry: false, ...live })
  const ownerRequests = useQuery({ queryKey: ['brief', 'owner-requests'], queryFn: ({ signal }) => fetchOwnerRequests(signal), enabled: plan.owner, staleTime: 30_000, retry: false })
  const ownerQuestions = useQuery({ queryKey: ['brief', 'owner-questions'], queryFn: ({ signal }) => fetchOwnerQuestions(signal), enabled: plan.owner, staleTime: 30_000, retry: false })
  // The CI report and the CI page's targets: the CI line's ledger (the same cached read as its plan page), its newest
  // brief note.
  const ciLedger = useQuery({ queryKey: ['brief', 'ledger', CI_LINE], queryFn: ({ signal }) => fetchLedger(CI_LINE, signal), enabled: plan.ciTargets || isCiPage(spec), staleTime: 60_000, retry: false })
  const ciNote = useQuery({ queryKey: ['brief', 'line-note', CI_LINE], queryFn: ({ signal }) => latestLineNote(CI_LINE, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: plan.ciNote, staleTime: 60_000, retry: false })
  const ciTargets: Read<CiTarget[]> | undefined = ciLedger.data ? { ok: true, data: ciTargetsOf(ciLedger.data) } : ciLedger.error ? { ok: false, reason: String(ciLedger.error) } : undefined
  const workforce = useQuery({ queryKey: ['brief', 'workforce'], queryFn: ({ signal }) => fetchAliveMap(signal), enabled: plan.workforce, staleTime: 30_000, retry: false, ...live })
  // The line the head names: the seat and agent of a line's page, or of the line a report is about.
  const reporter = reporterOf(spec)
  // A line's page names the line from the roster (the same cached read): who owns this plan, and whether it is awake.
  const seatMap = useQuery({ queryKey: ['brief', 'workforce'], queryFn: ({ signal }) => fetchAliveMap(signal), enabled: reporter != null, staleTime: 30_000, retry: false })
  // The board's head: the seat's duty card and the agent sitting it (Owner 12-06: a board names who works it, with what).
  const onBoard = spec.line != null && spec.preset === 'plan'
  // Any page of one line carries the seat and the agent working it: the same head at every level (Owner 12-07).
  const ofLine = reporter != null
  // Summaries drawn as tiles with the one-widget pick (Owner 12-07): the Board, and CI/CD (8-5-ci-brief F2, m_01M97MEZZD).
  const tiled = (onBoard || spec.preset === 'ci')
  const seatCard = useQuery({ queryKey: ['brief', 'seat-card', reporter], queryFn: ({ signal }) => fetchSeatCard(reporter!, signal), enabled: ofLine, staleTime: 60_000, retry: false })
  const threads = useQuery({ queryKey: ['brief', 'agent-threads'], queryFn: () => fetchAgentThreads(), enabled: ofLine, staleTime: 30_000, retry: false })
  const ledgerLines = useQuery({ queryKey: ['brief', 'ledger-lines'], queryFn: ({ signal }) => fetchLedgerLines(signal), enabled: plan.lines, staleTime: 60_000, retry: false })
  // The station's page (task m_01M942Z29H): its desk, every thread's mail, the hook hints.
  const stationAsks = useQuery({ queryKey: ['brief', 'station-asks'], queryFn: ({ signal }) => fetchStationAsks(signal), enabled: plan.stationAsks, staleTime: 30_000, retry: false, ...(plan.stationAsks ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}) })
  const auditTasks = useQuery({ queryKey: ['brief', 'audit-tasks'], queryFn: ({ signal }) => fetchAuditTasks(signal), enabled: plan.auditTasks, staleTime: 30_000, retry: false, ...(plan.auditTasks ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}) })
  const stationTasks = useQuery({ queryKey: ['brief', 'station-tasks'], queryFn: ({ signal }) => fetchStationTasks(signal), enabled: plan.stationTasks, staleTime: 30_000, retry: false, ...(plan.stationTasks ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}) })
  const allIdle = useQuery({ queryKey: ['brief', 'all-idle'], queryFn: ({ signal }) => fetchAllIdle(signal), enabled: plan.allIdle, staleTime: 30_000, retry: false, ...(plan.allIdle ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}) })
  const ciLineage = useQuery({ queryKey: ['brief', 'ci-lineage', plan.ciLineage], queryFn: ({ signal }) => fetchCiLineage(plan.ciLineage as number, signal), enabled: plan.ciLineage != null, staleTime: 60_000, retry: false })
  const guardHints = useQuery({ queryKey: ['brief', 'guard-hints', spec.days], queryFn: ({ signal }) => fetchGuardHints(spec.days, signal), enabled: plan.hints, staleTime: 60_000, retry: false })
  const cards = useQuery({ queryKey: ['brief', 'cards'], queryFn: ({ signal }) => fetchCards(signal), enabled: plan.ledger != null, staleTime: 60_000, retry: false })
  // The CI page reads this window and the one before by day (By day, the tiles' small lines) and what each environment
  // runs (Merge flow). Neither holds the page: its sections say "not read yet" until they come.
  const ci = isCiPage(spec)
  const ciSeries = useQuery({ queryKey: ['brief', 'ci-series', ciSeriesDays(spec.days), plan.names.join(',')], queryFn: ({ signal }) => fetchBriefSeries(ciSeriesDays(spec.days), plan.names, signal), enabled: ci, staleTime: 60_000, retry: false })
  const reach = useQuery({ queryKey: ['brief', 'reach'], queryFn: ({ signal }) => fetchReach(signal), enabled: plan.reach || ci, staleTime: 60_000, retry: false })
  const releaseWindow = useQuery({ queryKey: ['brief', 'release-window'], queryFn: () => fetchReleaseWindow(), enabled: plan.releaseWindow, staleTime: 60_000, retry: false })
  const hooks = useQuery({ queryKey: ['brief', 'hooks'], queryFn: ({ signal }) => fetchHookSets(signal), enabled: wantsHosts, staleTime: 60_000 })
  // Which platform this is: STG keeps none of PROD's action record, guard ledger or heartbeats.
  const identity = useQuery({ queryKey: ['platform', 'identity'], queryFn: ({ signal }) => fetchPlatformIdentity(signal), staleTime: 300_000, retry: 1 })
  // The services' window before: both windows together, less this one.
  const two = useQuery({
    queryKey: ['brief', 'evaluation-two', twoDays, twoNames.join(',')],
    queryFn: ({ signal }) => fetchBriefEvaluation(twoDays as number, twoNames, signal, false),
    enabled: twoDays != null,
    staleTime: 60_000,
  })

  const evaluation: Read<NonNullable<typeof ev.data>> | undefined = names.length === 0 ? { ok: true, data: { readings: [] } } : readOf(ev)
  const pending = (on: boolean, q: { isPending: boolean }) => on && q.isPending
  // The commits (GET /api/v1/lineage, 16 s on a cold platform, 12-05) and the map (5 s) feed only the activity under
  // the plan's items, Recent and Handed out's peers: the plan is drawn without waiting for them, said as still being
  // read there, and filled in when they come. An address cut to Handed out waits for its task letters.
  // What each environment runs needs main's commits PROD lacks, one read per repository (GET /api/v1/delivery/unreleased,
  // 11 to 20 s each on a cold platform, 12-05): only the services-reach block is that answer and waits for it; line-plan
  // places its open work with it and says "still reading" in that column until it comes.
  const reachHolds = spec.blocks.includes('services-reach')
  const handedOutOnly = plan.tasks && Boolean(taskSession) && spec.part != null && spec.part.includes('handed-out')
  const stillReading = (what: string) => ({ ok: false as const, reason: `still reading ${what}; the page fills it in when it comes` })
  const waiting = evaluation === undefined || pending(wantsTools, mcp) || pending(wantsActions, actions) || pending(wantsHosts, hooks) || pending(wantsOverview, overview) || pending(wantsOverview, mainLists) || pending(plan.sessions, sessionLists)
    || pending(plan.reach && reachHolds, reach) || pending(lineNoteFor != null, lineNote) || pending(plan.releaseWindow, releaseWindow) || pending(wantsSeats, seats) || pending(plan.ledger != null, ledger) || pending(plan.owner, ownerRequests) || pending(plan.owner, ownerQuestions) || pending(plan.workforce && !plan.tasks, workforce) || pending(plan.debt, debt) || pending(plan.debtAll, debtAll) || pending(handedOutOnly, tasks) || pending(plan.lines, ledgerLines) || pending(plan.stationTasks, stationTasks) || pending(plan.auditTasks, auditTasks) || pending(plan.stationAsks, stationAsks) || pending(plan.allIdle, allIdle) || pending(plan.hints, guardHints) || pending(plan.ciLineage != null, ciLineage) || pending(plan.ledger != null, cards) || pending(twoDays != null, two) || pending(wantsSeries, series) || pending(noteIds.length > 0, notes) || pending(plan.ciNote, ciNote) || pending(plan.ciTargets, ciLedger) || identity.isPending
  const allNotes: BriefNote[] = notes.data?.map(n => withSeat(n, signers)) ?? (notes.isError ? noteIds.map(id => ({ id, missing: `notes not read: ${String(notes.error)}` })) : [])
  // A note the address names for the plan's own line is drawn in the plan's note place (slottedNote), not twice.
  const slot = slottedNote(spec, allNotes)
  const noteList: (BriefNote | null)[] = allNotes.map((n, j) => (j === slot ? null : n))
  const ns = identity.data?.namespace ?? null
  const sources: BriefSources | null = evaluation
    ? {
        evaluation, servicesTwoWindows: readOf(two),
        ...(wantsTools ? { mcpTools: readOf(mcp) } : {}), ...(wantsActions ? { actions: readOf(actions) } : {}), ...(wantsHosts ? { hooks: readOf(hooks) } : {}), ...(wantsOverview ? { mcpOverview: readOf(overview), servicesManifest: readOf(mainLists) } : {}), ...(plan.sessions ? { sessionManifests: readOf(sessionLists) } : {}), ...(plan.seats ? { seats: readOf(seats) } : {}), ...(plan.owner ? { ownerRequests: readOf(ownerRequests), ownerQuestions: readOf(ownerQuestions) } : {}), ...(plan.workforce ? { workforce: readOf(workforce) ?? (plan.tasks ? stillReading('the map') : undefined) } : {}), ...(plan.lineage ? { lineage: readOf(lineage) ?? stillReading('the commits') } : {}), ...(plan.debt ? { debt: readOf(debt) } : {}), ...(plan.debtAll ? { debtAll: readOf(debtAll) } : {}), ...(plan.tasks && taskSession ? { teamIdle: readOf(teamIdle) ?? stillReading('the team'), unanswered: readOf(unanswered) ?? stillReading('the letters') } : {}), ...(plan.lines ? { ledgerLines: readOf(ledgerLines) } : {}), ...(wantsSeries ? { series: readOf(series) } : {}), ...(plan.reach ? { reach: readOf(reach) ?? (reachHolds ? undefined : stillReading('which environment runs each commit')) } : {}), ...(slot >= 0 ? { lineNote: allNotes[slot] } : lineNoteFor != null && lineNote.data ? { lineNote: withSeat(lineNote.data, signers) } : lineNoteFor != null && lineNote.error ? { lineNote: { missing: `notes not read: ${String(lineNote.error)}` } } : {}), ...(plan.releaseWindow ? { releaseWindow: readOf(releaseWindow) } : {}), ...(plan.ledger != null ? { ledger: readOf(ledger), cards: readOf(cards), tasks: readOf({ ...tasks, data: tasks.isError ? undefined : tasks.data }) } : {}),
        ...(plan.ciTargets && ciTargets ? { ciTargets } : {}), ...(plan.ciNote ? { ciNote: ciNote.data ? withSeat(ciNote.data, signers) : ciNote.error ? { missing: `notes not read: ${String(ciNote.error)}` } : { missing: 'not read yet' } } : {}),
        ...(plan.stationTasks ? { stationTasks: readOf(stationTasks) } : {}), ...(plan.auditTasks ? { auditTasks: readOf(auditTasks) } : {}), ...(plan.stationAsks ? { stationAsks: readOf(stationAsks) } : {}), ...(plan.allIdle ? { allIdle: readOf(allIdle) } : {}), ...(plan.hints ? { guardHints: readOf(guardHints) } : {}), ...(plan.ciLineage != null ? { ciLineage: readOf(ciLineage) } : {}),
        prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
      }
    : null
  const denied = [ev, mcp, actions, hooks].some(q => q.isError && /\b40[13]\b|denied|token|sign/i.test(String(q.error)))

  const sub = headLine(spec, ev.data, ev.dataUpdatedAt || undefined)
  const built = waiting || !sources ? null : buildBlocks(spec, sources)
  // Cards (preset=plan, b=<block>@s): worked out from the line-plan block; its drawing stays only when the address shows it.
  // The cards are worked out as of the page's last read, so each card's time and countdown agree with the head's
  // (Owner 12-07: the card said 58 s to go while the head said 28 s).
  // The widget the board's summary strip shows alone; another address starts again from All.
  const [picked, setPicked] = useState<string | null>(null)
  useEffect(() => { setPicked(null) }, [spec.line, spec.preset])
  const readAt = Math.max(ev.dataUpdatedAt, ledger.dataUpdatedAt) || null
  const planCardsValue = built ? briefCards(spec, built, readAt ?? undefined) : null
  const blocks = built ? blocksBesideCards(spec, built) : null
  // Full forms: plan-items draws its own rows; the others head the plan drawing's sections.
  const planView = built ? builtPlan(built) : null
  const itemsValue = planView && spec.full.includes('plan-items') ? itemsFull(planView, spec.group, spec.order) : null
  const drawnFull = spec.full.filter(f => f !== 'plan-items')
  const items = blocks ? pageItems(spec, blocks, noteList) : null

  const headNotes = (
    <>
      {spec.ignored > 0 ? <p className="brief-note">{spec.ignored} part{spec.ignored === 1 ? '' : 's'} of the address not understood and left out.</p> : null}
      {denied ? <p className="brief-note">Some reads were refused: <a href="/">sign in on the Console</a>, then come back to this address.</p> : null}
    </>
  )

  if (spec.as === 'text')
    return (
      <main className="brief" data-testid="brief">
        {built ? <pre className="brief-text" data-testid="brief-text">{briefText(spec, built, sub, denied, noteList)}</pre> : <pre className="brief-text">reading the system…</pre>}
      </main>
    )

  // The seat, its duty card and the agent sitting it: the same three props on every head of a line's page.
  const lineHead = {
    seat: ofLine ? headSeatOf(seatMap.data, reporter) : null,
    card: ofLine ? (seatCard.isPending ? undefined : seatCard.data ?? null) : undefined,
    agent: ofLine ? (threads.isPending ? undefined : headAgentOf(headSeatOf(seatMap.data, reporter), threads.data?.threads)) : undefined,
  }
  const headAccount = <UserMenu opsApiHealthy={undefined} onRefresh={() => { void client.invalidateQueries() }} signIn className="brief-account" />

  if (ci) {
    const page = evaluation ? ciPage(spec, evaluation, readOf(ciSeries), readOf(reach), ciTargets) : null
    const read = ev.dataUpdatedAt ? `${READ_AT.format(new Date(ev.dataUpdatedAt))} CT` : 'now'
    // One section alone is a widget under the same head, as a plan widget alone is (its own SectionPage head under it).
    const part = spec.ciPart?.length === 1 ? spec.ciPart[0]! : null
    return (
      <main className="brief" data-testid="brief" data-ci="">
        <BriefHead title="CI" kind={part ? { level: 'widget', name: CI_SECTION_TITLES[part] } : { level: 'page', name: 'CI/CD' }} {...lineHead}
          window={sub.replace(/^Read [^·]+ · /, '')} read={ev.dataUpdatedAt || null} tags={part ? undefined : [{ label: 'system', title: "The system's numbers" }]}
          scope={part ? null : <span className="ci-days"><SegmentControl value={String(spec.days)} onChange={v => { window.location.hash = briefHash({ ...spec, days: Number(v) }) }} options={DAY_CHOICES.map(d => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))} ariaLabel="Days in the window" /></span>}
          notes={headNotes} onRefresh={() => { void client.invalidateQueries({ queryKey: ['brief'] }) }} account={headAccount} />
        {page ? <CiDrawing page={page} spec={spec} read={read} /> : <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />}
      </main>
    )
  }

  // A plan block uses the screen's width: two columns on a desktop (plan-page layout §二); other blocks stay one column.
  const wide = (blocks?.some(b => b.plan) ?? false) || planCardsValue != null || spec.full.length > 0
  const head = items ? headParts(spec, items, planCardsValue) : null
  const scopeWord = planView?.scope?.where ?? (planView?.goalShown ? planView.goalShown.id : 'Whole line')
  const fullHeadOf = (ids: PlanCardId[], order: string) => (
    <FullHead id={ids} scope={scopeWord} at={ledger.dataUpdatedAt || Date.now()} every={planView?.now ? '60 s' : 'on open'} order={order}
      back={planAddress(spec)} summary={briefHash({ blocks: [], cards: ids, pipeline: null, days: spec.days, line: spec.line, goal: spec.goal, round: spec.round, planFull: false })}
      text={briefHash({ ...spec, as: 'text' })}
      pills={alone && planView ? <PlanScope spec={spec} view={planView} /> : null} />
  )
  // plan-note, plan-closing and plan-unanswered all draw Now: each full form shows only its own part of it.
  const nowFull: Partial<Record<PlanCardId, NowPartId>> = { 'plan-note': 'note', 'plan-closing': 'closing', 'plan-unanswered': 'unanswered' }
  const nowAsked = drawnFull.map(f => nowFull[f]).filter((x): x is NowPartId => x != null)
  const nowOnly = nowAsked.length ? new Set(nowAsked) : null
  // A page that is one full form and nothing else: its full head is the page's head.
  const alone = planCardsValue == null && spec.full.length > 0 && (items?.length ?? 0) <= (drawnFull.length ? 1 : 0)
  return (
    <main className="brief" data-testid="brief" {...(wide ? { 'data-wide': '' } : {})}>
      {/* Every level draws the same head (Owner 12-07): a widget alone too, its own name and faces under it. */}
      {(
        <BriefHead
          title={head?.title ?? 'Brief'}
          kind={alone ? { level: 'widget', name: UI_BLOCKS.find(b => b.id === spec.full[0])?.name ?? spec.full[0]! } : kindOf(spec)}
          {...lineHead}
          // A widget alone keeps its scope, ask and source under its own head (FullHead): not twice.
          scope={alone ? null : planView && (planCardsValue || spec.full.length) ? (planCardsValue?.cards.some(c => c.id === 'plan-conclusion') ? null : <PlanScope spec={spec} view={planView} />) : spec.preset === 'verify' ? <AuditScope spec={spec} lines={(ledgerLines.data?.lines ?? []).map(l => l.id)} /> : null}
          jumps={head?.jumps}
          window={head?.usesDays ? sub.replace(/^Read [^·]+ · /, '') : null}
          read={readAt}
          written={head?.written ?? null}
          tags={alone ? undefined : head?.tags}
          notes={headNotes}
          summary={tiled && planCardsValue ? planCardsValue.cards : null}
          asks={alone ? undefined : head?.asks}
          every={plan.tasks ? LIVE_REFRESH_MS : null}
          picked={picked}
          onPick={setPicked}
          onRefresh={() => { void client.invalidateQueries({ queryKey: ['brief'] }) }}
          account={headAccount}
        />
      )}
      {planCardsValue ? <PlanCardsView value={planCardsValue} spec={spec} only={tiled ? picked : null} /> : null}
      {itemsValue ? (
        <ItemsFull f={itemsValue} row={spec.row} groupHref={k => fullAddress(spec, 'plan-items', k ?? undefined)}
          head={fullHeadOf(['plan-items'], spec.order === 'urgency' ? 'grouped by state, the group that wants someone first · longest stopped first' : `by ${spec.order}, as the card`)} />
      ) : null}
      <NowOnly.Provider value={nowOnly}>
      {items ? items.map((i, k) => ('note' in i ? <NoteView key={`note-${i.note.id}`} note={i.note} days={spec.days} /> : (
        <BlockView key={`${i.id}-${k}`} block={i} days={spec.days} named={items.length > 1 || planCardsValue != null}
          fullHead={i.id === 'line-plan' && drawnFull.length ? fullHeadOf(drawnFull, "in the plan's standard order") : undefined} />
      ))) : <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />}
      </NowOnly.Provider>
    </main>
  )
}

const READ_AT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
/** The windows the CI page's head offers; an address may name any other from 1 to 31. */
const DAY_CHOICES = [1, 7, 14, 31] as const

/** A source's raw errors, behind the i: the page says what failed in plain words, the text as read is one tap away. */
function RawErrors({ details }: { details: string[] }) {
  return (
    <p className="brief-source brief-raw">
      The error as read <InfoDot label="The error as read">{details.map(d => <span key={d} className="brief-raw-text">{d}</span>)}</InfoDot>
    </p>
  )
}

/** The page's level and name: a registered preset is a summary; one block alone (a card or its full form) a widget;
 *  anything else a page. */
function kindOf(spec: BriefSpec): HeadKind | null {
  const preset = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset) : null
  if (preset) return { level: 'summary', name: preset.name }
  const ids = [...new Set<string>([...(spec.cards ?? []), ...spec.full, ...spec.blocks])]
  if (ids.length === 1) return { level: 'widget', name: UI_BLOCKS.find(b => b.id === ids[0])?.name ?? ids[0]! }
  return null
}
