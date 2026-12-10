import { Fragment, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type UseQueryResult, useQuery, useQueryClient } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'
import {
  DenseDataTable, DenseTableBody, DenseTableCell, DenseTableHead, DenseTableHeadRow, DenseTableHeader, DenseTableRow, InfoDot, SegmentControl, UndoToast, ViewState,
} from '@bifrost/ui'
import { NoteView } from './BriefNoteView'
import { NowOnly, type NowPartId, PlanDrawing } from './PlanDrawing'
import { cardsUnderOpening, summaryGoal, tilesUnderOpening } from './summaryGoal'
import { SummaryGoalView } from './SummaryGoalView'
import { bandsOf } from './BandsView'
import { KindFace } from './cards/KindFace'
import { CastView } from './Cast'
import { AuditScope, PlanCardsView, PlanScope } from './PlanCardsView'
import { SummaryTools, saveArrangement, summaryArrangement, widgetName } from './SummaryEditor'
import { ProposalBar } from './ProposalBar'
import { type SummaryProposal, isDrawable, proposalOf, proposalPath } from './summaryProposal'
import { arrangementOf, moveTo, setGroup, takeOff, widgetsOf } from './arrangement'
import { useBriefPages } from './useBriefPages'
import { BriefHead, SummaryStrip } from './BriefHead'
import { UI_PRESETS, KIND_OF } from './blockRegistry'
import { headParts, headServes } from './headParts'
import { StillReading } from './cards/StillReading'
import { type BriefCards, blocksBesideCards, briefCards, builtPlan, fullAddress, planAddress } from './briefCards'
import { FullHead, ItemsFull } from './FullForm'
import { itemsFull } from './itemsFull'
import type { PlanCardId } from './planCards'
import { fetchHandedTasks, fetchArtifactList, fetchArtifactText, fetchBriefEvaluation, fetchBriefSeries, fetchAliveMap, fetchTeamIdle, fetchUnanswered } from '@/api/briefReads'
import { readOf, useBriefSources } from './useBriefSources'
import { LIVE_REFRESH_MS } from './liveActivity'
import { type BriefNote, latestLineNote, latestLineNotes, readNotes, slottedNote, withSeat } from './briefNotes'
import { conclusionLines } from './conclusionFormat'
import { seatByThread } from './briefCells'
import { reloadIfNewer } from './briefReload'
import { readLineTasks } from './handedOut'
import { fetchPlatformIdentity } from '@/api/platformIdentity'
import { type Block, type BriefSources, type Cell, type Evaluation, type Read, buildBlocks } from './briefModel'
import { type BlockId, type BriefSpec, type CardId, applyLayout, briefHash, layoutKey, briefViewHeader, opensInPlace, parseBriefHash, toggleOpen } from './briefSpec'
import type { CardOpening } from './cards/Cards'
import { ciPage, ciSeriesDays, isCiPage } from './ciPage'
import { headWhere, viewHref } from './headWhere'
import { briefReadList } from './briefReadList'
import { useBriefHead } from './useBriefHead'
import { CI_LINE } from './ciGlance'
import { CiDrawing } from './CiDrawing'
import { briefPlan, briefText, headLine, pageItems, windowShort } from './briefText'
import './brief.css'

/*
 * #brief: a line's answer as blocks, opened beside the conversation or on a phone. The address is the recipe
 * (briefSpec); every number is read here, now, from the system.
 */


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
      <span data-tone={cell.tone}>{cell.href ? <a href={cell.href}>{typeof text === 'string' ? <Breakable text={text} /> : text}</a> : typeof text === 'string' ? <Breakable text={text} /> : text}</span>
      {cell.sub ? <span className="brief-cell-sub">{cell.sub}</span> : null}
    </>
  )
}

/** Which columns are text, not numbers: names and descriptions fold, numbers sit right; the block says which (cols). */
export function colOf(block: Block, i: number, column?: string): 'entity' | 'num' | 'text' | 'wrap' {
  if (i === 0) return 'entity'
  // The other views' drawn columns (bars, a share bar) take the room the way text does.
  if (column === 'By day' || column === 'Share') return 'text'
  return block.cols?.[i]?.role ?? 'num'
}

/** A column's width and folding as data attributes the stylesheet reads, so no rule names a block (widget contract B). */
export function colAttrs(block: Block, i: number): { style?: CSSProperties } & { [k: `data-${string}`]: string | undefined } {
  const c = block.cols?.[i]
  if (!c) return {}
  return {
    ...(c.width ? { 'data-w': '' } : {}), ...(c.narrow ? { 'data-wn': '' } : {}),
    ...(c.wrap ? { 'data-wrap': c.wrap } : {}), ...(c.narrowWrap ? { 'data-wrap-n': c.narrowWrap } : {}), ...(c.clip ? { 'data-clip': c.clip } : {}), ...(c.hideNarrow ? { 'data-hide-n': '' } : {}),
    ...(c.width || c.narrow ? { style: { ...(c.width ? { '--cw': c.width } : {}), ...(c.narrow ? { '--cwn': c.narrow } : {}) } as CSSProperties } : {}),
  }
}

