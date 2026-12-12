import type { ScanPlaces } from './scanPlaces'
import type { IssuesRead } from './lawBlocks'
import type { CatalogIndexResponse, DomainStatusResponse, PoolResponse } from '@/domains/foundation/catalog/api/domainStatus'
import type { TelemetryOverviewResponse } from '@/api/clusterTypes'
import type { TeamIdleRead } from './teamIdle'
import type { LettersRead } from './noReply'
import type { Lineage } from './liveActivity'
import type { LineDebt } from './lineDebt'
import type { StationAsks, TaskList } from './handedOut'
import type { BriefNote } from './briefNotes'
import type { LedgerLines } from './linesBlocks'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import type { PlanSectionId, PlanView } from './planView'
import type { LedgerLine } from './lineBlocks'
import type { Reach } from './reachBlock'
import type { OwnerQuestion, OwnerRequest } from './ownerBlocks'
import type { AliveMap } from './aliveBlocks'
import type { Capabilities, CapRefs, CapPart, CapShape } from './capabilityBlocks'
import type { Overlap } from './mapDivision'
import type { BusObserve } from '../../domains/foundation/bus/busNerve'
import type { FoundationAcceptance } from './foundationBlocks'
import type { Mailboxes } from './mailBlocks'
import type { BlockId } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import type { GuardHints } from './stationBlocks'
import type { LineageResponse } from '@/api/lineage'
import type { CiTarget } from './ciGlance'
import type { ApprovalReadings } from '@/api/readings'

/*
 * What a brief block is made of, and how a reading becomes a cell. Every number is a reading's own value or a count
 * of a list the platform served; the page adds nothing up that it could get wrong except plain sums of one reading's
 * rows and counts of distinct names, and says which. A reading the readout has no value for says "not measured"
 * (LAW-8); a record this platform does not keep says "not read here", never 0.
 */

export type Reading = {
  name: string
  labels?: Record<string, string>
  value: number | null
  unit?: string
  status?: string
  samples?: number
  min_samples?: number
  note?: string
  prev?: number | null
  prev_status?: string
  /** The window before's labels, when they differ from this window's. */
  prev_labels?: Record<string, string>
  delta?: number | null
  /** Only a row a standard sets a target on: whether it is met (null: not measured), and the window before's. */
  standard?: string
  target?: number
  better?: 'higher' | 'lower'
  met?: boolean | null
  prev_met?: boolean | null
  /** The map's domain it is of. */
  owner_domain?: string
  definition?: { code?: string; version?: string; /** How it is counted, in words. */ rule?: string; /** What it says, and what it is sorted under, in its domain's own words. */ means?: string; category?: string; /** What counts in it and what does not. */ what_counts?: string; /** Of a law scan: what main holds, or hits on the window's commits. */ counts?: 'stock' | 'flow' }
  /** The reading's own window (a per-day series gives each day its own). */
  window?: { from: string; to: string; days?: number }
}
export type Window = { from: string; to: string; days: number; zone?: string }
export type Evaluation = { window?: Window; previous_window?: Window; readings?: Reading[] }
export type HookSet = { host: string; vendor: string; hooks?: string[] | null; skills?: string[] | null; stale?: boolean }
export type HookSets = { hosts?: HookSet[] }
export type McpToolEntry = { name: string; description: string; implemented?: boolean }
export type McpSession = { session: string; harness?: string; code?: string; behind?: number | null; last_seen?: string; calls?: number }
export type McpOverview = { sessions?: { rule?: string; since?: string; current?: number; behind?: number; unknown?: number; items?: McpSession[] } }
export type ActionEntry = { id: string; tier: string; domain?: string; description: string }
/** One harness's lists on main, as the scan kept them (GET /api/v1/catalog/services-manifest); since is when the
 *  scan first saw each name ("hook:<name>", "skill:<name>"). skills null where the repository keeps none (Codex). */
export type HarnessManifest = { hooks?: string[] | null; skills?: string[] | null; digest?: string; since?: Record<string, string> }
export type ServicesManifest = { commit?: string; at?: string; first_scan?: string; claude?: HarnessManifest; codex?: HarnessManifest }
/** One session's last lists with each name's first sighting (GET /api/v1/agent/sessions/manifests), session named
 *  as the MCP overview names it. */
export type SessionManifest = {
  session: string; thread?: string; sidebar?: string; harness: string; host?: string; hooks?: string[] | null; skills?: string[] | null; reported_at?: string; first_seen?: Record<string, string>
  /** Each loaded skill's version mark ("v7 12-04") and each workspace checkout's 12-hex HEAD, as the heartbeat last sent them. */
  skill_versions?: Record<string, string>; checkouts?: Record<string, string>; checkouts_at?: string
}

/** One source's answer, or why there is none. */
export type Read<T> = { ok: true; data: T } | { ok: false; reason: string }

/** The part of GET /api/v1/governance/instruments the brief reads. */
export type Instruments = { skills: { name: string; description: string; path: string; laws: string[] }[]; mcp: { servers: { name: string; transport: string }[] } }

export type BriefSources = {
  /** The sources block files declare for themselves (blockSource.ts), each under src:<name>. */
  [source: `src:${string}`]: Read<unknown> | undefined
  evaluation: Read<Evaluation>
  /** The places law_scan_ui_block_standard found, each a block and a clause it misses (plugin-alignment, BRIEF-SPEC 5k). */
  alignmentPlaces?: Read<import('./scanPlaces').ScanPlacesOne>
  mcpTools?: Read<{ tools: McpToolEntry[]; implemented_count: number }>
  actions?: Read<ActionEntry[]>
  hooks?: Read<HookSets>
  /** What main declares (GET /api/v1/governance/instruments): each Skill's description and the laws its SKILL.md
   *  cites, and the MCP servers .mcp.json names. Only the parts the services blocks use. */
  instruments?: Read<Instruments>
  /** The MCP servers' sessions: which code each runs and how far behind main (GET /api/v1/mcp/overview). */
  mcpOverview?: Read<McpOverview>
  /** One reading per day for the trend view (evaluation readout, series=day); absent unless the view is trend. */
  series?: Read<Evaluation>
  /** main's hook and skill lists per harness, with when each landed (services-current). */
  servicesManifest?: Read<ServicesManifest>
  /** each session's reported lists with first sightings (services-current). */
  sessionManifests?: Read<SessionManifest[]>
  /** The station's desk: the tasks to roster:11-station, every state (station-desk, station-conclusion). */
  stationTasks?: Read<TaskList>
  /** The letters handed out on what the map's division falls short of (map-division). */
  divisionTasks?: Read<TaskList>
  /** The audit's desk: the tasks to roster:<audit seat>, every state (audit-desk). */
  auditTasks?: Read<TaskList>
  /** The Owner's issues as the legislation line records them (law-issues). */
  ownerIssues?: Read<IssuesRead>
  /** The asks sent to the station, the last week: counts and waits (letters-asks). */
  stationAsks?: Read<StationAsks>
  /** The bus's picture of the team at work: letters, unanswered asks, who hears each topic (mail-*, bus-traffic). */
  busObserve?: Read<BusObserve>
  /** Every mailbox's unread letters, totals summed by the platform (mail-backlog, bus-conclusion). */
  mailboxes?: Read<Mailboxes>
  /** The compute readings (GET /api/v1/telemetry/overview?group=compute; compute-conclusion). */
  computeReadings?: Read<TelemetryOverviewResponse>
  /** The map's conclusion: the domain lights, the off-map entries of one repository, the classes of things. */
  mapStatus?: Read<DomainStatusResponse>
  mapPool?: Read<PoolResponse>
  mapIndex?: Read<CatalogIndexResponse>
  /** Foundation's lights, uses between domains and coverage (foundation-conclusion, foundation-walls). */
  foundationStatus?: Read<DomainStatusResponse>
  /** The newest decoupling acceptance however old, or reading null before the first (foundation-conclusion). */
  foundationAcceptance?: Read<FoundationAcceptance>
  /** The off-map entries of the place the map's off-map block shows (map-off-map). */
  mapOffPool?: Read<PoolResponse>
  /** Every thread's mail waiting unread past 30 min (team-idle all=1's unheard): the doorbell and the station's own. */
  allIdle?: Read<TeamIdleRead>
  /** The hook hints given in the window (station-hints). */
  guardHints?: Read<GuardHints>
  /** Whether this platform keeps the PROD records (action record, guard ledger, host heartbeats): false on STG,
   *  where those blocks say "not read here"; null while /health is not read. */
  prodRecords?: boolean | null
  /** What each environment runs and the commits main has that it lacks (services-reach). */
  reach?: Read<Reach>
  /** Who holds the release window now (line-plan: a release stage names it). */
  releaseWindow?: Read<ReleaseWindowResponse>
  /** The line's newest note (put_brief_note with line), shown on top of line-plan, or why none is. */
  lineNote?: BriefNote | { missing: string }
  /** Each shown conclusion's line with its newest note, or why none is shown (conclusionLines). */
  conclusionNotes?: ReadonlyMap<string, BriefNote | { missing: string }>
  /** The roster's seats with the thread that sits each (GET /api/v1/catalog/seats): a session named by its line. */
  seats?: Read<SeatEntry[]>
  /** The CI line's targets: its standards bound to a reading (ci-highlights and the CI page). */
  ciTargets?: Read<CiTarget[]>
  /** The CI line's newest brief note, or why there is none (ci-issues). */
  ciNote?: BriefNote | { missing: string }
  /** One line's ledger (line-plan; line= in the address). */
  ledger?: Read<LedgerLine>
  tasks?: Read<TaskList>
  /** Requests awaiting the Owner's decision (needs-owner). */
  ownerRequests?: Read<OwnerRequest[]>
  /** Questions waiting for the Owner's answer (needs-owner). */
  ownerQuestions?: Read<OwnerQuestion[]>
  /** The ledger's all-lines read (lines-plan). */
  ledgerLines?: Read<LedgerLines>
  /** The map's workforce: each seat's signs of work (line-alive; line-plan: whether an item's doer is awake). */
  workforce?: Read<AliveMap>
  /** What each line opens, by the map (line-capabilities). */
  capabilities?: Read<Capabilities>
  /** Who imports whom between the domains (line-capabilities, line=domains). */
  capRefs?: Read<CapRefs>
  capShape?: Read<CapShape>
  capParts?: Read<CapPart[]>
  /** Which sessions changed another domain's files (map-division). */
  overlap?: Read<Overlap>
  /** Two days of commits with their sessions, Work keys and where they reached (line-plan: activity and Recent). */
  lineage?: Read<Lineage>
  /** The line's tech debt from the register (line-plan's Debt). */
  debt?: Read<LineDebt>
  /** The debt of every line: the count per domain (the owed page without line=). */
  debtAll?: Read<LineDebt>
  /** The places behind each law scan the owed page counts (owed-list's scan rows). */
  scanPlaces?: Read<ScanPlaces>
  /** The line's team, each side session's reason (line-plan's Who is idle). */
  teamIdle?: Read<TeamIdleRead>
  /** The line's asks with no letter back (line-plan's No reply yet). */
  unanswered?: Read<LettersRead>
  /** The platform's newest cards in summary: the state of a card a ledger item waits on (line-plan). */
  cards?: Read<OwnerRequest[]>
  /** The lineage commit graph, release markers and branch lanes (ci-rhythm, ci-merges). */
  ciLineage?: Read<LineageResponse>
  /** What was asked for approval, by day and requester (GET /api/v1/readings/approvals; approvals-readings). */
  approvalReadings?: Read<ApprovalReadings>
}