/** A block's figures, row by row: a row's name once, then its numbers, each with what it counts. */
function Figures({ figures }: { figures: NonNullable<Block['figures']> }) {
  const groups: { name?: string; items: typeof figures }[] = []
  for (const f of figures) {
    const last = groups[groups.length - 1]
    if (last && last.name === f.group) last.items.push(f)
    else groups.push({ ...(f.group ? { name: f.group } : {}), items: [f] })
  }
  return (
    <div className="brief-figure-rows">
      {groups.map((g, gi) => (
        <section key={g.name ?? gi} className="brief-figure-row" aria-label={g.name}>
          {g.name ? <h3 className="brief-figure-head">{g.name}</h3> : null}
          <dl className="brief-figures">
            {g.items.map(f => {
              const inner = <><dd data-tone={f.tone}>{f.value}</dd><dt>{f.label}</dt>{f.aside ? <dd className="brief-figure-aside">{f.aside}</dd> : null}</>
              return <div key={f.label} className="brief-figure" {...(f.title ? { title: f.title } : {})}>{f.href ? <a href={f.href}>{inner}</a> : inner}</div>
            })}
          </dl>
        </section>
      ))}
    </div>
  )
}

/** A block's filters, run by run: a run's name once, then a pill each; the one the address keeps is filled. */
function Filters({ filters }: { filters: NonNullable<Block['filters']> }) {
  const runs: { name?: string; items: typeof filters }[] = []
  for (const f of filters) {
    const last = runs[runs.length - 1]
    if (last && last.name === f.group) last.items.push(f)
    else runs.push({ ...(f.group ? { name: f.group } : {}), items: [f] })
  }
  return (
    <nav className="brief-filters" aria-label="Filters">
      {runs.map((g, gi) => (
        <span key={g.name ?? gi} className="brief-filter-run">
          {g.name ? <span className="brief-filter-head">{g.name}</span> : null}
          {g.items.map(f => <a key={f.href} href={f.href} {...(f.title ? { title: f.title } : {})} {...(f.on ? { 'aria-current': 'page' as const } : {})}>{f.label}</a>)}
        </span>
      ))}
    </nav>
  )
}