/** past_threads: the threads the seat sat before thread, from the roster's history (GET /catalog/seats). */
export type SeatEntry = { seat: string; title?: string; domain?: string; thread?: string; past_threads?: string[]; /** Set when the roster ended the seat (its session stopped). */ ended?: string | null; /** "liaison" when nobody sits the seat and the thread only answers its mail. */ via?: string }

/** Each thread the roster has seated, to the seat it sits: a thread that answers for other seats (liaison) is on their
 *  rows too, and the one it sits itself goes before them, as one it sits now goes before one it has left. */
export function seatEntryByThread(seats: readonly SeatEntry[]): Map<string, SeatEntry> {
  const out = new Map<string, SeatEntry>(), rank = (s: SeatEntry) => (s.ended ? 0 : s.via ? 1 : 2)
  for (const s of seats) {
    const t = s.thread?.replace(/^thread:/, ''), had = t ? out.get(t) : undefined
    if (t && (!had || rank(s) >= rank(had))) out.set(t, s)
  }
  return out
}

/** Each thread the roster has seated, now or before, to its seat id: an old thread's words are signed by the seat
 *  that sits elsewhere now. Keys are bare session ids (local_…), as a note's writer or a thread: address names it. */
export function seatByThread(seats: readonly SeatEntry[]): Map<string, string> {
  const bare = (t: string) => t.replace(/^thread:/, '')
  const out = new Map<string, string>()
  for (const s of seats) for (const t of s.past_threads ?? []) if (!out.has(bare(t))) out.set(bare(t), s.seat)
  for (const [t, s] of seatEntryByThread(seats)) out.set(t, s.seat)
  return out
}

/** The seats out of a seats answer, the platform's ({seats}) or the engine's ({data: {seats}}). */
export function seatsOf(body: unknown): SeatEntry[] {
  const o = body as { seats?: unknown; data?: { seats?: unknown } } | null
  const list = Array.isArray(o?.seats) ? o.seats : Array.isArray(o?.data?.seats) ? o.data.seats : null
  if (!list) throw new Error('seats: unexpected answer')
  return list.filter((s): s is SeatEntry => s != null && typeof (s as SeatEntry).seat === 'string')
}

export type Cell = { text: string; title?: string; /** The title is for the page's hover alone: a reader of the text face has it elsewhere (a tool's or a skill's whole description, in the session's own list), so the whole text leaves it out. */ hoverOnly?: boolean; /** Where the cell's text goes on a click (another block's address). */ href?: string; /** A heading row: its one cell spans the table and names the rows under it (a line's API routes, its MCP tools). */ head?: boolean; tone?: 'up' | 'down' | 'muted'; /** A second, smaller line (what a service is for). */ sub?: string; /** Columns this cell covers; the row then has fewer cells. */ span?: number; /** One value per day, oldest first (null: no reading that day); the trend view draws them as bars. */ bars?: (number | null)[]; /** The top of the bars' scale when the whole block shares one (counts); unset: the row's own largest. */ barsTop?: number; /** Days the readout judged too few to give a value (a row with too_few), drawn apart from a day with no record. */ barsFew?: boolean[]; /** The row's part of the whole, 0 to 1; the share view draws it as a bar. */ share?: number }
/** One number over a block's table: the value as served, what it counts, and what lies behind it. */
export type BlockFigure = { value: string; label: string; aside?: string; title?: string; tone?: 'up' | 'down' | 'muted'; href?: string; /** The row of figures it sits in, named once above them (Totals, Gaps). */ group?: string }