export function BlockView({ block, days, named = true, fullHead }: { block: Block; days: number; /** false: the page head already says its name. */ named?: boolean; /** A plan block's full form head, above the plan's sections (they then draw no head of their own). */ fullHead?: ReactNode }) {
  if (block.reading) return (
    <section className="brief-block" aria-labelledby={`brief-${block.id}`} data-block={block.id} data-reading="">
      <h2 id={`brief-${block.id}`} {...(named ? {} : { className: 'brief-name-said' })}>{block.title}</h2>
      <StillReading what={block.reading} />
    </section>
  )
  return (
    <section className="brief-block" aria-labelledby={`brief-${block.id}`} data-block={block.id} {...(block.columns[1] === 'By day' ? { 'data-view': 'trend' } : block.columns[1] === 'Share' ? { 'data-view': 'share' } : {})} {...(fullHead ? { 'data-full': '' } : {})}>
      {fullHead}
      <h2 id={`brief-${block.id}`} {...(named ? {} : { className: 'brief-name-said' })}>{block.title}</h2>
      {/* A plan block's drawing says its lead in a bar; the lead stays for the text face. */}
      {block.lead && !block.plan ? <p className="brief-lead">{block.lead}</p> : null}
      {block.figures?.length ? <Figures figures={block.figures} /> : null}
      {block.filters?.length ? <Filters filters={block.filters} /> : null}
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
          {/* The table is laid out fixed, by these columns: a number keeps a narrow column and the names and words take
              the rest, at every width (Owner 12-08: equal columns left a skill's words one character a line on a
              phone). The head cell passes no width on, so the columns carry it. */}
          <colgroup>{block.columns.map((c, i) => <col key={c} data-col={colOf(block, i, c)} {...colAttrs(block, i)} />)}</colgroup>
          <DenseTableHeader>
            <DenseTableHeadRow>
              {block.columns.map((c, i) => <DenseTableHead key={c} col={colOf(block, i, c)} {...colAttrs(block, i)}>{/* The head cell passes no data attribute on, so a column left out on a phone is marked inside it (brief.css). */}{block.cols?.[i]?.hideNarrow ? <span data-head-hide-n="">{c}</span> : c}{i === 1 && block.axis ? <span className="brief-cell-sub brief-axis">{block.axis}</span> : null}</DenseTableHead>)}
            </DenseTableHeadRow>
          </DenseTableHeader>
          <DenseTableBody>
            {block.rows.map((row, r) => (
              row[0]?.head ? (
                <DenseTableRow key={r} className="brief-row-head">
                  <DenseTableCell col="entity" colSpan={block.columns.length} {...(row[0].title ? { title: row[0].title } : {})}>
                    {row[0].href ? <a href={row[0].href}>{row[0].text}</a> : <span>{row[0].text}</span>}{row[0].sub ? <span className="brief-row-head-sub">{row[0].sub}</span> : null}
                  </DenseTableCell>
                </DenseTableRow>
              ) : <DenseTableRow key={r}>
                {row.map((cell, i) => (
                  <DenseTableCell key={i} col={colOf(block, i, block.columns[i])} {...colAttrs(block, i)} {...(cell.title ? { title: cell.title } : {})} {...(cell.span ? { colSpan: cell.span } : {})}>
                    <CellText block={block.id} index={i} cell={cell} />
                  </DenseTableCell>
                ))}
              </DenseTableRow>
            ))}
          </DenseTableBody>
        </DenseDataTable>
      )}
      {block.plan || block.foldNotes || block.rules?.length ? (
        // A plan's method notes sit behind one fold under the drawing, not in the body (plan-page layout §三).
        <details className="brief-method"><summary>How it is measured · sources</summary>
          {block.notes?.map(n => <p key={n} className="brief-source">{n}</p>)}
          {block.rules?.map(r => <p key={`rule:${r}`} className="brief-source">{r}</p>)}
          {!block.plan && block.details?.length ? <RawErrors details={block.details} /> : null}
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
  // The user's own list for this summary, or a summary of their own (BRIEF-SPEC 5f), laid over what the address says.
  const user = useBriefPages()
  const asked = useSpec()
  // An agent's proposed arrangement (BRIEF-SPEC 5l): drawn in place of the user's own until they keep or dismiss it.
  const proposalRead = useQuery({ queryKey: ['brief', 'proposal', asked.proposal], queryFn: ({ signal }) => fetchArtifactText(proposalPath(asked.proposal!), signal).then(r => r.text),
    enabled: Boolean(asked.proposal), staleTime: Infinity, retry: false })
  const proposal: SummaryProposal | { why: string } | null = asked.proposal ? (proposalRead.data != null ? proposalOf(proposalRead.data, layoutKey(asked)) : proposalRead.error ? { why: `not read: ${proposalRead.error.message}` } : null) : null
  const proposed = isDrawable(proposal) ? proposal : null
  const pages = useMemo(() => {
    const key = layoutKey(asked)
    return proposed && key ? { ...user.pages, [key]: proposed.def } : user.pages
  }, [asked, user.pages, proposed])
  const spec = useMemo(() => applyLayout(asked, pages), [asked, pages])
  const plan = briefPlan(spec)
  // One read per opening says the brief was viewed, on which face and with which blocks (brief-use). A failure costs
  // the page nothing.
  const view = briefViewHeader(spec)
  useEffect(() => {
    serverFetch('/health', { cache: 'no-store', headers: { 'X-Bifrost-View': view } }, { observe: false }).catch(() => undefined)
  }, [view])
  // Every read of briefReadList, through the engine (useBriefSources); the reads below it are the page's own.
  const reads = useBriefSources(spec, plan)
  const ev = reads.query('evaluation') as UseQueryResult<Evaluation>
  const ledger = reads.query('ledger')
  const guardHints = reads.read('guardHints')
  const ledgerLines = reads.read('ledgerLines')
  const noteIds = spec.notes.map(n => n.id)
  const lineNoteFor = spec.blocks.includes('line-plan') ? spec.line : null
  const lineNote = useQuery({ queryKey: ['brief', 'line-note', lineNoteFor], queryFn: ({ signal }) => latestLineNote(lineNoteFor as string, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: lineNoteFor != null, staleTime: 60_000, retry: false, refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false })
  // Each shown conclusion's line, its newest note under its card (conclusion format v1: the line's own words).
  const noteLines = conclusionLines([...spec.blocks, ...(spec.cards ?? [])])
  const conclusionNotes = useQuery({ queryKey: ['brief', 'conclusion-notes', noteLines.join(',')], queryFn: ({ signal }) => latestLineNotes(noteLines, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: noteLines.length > 0, staleTime: 60_000, retry: false })
  const notes = useQuery({ queryKey: ['brief', 'notes', noteIds.join(',')], queryFn: ({ signal }) => readNotes(noteIds, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: noteIds.length > 0, staleTime: 300_000, retry: false })
  const seats = reads.read('seats')
  const signers = seats?.ok ? seatByThread(seats.data) : null
  const taskSession = seats?.ok ? seats.data.find(s => s.seat === spec.line)?.thread : undefined
  // line-plan asks again every LIVE_REFRESH_MS while the page is open and in front (not while the tab is hidden): the items' activity, Recent and the ledger move by themselves.
  const live = plan.tasks ? { refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false } : {}
  // The task letters need the map for the sub-lines: the same cached read as the workforce query, so one request serves both.
  const client = useQueryClient()
  const aliveMap = () => client.fetchQuery({ queryKey: ['brief', 'workforce'], queryFn: ({ signal }) => fetchAliveMap(signal), staleTime: 30_000, retry: false })
  const tasks = useQuery({ queryKey: ['brief', 'tasks', spec.line, taskSession], queryFn: ({ signal }) => readLineTasks(spec.line!, taskSession!, x => fetchHandedTasks(x, signal), aliveMap), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  // Round 3 (LANE-FACE3-NOW): who is idle and why, and the asks with no letter back; asked with the task letters.
  const teamIdle = useQuery({ queryKey: ['brief', 'team-idle', taskSession], queryFn: ({ signal }) => fetchTeamIdle(taskSession!, signal), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  const unanswered = useQuery({ queryKey: ['brief', 'unanswered', taskSession], queryFn: ({ signal }) => fetchUnanswered(taskSession!, Date.now(), signal), enabled: plan.tasks && Boolean(taskSession), staleTime: 30_000, retry: false, ...live })
  // The CI report and the CI page's targets: the CI line's newest brief note.
  const ciNote = useQuery({ queryKey: ['brief', 'line-note', CI_LINE], queryFn: ({ signal }) => latestLineNote(CI_LINE, p => fetchArtifactList(p, signal), p => fetchArtifactText(p, signal)), enabled: plan.ciNote, staleTime: 60_000, retry: false })
  const ciTargets = reads.read('ciTargets')
  // The board's head: the seat's duty card and the agent sitting it (Owner 12-06: a board names who works it, with what).
  const onBoard = spec.line != null && spec.preset === 'plan'
  // Summaries drawn as tiles with the one-widget pick (Owner 12-07): the Board, CI/CD (8-5-ci-brief F2, m_01M97MEZZD)
  // and the Station (8-6-station-brief) first.
  // Since 12-08 every registered summary (Owner: the SDK page's head showed nothing and led nowhere), and a summary of
  // the user's own (BRIEF-SPEC 5f).
  const tiled = onBoard || (spec.preset != null && UI_PRESETS.some(p => p.id === spec.preset)) || spec.page != null
  // The preset's pairing counts its tools' calls and skills' runs on their own read (registry serves).
  const servesUse = useQuery({ queryKey: ['brief', 'serves-use', spec.days, plan.servesNames.join(',')], queryFn: ({ signal }) => fetchBriefEvaluation(spec.days, plan.servesNames, signal, false), enabled: plan.servesNames.length > 0, staleTime: 60_000, retry: false })
  // The CI page reads this window and the one before by day (By day, the tiles' small lines) and what each environment
  // runs (Merge flow). Neither holds the page: its sections say "not read yet" until they come.
  const ci = isCiPage(spec)
  const ciSeries = useQuery({ queryKey: ['brief', 'ci-series', ciSeriesDays(spec.days), plan.names.join(',')], queryFn: ({ signal }) => fetchBriefSeries(ciSeriesDays(spec.days), plan.names, signal), enabled: ci, staleTime: 60_000, retry: false })
  // Which platform this is: STG keeps none of PROD's action record, guard ledger or heartbeats.
  const identity = useQuery({ queryKey: ['platform', 'identity'], queryFn: ({ signal }) => fetchPlatformIdentity(signal), staleTime: 300_000, retry: 1 })

  const evaluation = reads.sources.evaluation as Read<Evaluation> | undefined
  const pending = (on: boolean, q: { isPending: boolean }) => on && q.isPending
  // An address cut to Handed out waits for its task letters; the list's reads say themselves which the page waits for.
  const handedOutOnly = plan.tasks && Boolean(taskSession) && spec.part != null && spec.part.includes('handed-out')
  const stillReading = (what: string) => ({ ok: false as const, reason: `still reading ${what}; the page fills it in when it comes` })
  // The page no longer waits for its list's reads (BRIEF-SPEC 5j): each block waits only for the reads it touches and
  // is drawn as still reading meanwhile (reads.pending); the slowest read holds its own card, not the page. The page's
  // own reads that still hold it are the notes the address names (they are its content) and an address cut to Handed
  // out; the line's newest note and the CI line's fill in when they come, like the conclusions' notes.
  const waiting = pending(handedOutOnly, tasks) || pending(noteIds.length > 0, notes) || identity.isPending
  const evaluationNow: Read<Evaluation> = evaluation ?? { ok: false, reason: 'still reading the readings; the page fills them in when they come' }
  const allNotes: BriefNote[] = notes.data?.map(n => withSeat(n, signers)) ?? (notes.isError ? noteIds.map(id => ({ id, missing: `notes not read: ${String(notes.error)}` })) : [])
  // A note the address names for the plan's own line is drawn in the plan's note place (slottedNote), not twice.
  const slot = slottedNote(spec, allNotes)
  const noteList: (BriefNote | null)[] = allNotes.map((n, j) => (j === slot ? null : n))
  const ns = identity.data?.namespace ?? null
  const sources: BriefSources | null = !waiting
    ? {
        ...reads.sources, evaluation: evaluationNow,
        // A note found late fills in on the next render; the cards never wait for one.
        ...(conclusionNotes.data ? { conclusionNotes: new Map([...conclusionNotes.data].map(([l, n]) => [l, 'missing' in n ? n : withSeat(n, signers)])) } : {}),
        ...(plan.tasks && taskSession ? { teamIdle: readOf(teamIdle) ?? stillReading('the team'), unanswered: readOf(unanswered) ?? stillReading('the letters') } : {}),
        ...(slot >= 0 ? { lineNote: allNotes[slot] } : lineNoteFor != null && lineNote.data ? { lineNote: withSeat(lineNote.data, signers) } : lineNoteFor != null && lineNote.error ? { lineNote: { missing: `notes not read: ${String(lineNote.error)}` } } : {}),
        ...(plan.ledger != null ? { tasks: readOf({ ...tasks, data: tasks.isError ? undefined : tasks.data }) } : {}),
        ...(plan.ciNote ? { ciNote: ciNote.data ? withSeat(ciNote.data, signers) : ciNote.error ? { missing: `notes not read: ${String(ciNote.error)}` } : { missing: 'not read yet' } } : {}),
        prodRecords: ns == null ? null : ns === 'bifrost-platform-prod',
      }
    : null
  const denied = (['evaluation', 'mcpTools', 'actions', 'hooks'] as const).map(reads.query).some(q => q.isError && /\b40[13]\b|denied|token|sign/i.test(String(q.error)))

  // When the page read, as get_brief says it: the newest answer of any of its reads, failed ones too (task m_01M979X5AQ:
  // a page that reads no readings said no time where the agent's text did).
  const answeredAt = Math.max(0, ...briefReadList(spec, plan).filter(r => r.on).map(r => { const q = reads.query(r.key); return Math.max(q.dataUpdatedAt, q.errorUpdatedAt) }))
  const sub = headLine(spec, ev.data, ev.dataUpdatedAt || answeredAt || undefined)
  const built = waiting || !sources ? null : buildBlocks(spec, sources, reads.pending)
  // Cards (preset=plan, b=<block>@s): worked out from the line-plan block; its drawing stays only when the address shows it.
  // The cards are worked out as of the page's last read, so each card's time and countdown agree with the head's
  // (Owner 12-07: the card said 58 s to go while the head said 28 s).
  // The widget the board's summary strip shows alone; another address starts again from All.
  const [picked, setPicked] = useState<string | null>(null)
  // The summary being edited (BRIEF-SPEC 5f, 5h): the panel is open and its cards are dragged to move them.
  const [editing, setEditing] = useState(false)
  useEffect(() => { setEditing(false) }, [spec.preset, spec.page])
  const arrangement = summaryArrangement(spec, user)
  const placed = new Set([...arrangement.order, ...widgetsOf(arrangement)])
  // Every change is kept at once and can be taken back for five seconds, by the toast or ⌘Z (BRIEF-SPEC 5h: change
  // without asking, then offer the way back). A second change while the toast is up starts its five seconds again
  // and goes back one step.
  const [undo, setUndo] = useState<{ from: typeof arrangement; said: string; n: number } | null>(null)
  const keep = (a: typeof arrangement, said: string) => {
    if (a === arrangement) return
    setUndo(u => ({ from: arrangement, said, n: (u?.n ?? 0) + 1 }))
    saveArrangement(spec, user, a)
  }
  const nameOf = (id: string) => (id in arrangement.groups ? arrangement.groups[id]!.title || 'Group' : widgetName(id))
  const leaveProposal = () => { window.location.hash = briefHash({ ...asked, proposal: null }) }
  const keepProposal = () => {
    if (!proposed) return
    keep(arrangementOf(proposed.def, []), 'Kept the proposed arrangement')
    leaveProposal()
  }
  const arrange = editing && !proposed && layoutKey(spec) ? {
    movable: (id: string) => placed.has(id),
    move: (id: string, t: Parameters<typeof moveTo>[2]) => keep(moveTo(arrangement, id, t), 'into' in t ? `${nameOf(id)} moved into ${nameOf(t.into)}` : `${nameOf(id)} moved`),
    remove: (id: string) => keep(takeOff(arrangement, id), id in arrangement.groups ? `${nameOf(id)} ungrouped` : `${nameOf(id)} taken off`),
    setGroup: (key: string, change: { title?: string; size?: 'L' | 'XL' }) => keep(setGroup(arrangement, key, change), change.size ? `${nameOf(key)} made ${change.size}` : `Group renamed`),
  } : undefined
  useEffect(() => { setPicked(null) }, [spec.line, spec.preset])
  useEscCloses(spec.as === 'page' && opensInPlace(spec) ? spec.open ?? [] : [], id => { window.location.hash = briefHash({ ...spec, open: (spec.open ?? []).filter(x => x !== id) }) })
  const readAt = Math.max(ev.dataUpdatedAt, ledger.dataUpdatedAt) || null
  const planCardsFresh = built ? briefCards(spec, built, readAt ?? undefined) : null
  // While a summary reads again after its list changed (moved, grouped, added: BRIEF-SPEC 5h, 5i), its last cards stay,
  // in the new order and without what was taken off, so the page does not go blank under the user's hand.
  const lastCards = useRef<{ key: string; v: BriefCards } | null>(null)
  const pageKey = layoutKey(spec)
  if (planCardsFresh && pageKey) lastCards.current = { key: pageKey, v: planCardsFresh }
  const stale = !planCardsFresh && pageKey && lastCards.current?.key === pageKey ? lastCards.current.v : null
  const planCardsValue = planCardsFresh ?? (stale && spec.cards ? { ...stale, cards: spec.cards.flatMap(id => stale.cards.filter(c => c.id === id)) } : null)
  const blocks = built ? blocksBesideCards(spec, built) : null
  // Full forms: plan-items draws its own rows; the others head the plan drawing's sections.
  const planView = built ? builtPlan(built) : null
  const itemsValue = planView && spec.full.includes('plan-items') ? itemsFull(planView, spec.group, spec.order) : null
  const drawnFull = spec.full.filter(f => f !== 'plan-items')
  const items = blocks ? pageItems(spec, blocks, noteList) : null
  // A page that is one full form and nothing else: its full head is the page's head.
  const alone = planCardsValue == null && spec.full.length > 0 && (items?.length ?? 0) <= (drawnFull.length ? 1 : 0)
  // Who and where, read in the one place every brief head reads it (useBriefHead).
  const headOf = useBriefHead(headWhere(spec, alone ? spec.full[0]! : null))

  const headNotes = (
    <>
      {spec.ignored > 0 ? <p className="brief-note">{spec.ignored} part{spec.ignored === 1 ? '' : 's'} of the address not understood and left out.</p> : null}
      {denied ? <p className="brief-note">Some reads were refused: <a href="/">sign in on the Console</a>, then come back to this address.</p> : null}
    </>
  )

  if (spec.as === 'text')
    return (
      <main className="brief" data-testid="brief">
        {/* The agent's text keeps a way back to the page it was drawn from (task m_01M9A7DXAD). */}
        <p className="brief-as-head" data-testid="brief-as-head"><span className="brief-as-switch" role="group" aria-label="View"><a className="brief-as" href={viewHref(spec, 'page')} title="The same view drawn for a person">Page</a><span className="brief-as" aria-current="page">Agent view</span></span><span>what get_brief as=text gives for this address</span></p>
        {built ? <pre className="brief-text" data-testid="brief-text">{briefText(spec, built, sub, denied, noteList, headServes(spec, plan.hints ? guardHints : undefined, plan.servesNames.length ? readOf(servesUse) : undefined))}</pre> : <pre className="brief-text">reading the system…</pre>}
      </main>
    )

  if (ci) {
    const page = evaluation ? ciPage(spec, evaluation, readOf(ciSeries), reads.read('reach'), ciTargets) : null
    const read = ev.dataUpdatedAt ? `${READ_AT.format(new Date(ev.dataUpdatedAt))} CT` : 'now'
    // One section alone is a widget under the same head, as a plan widget alone is (its own SectionPage head under it).
    const part = spec.ciPart?.length === 1
    return (
      <main className="brief" data-testid="brief" data-ci="">
        <BriefHead title="CI" of={headOf} text={viewHref(spec, 'text')}
          window={sub.replace(/^Read [^·]+ · /, '')} read={ev.dataUpdatedAt || null} tags={part ? undefined : [{ label: 'system', title: "The system's numbers" }]}
          scope={part ? null : <span className="ci-days"><SegmentControl value={String(spec.days)} onChange={v => { window.location.hash = briefHash({ ...spec, days: Number(v) }) }} options={DAY_CHOICES.map(d => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))} ariaLabel="Days in the window" /></span>}
          notes={headNotes} onRefresh={() => { void client.invalidateQueries({ queryKey: ['brief'] }) }} />
        {page ? <CiDrawing page={page} spec={spec} read={read} /> : <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />}
      </main>
    )
  }

  // Every page uses the screen's width (Owner 12-08: a widget's own page sat in a 760 px column on a desktop and an
  // iPad alike); its prose keeps a reading width (brief.css). The plan block still draws two columns (plan-page §二).
  const wide = true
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
  // Cards that open in place (open=, Foundation 地图's design 12-07): the block's own table under the card's row, from
  // the reads the page already made for the card; the address keeps which are open.
  // The summary's opening (BRIEF-SPEC 5q): what its goal is and how far its widgets are, above the widgets.
  const goal = planCardsValue ? summaryGoal(spec.preset, planCardsValue.cards) : null
  // The opening is the page's conclusion: its card would say the same judgement a second time (one with a table stays).
  const cardsValue = goal && planCardsValue && !picked ? { ...planCardsValue, cards: cardsUnderOpening(planCardsValue.cards) } : planCardsValue
  const strip = tiled && planCardsValue ? (goal ? tilesUnderOpening(planCardsValue.cards) : planCardsValue.cards) : null
  // A preset of bands (Now, Health, Build, Debt) is drawn as them, unless the user keeps an arrangement or edits one.
  const bands = planCardsValue && !editing && !proposed && !pages[layoutKey(spec) ?? ''] ? bandsOf(spec, planCardsValue.cards) : null
  const canOpen = opensInPlace(spec)
  const setOpen = (open: CardId[]) => { window.location.hash = briefHash({ ...spec, open }) }
  const opening: CardOpening | null = canOpen && built ? {
    open: spec.open ?? [],
    toggle: id => setOpen(toggleOpen(spec.open ?? [], id as CardId)),
    detail: id => <CardDetail key={id} id={id} block={built.find(b => b.id === id)} days={spec.days} href={briefHash({ blocks: [id as BlockId], pipeline: spec.pipeline, days: spec.days, domain: spec.domain, repo: spec.repo ?? null, line: spec.line })} onClose={() => setOpen((spec.open ?? []).filter(x => x !== id))} />,
  } : null
  return (
    <main className="brief" data-testid="brief" {...(wide ? { 'data-wide': '' } : {})}>
      {/* Every level draws the same head (Owner 12-07): a widget alone too, its own name and faces under it. */}
      {(
        <BriefHead
          title={spec.pageTitle ?? head?.title ?? 'Brief'}
          of={headOf}
          mark={planCardsValue == null && [...spec.full, ...spec.blocks].length === 1 ? KIND_OF.get([...spec.full, ...spec.blocks][0]!) : undefined}
          text={viewHref(spec, 'text')}
          // A widget alone keeps its scope, ask and source under its own head (FullHead): not twice.
          scope={alone ? null : planView && (planCardsValue || spec.full.length) ? (planCardsValue?.cards.some(c => c.id === 'plan-conclusion') ? null : <PlanScope spec={spec} view={planView} />) : spec.preset === 'verify' ? <AuditScope spec={spec} lines={(ledgerLines?.ok ? ledgerLines.data.lines : []).map(l => l.id)} /> : null}
          jumps={head?.jumps}
          window={head?.usesDays ? windowShort(spec, ev.data?.window?.from, ev.data?.window?.to) : null}
          windowFull={head?.usesDays ? sub.replace(/^Read [^·]+ · /, '') : null}
          tools={!alone && layoutKey(spec) ? <SummaryTools spec={spec} user={user} editing={editing} setEditing={setEditing} /> : null}
          read={readAt}
          written={head?.written ?? null}
          tags={alone ? undefined : head?.tags}
          notes={headNotes}
          summary={strip}
          stripBelow={goal != null}
          asks={alone ? undefined : head?.asks}
          every={plan.tasks ? LIVE_REFRESH_MS : null}
          picked={picked}
          onPick={setPicked}
          onRefresh={() => { void client.invalidateQueries({ queryKey: ['brief'] }) }}
          serves={headServes(spec, plan.hints ? guardHints : undefined, plan.servesNames.length ? readOf(servesUse) : undefined)}
        />
      )}
      {goal ? <SummaryGoalView s={goal} alone={bands != null || picked != null} tabs={bands ? null : strip?.length ? <SummaryStrip cards={strip} picked={picked} onPick={setPicked} /> : null} /> : null}
      {asked.proposal ? <ProposalBar proposal={proposal} name={widgetName} onKeep={keepProposal} onDismiss={leaveProposal} /> : null}
      <UndoToast key={undo?.n ?? 0} open={undo != null} message={undo?.said ?? ''} onAction={() => { if (undo) saveArrangement(spec, user, undo.from) }} onClose={() => setUndo(null)} />
      {bands ? <CastView bands={bands} unclassed={planCardsValue!.cards.filter(c => !KIND_OF.has(c.id))} spec={spec} built={built} whole={b => <BlockView block={b} days={spec.days} named={false} />} />
        : cardsValue ? <PlanCardsView value={cardsValue} spec={spec} only={tiled ? picked : null} opening={opening} keep={tiled} {...(arrange ? { arrange } : {})} {...(spec.arrangement && Object.keys(spec.arrangement.groups).length ? { arrangement: spec.arrangement } : {})} /> : null}
      {itemsValue ? (
        <ItemsFull f={itemsValue} row={spec.row} groupHref={k => fullAddress(spec, 'plan-items', k ?? undefined)}
          head={fullHeadOf(['plan-items'], spec.order === 'urgency' ? 'grouped by state, the group that wants someone first · longest stopped first' : `by ${spec.order}, as the card`)} />
      ) : null}
      <NowOnly.Provider value={nowOnly}>
      {items ? items.map((i, k) => ('note' in i ? <NoteView key={`note-${i.note.id}`} note={i.note} days={spec.days} /> : (
        <Fragment key={`${i.id}-${k}`}>
        {items.length === 1 && i.card?.face?.kind === 'stations' && planCardsValue == null ? <div className="bands"><KindFace face={i.card.face} /></div> : null}
        <BlockView block={i} days={spec.days} named={items.length > 1 || planCardsValue != null}
          fullHead={i.id === 'line-plan' && drawnFull.length ? fullHeadOf(drawnFull, "in the plan's standard order") : undefined} />
        </Fragment>
      ))) : <ViewState kind="loading" title="Reading the system" rows={6} cols={4} />}
      </NowOnly.Provider>
    </main>
  )
}

/** One card opened in place: a whole row under the card's row, the block's own table (what b=<block> draws), its way
 *  to a page of its own, and × to close. Esc closes the one with the focus, else the newest. */
function CardDetail({ id, block, days, href, onClose }: { id: string; block: Block | undefined; days: number; href: string; onClose: () => void }) {
  // The detail is XL: its table keeps the rows XL holds, the rest under +N more beside the way to the whole (the widget
  // standard: a card never grows to its content). Measured once drawn, again when the cell or the block changes.
  const body = useRef<HTMLDivElement>(null)
  const all = block?.rows.length ?? 0
  const [shown, setShown] = useState(all)
  const [size, setSize] = useState(0)
  useEffect(() => { setShown(all) }, [block, all, size])
  useEffect(() => {
    const el = body.current
    if (!el || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(() => setSize(el.clientHeight * 10000 + el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = body.current
    const over = el ? el.scrollHeight - el.clientHeight : 0
    if (!el || over <= 1 || shown <= 1) return
    const trs = el.querySelectorAll('tbody tr')
    const h = trs.length ? (trs[trs.length - 1]!.getBoundingClientRect().bottom - trs[0]!.getBoundingClientRect().top) / trs.length : 24
    setShown(n => Math.max(1, n - Math.max(1, Math.ceil(over / Math.max(h, 1)))))
  })
  const more = all - shown
  return (
    <section className="card-detail" id={`card-detail-${id}`} data-detail={id} aria-label={`${block?.title ?? id}: detail`}>
      <div className="card-detail-bar">
        {more > 0 ? <span className="card-detail-more">+{more} more</span> : null}
        <a className="card-detail-new" href={href} target="_blank" rel="noopener">Open in a new page ↗</a>
        <button type="button" className="card-detail-x" aria-label="Close" title="Close (Esc)" onClick={onClose}>×</button>
      </div>
      <div className="card-detail-body" ref={body}>
        {block ? <BlockView block={more > 0 ? { ...block, rows: block.rows.slice(0, shown) } : block} days={days} /> : <p className="brief-empty">This block was not built on this page.</p>}
      </div>
    </section>
  )
}

/** Esc closes an open card's detail: the one holding the focus (or whose card does), else the newest. */
function useEscCloses(open: readonly string[], close: (id: string) => void) {
  useEffect(() => {
    if (!open.length) return
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const at = document.activeElement
      const held = at?.closest('[data-detail]')?.getAttribute('data-detail') ?? at?.closest('[data-open]')?.getAttribute('data-card')
      close(held && open.includes(held) ? held : open[open.length - 1]!)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })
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