export type Block = {
  id: BlockId
  /** The reads it is still waiting for, by what each reads (BRIEF-SPEC 5j): it is drawn as still reading, and every
   *  other block is drawn meanwhile. Absent: built from answers. */
  reading?: string[]
  /** The text face (as=text) keeps every row, not the first DIGEST_ROWS: a plan's sections, a per-domain table. */
  wholeInText?: true
  /** The text face keeps the first column's short second line too (a value's is kept for every block). */
  nameSubInText?: true
  title: string
  columns: string[]
  rows: Cell[][]
  /** Why the block has no rows, when it has none. */
  empty?: string
  /** One line above the table: what got worse than the window before, so a reader can judge without reading every row. */
  lead?: string
  /** Where the numbers come from, one short line. */
  source: string
  /** A row of numbers over the table, each as the read serves it (never summed here, widget contract 5): what the
   *  reader looks at first (line-capabilities' three gaps). */
  figures?: BlockFigure[]
  /** Links that narrow the block to one of its parts (line-capabilities' lines); on: the one the address keeps. */
  filters?: { label: string; href: string; on: boolean; /** Shown on hover (the seat id behind a line's name). */ title?: string; /** The run of filters it sits in, named once before them. */ group?: string }[]
  /** The page draws this block wide (a table of many columns), not in the reading column. */
  wide?: boolean
  /** The notes sit behind one fold under the table ("How it is measured"); the text face keeps them whole. */
  foldNotes?: boolean
  /** Why a cell says not measured or too few, one line each, so a phone (no hover) sees it too. */
  notes?: string[]
  /** The definitions that read the same on every read (how a thing is counted, how names are formed); never this
   *  read's reasons or numbers, which go in notes. The text face names them in one line unless the address asks
   *  for them whole (rules=1); the page folds them under How it is measured, after the notes. */
  rules?: string[]
  /** The raw errors behind the notes or the empty line, as read: behind the i on the page, whole in the text face. */
  details?: string[]
  /** The view the address asked for that this block cannot be drawn in: it keeps its table (an agent records a
   *  missing view, brief:no-view). */
  noView?: 'trend' | 'share'
  /** The trend view's first and last day (Chicago), shown under its By day header. */
  axis?: string
  /** The plan blocks' own drawing (goal, one bar, items by state); the rows stay for the text face. */
  plan?: PlanView
  /** Its summary form, when the block works one out from its own reads (the station's blocks, and the services
   *  blocks the station's page shows as cards). */
  card?: CardSummary
  /** How each table column is drawn, in column order (widget contract: the block says it; the frame's stylesheet names
   *  no block). Left out: the first column is the entity, the rest numbers. */
  cols?: (ColSpec | undefined)[]
  /** Selected line-plan sections, shared by its text face and section-note placement. */
  sections?: { id: PlanSectionId; rows: Cell[][]; lead?: string; notes: string[]; agentNotes?: BriefNote[] }[]
}

/** One table column as its block declares it. width: its share of the table (narrow: at 640px and under). role: text
 *  takes room and folds, wrap folds inside a long word too (the first column is always the entity). wrap: word folds
 *  inside a word only when one part is wider than the column, any anywhere, keep never inside a word (a domain whole),
 *  normal at spaces, nowrap on one line (narrowWrap: normal at 640px and under). clip: text drops the ellipsis, all
 *  lets the cell show whole. */
export type ColSpec = { width?: string; narrow?: string; role?: 'text' | 'wrap'; wrap?: 'word' | 'any' | 'keep' | 'normal' | 'nowrap'; narrowWrap?: 'normal'; clip?: 'text' | 'all'; /** Left out at 640px and under, where the table keeps only what answers its question. */ hideNarrow?: boolean }

export const NOT_MEASURED = 'not measured'

/**
 * A reason as one line in plain words. A source's raw error (a URL, a query, several lines, a long text) becomes what
 * failed and how, and the raw text is returned beside it for the i (ci-queue printed a whole Prometheus query address
 * on the page, 10-cockpit/I21 2026-12-05).
 */
export function plainReason(raw: string): { text: string; raw?: string } {
  const t = raw.trim()
  if (t.length <= 140 && !/\n|https?:\/\/|query=|[{}<>]/.test(t)) return { text: t }
  const what = /prometheus|:9090|\/api\/v1\/query/i.test(t) ? 'Prometheus' : 'the source'
  const status = /\b(?:HTTP|status(?: code)?)[:\s]+(\d{3})\b/i.exec(t)?.[1]
  const how = /timeout|deadline exceeded|timed out/i.test(t) ? 'timed out' : /connection refused|no such host|dial tcp/i.test(t) ? 'unreachable' : status ? `HTTP ${status}` : null
  return { text: `${what} could not be read${how ? ` (${how})` : ''}`, raw: t }
}
export const NOT_READ_HERE = 'not read here'
export const NOT_READ_HERE_WHY = 'this platform keeps no PROD records of it; open the address on ops.bifrost.lan'

/** A duration as a person reads it: 45s, 12m 5s, 1h 30m, 2d 3h. The two biggest units only, so an oldest wait of five
 *  hours reads 5h, not 300m (ADDING-A-BLOCK: the pilot of sdk-widget-shell/I17 found 300m). */
export function secondsText(s: number): string {
  const v = Math.round(Math.abs(s))
  const two = (big: number, bu: string, small: number, su: string) => (small === 0 ? `${big}${bu}` : `${big}${bu} ${small}${su}`)
  if (v >= 86_400) return two(Math.floor(v / 86_400), 'd', Math.floor((v % 86_400) / 3600), 'h')
  if (v >= 3600) return two(Math.floor(v / 3600), 'h', Math.floor((v % 3600) / 60), 'm')
  if (v >= 60) return two(Math.floor(v / 60), 'm', v % 60, 's')
  return `${v}s`
}

export const pct = (r: number) => `${(Math.round(r * 1000) / 10).toFixed(1)}%`

/** The reading's own value as text; null value says why (not measured, too few). */
export function valueText(r: Reading | undefined): Cell {
  if (!r) return { text: NOT_MEASURED, tone: 'muted' }
  if (r.value == null) {
    if (r.status === 'too_few') return { text: `too few (${r.samples ?? 0})`, tone: 'muted', title: r.note }
    return { text: NOT_MEASURED, tone: 'muted', title: r.note }
  }
  if (r.unit === 'seconds') return { text: secondsText(r.value) }
  if (r.unit === 'ratio') return { text: pct(r.value) }
  return { text: String(Math.round(r.value)) }
}

/** The window before, as the readout set it beside the reading (compare=1). */
export function prevText(r: Reading | undefined): Cell {
  if (!r || r.prev_status === 'absent' || r.prev_status === undefined) return { text: '–', tone: 'muted', title: 'no row in the window before' }
  if (r.prev == null) return { text: r.prev_status === 'too_few' ? 'too few' : NOT_MEASURED, tone: 'muted' }
  return valueText({ ...r, value: r.prev, status: 'ok' })
}

/** The change from the window before; for times and failures up is worse, for success up is better. */
export function deltaText(r: Reading | undefined, worseWhenUp: boolean): Cell {
  if (!r || r.delta == null || r.value == null) return { text: '–', tone: 'muted' }
  const d = r.delta
  if (d === 0) return { text: 'same', tone: 'muted' }
  const sign = d > 0 ? '+' : '−'
  const text = r.unit === 'seconds' ? `${sign}${secondsText(d)}` : r.unit === 'ratio' ? `${sign}${(Math.round(Math.abs(d) * 1000) / 10).toFixed(1)}` : `${sign}${Math.abs(Math.round(d))}`
  return { text, tone: (d > 0) === worseWhenUp ? 'down' : 'up', ...(r.unit === 'ratio' ? { title: 'percentage points' } : {}) }
}

export const rowsOf = (ev: Evaluation, name: string) => (ev.readings ?? []).filter(r => r.name === name)

/** The sum of a reading's measured rows; null when none is measured. */
export const sumOf = (rows: Reading[]): number | null => {
  const measured = rows.filter(r => r.value != null)
  return measured.length === 0 ? null : measured.reduce((s, r) => s + (r.value ?? 0), 0)
}

export const muted = (text: string, title?: string): Cell => ({ text, tone: 'muted', ...(title ? { title } : {}) })
export const notMeasured = (why?: string): Cell => muted(NOT_MEASURED, why)

/*
 * Why a summary block's number is missing, in three words a reader can act on (UI chief of staff, letter of 12-07 on
 * map-conclusion): not signed in, read but not measured by the platform, or the read itself failed. None is 0. The
 * page and get_brief's text write the same words.
 */
export type ReadMiss = 'signed-out' | 'not-measured' | 'read-failed'
export const READ_MISS_TEXT: Record<ReadMiss, string> = { 'signed-out': 'signed out · sign in to read', 'not-measured': 'not measured', 'read-failed': 'read failed' }
/** A failed read's reason: signed out when the platform asked for a sign-in (the engine's "sign in to read (HTTP 401)",
 *  a direct read's "viewer token required"), else the read failed. */
export const failKind = (reason: string): ReadMiss => (/\b401\b|sign[ -]?in|token required|unauthori[sz]ed/i.test(reason) ? 'signed-out' : 'read-failed')
/** The Detail cell of a missing number: the kind as text, the reason in its title. */
export const missCell = (kind: ReadMiss, reason: string): Cell => muted(READ_MISS_TEXT[kind], reason)
export const notReadHere = (): Cell => muted(NOT_READ_HERE, NOT_READ_HERE_WHY)
