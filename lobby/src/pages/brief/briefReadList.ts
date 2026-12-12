import { type EngineRead, READ_HEADERS } from './engineReads'
import type { ReleaseWindowResponse } from '@/domains/delivery/api/deliveryTypes'
import { tasksOf } from './handedOut'
import { ledgerLinesOf } from './linesBlocks'
import { seatsOf } from './briefCells'
import { CARDS_LIMIT, PLAN_DAYS, ledgerOf } from './lineBlocks'
import { aliveMapOf } from './aliveBlocks'
import { DIVISION_DESK } from './mapDivision'
import { overlapOf } from './mapDivision'
import { CAP_PARTS_PARTS, CAP_REFS_PARTS, CAP_SHAPE_PARTS, capabilitiesOf, capPartsOf, capRefsOf, capShapeOf } from './capabilityBlocks'
import { LINEAGE_DAYS, lineageOf } from './liveActivity'
import { lineDebtOf } from './lineDebt'
import { guardHintsOf, STATION_SEAT, stationAsksOf } from './stationBlocks'
import { AUDIT_SEAT } from './auditBlocks'
import { issuesOf } from './lawBlocks'
import { ciLineageOf } from './ciRhythm'
import { allIdleOf } from './teamIdle'
import { pendingOf, questionsOf, requestsOf } from './ownerBlocks'
import { type Reach, readReach } from './reachBlock'
import { readScanPlaces, type ScanPlaces as ScanPlacesRead, scanPlacesRead } from './scanPlaces'
import { ALIGNMENT_READING } from './alignmentBlocks'
import { scanPlacesOneOf } from './scanPlaces'
import { OWED_SCANS } from './owedBlocks'

export type { EngineRead } from './engineReads'
/** A run's getter: an engine read, or a platform path for what no engine read serves. */
export type RunGet = (read: EngineRead | string) => Promise<unknown>
import { isCiPage } from './ciPage'
import { CI_LINE, ciTargetsOf } from './ciGlance'
import type { BriefSources, Evaluation, Read, ServicesManifest, SessionManifest } from './briefModel'
import { computeReadingsOf } from './computeBlocks'
import { approvalReadingsOf } from './approvalsBlocks'
import { OBSERVE_HOURS, busObserveOf, mailboxesOf } from './mailBlocks'
import { MAP_REPO, mapIndexOf, mapPoolOf, mapStatusOf, MAP_STATUS_PARTS } from './mapBlocks'
import { foundationAcceptanceOf, foundationStatusOf, FOUNDATION_STATUS_PARTS } from './foundationBlocks'
import type { BriefSpec } from './briefSpec'
import type { BlockModule } from './blockModule'
import { MODULES } from './blockModules'
import { sourceKey } from './blockSource'
import type { BriefPlan } from './briefText'
import { isObj } from './briefKit'

/*
 * The brief's reads, each defined once (widget contract point 3): which BriefSources field it fills, when the recipe
 * reads it (briefPlan), the engine read both faces ask (the page through useBriefSources, the text face through readBriefSources,
 * get_brief), and the check both apply to the answer. Kept free of React and of the
 * Console's fetch helpers, like briefText, so the MCP server's get_brief loads it.
 *
 * Reads not in the list: the line's task letters, its team and its unanswered asks (asked only once the roster names
 * the line's session), the notes (an artifact list, then each body), and /health (the Console's shared identity read).
 */

/** How the page holds a read in TanStack Query; keys and staleness as the page has always used them. */
export type PageQuery = {
  key: readonly unknown[]
  staleTime: number
  /** Left out: the client's default. */
  retry?: number | false
  /** Ask again every LIVE_REFRESH_MS while the page is in front. */
  poll?: boolean
  /** The page asks even when the plan does not mark it (the CI page's reach, the seats that sign notes). */
  on?: boolean
  /** Whether the page waits for it before drawing; default: whenever it asks. */
  holds?: boolean
  /** What the page says while it is still being read instead of waiting (e.g. "the commits"). */
  meanwhile?: string
}

/** The parts of a read the two faces share, whatever field it fills. C is what the read caches; D what the source holds. */
export type ReadDef<C = unknown, D = C> = {
  /** The text face's reason prefix ("<label>: <why>"). */
  label: string
  /** What both faces ask. Its platform address is written in the engine alone (engineReads.ts). */
  engine?: EngineRead
  /** A platform path, where the engine has no such read yet: both faces ask the platform for it. */
  path?: string
  /** The check on the answer: throws on one the blocks cannot use, so a failed read is a reason, never a 0. */
  parse: (body: unknown) => C
  /** From what is cached to what the source holds, when the cache is shared with another read (the CI line's ledger). */
  derive?: (cached: C) => D
  /** A read made of several requests: run with a getter that each face answers its own way. */
  run?: (get: RunGet) => Promise<unknown>
  /** Why the read cannot be made at all; it then fails with this as its reason. */
  unavailable?: string
}

type ReadKey = Exclude<{ [K in keyof BriefSources]-?: NonNullable<BriefSources[K]> extends Read<unknown> ? K : never }[keyof BriefSources], undefined>
type DataOf<K extends ReadKey> = NonNullable<BriefSources[K]> extends Read<infer T> ? T : never

export type BriefRead<K extends ReadKey = ReadKey, C = DataOf<K>> = ReadDef<C, DataOf<K>> & {
  /** The BriefSources field it fills. */
  key: K
  /** The plan's mark: both faces read it, and the field is in the sources, a reason when the read failed. */
  on: boolean
  /** The source when the plan does not read it (an evaluation that names no reading is empty, not unread). */
  off?: Read<DataOf<K>>
  page: PageQuery
}

/** Any entry of the list, whatever its field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyBriefRead = BriefRead<ReadKey, any>

const entry = <K extends ReadKey, C = DataOf<K>>(r: BriefRead<K, C>): AnyBriefRead => r as unknown as AnyBriefRead

const fail = (what: string): never => {
  throw new Error(`${what}: unexpected answer`)
}
/** The hooks and skills each host's sessions have. */
export const HOOKS_READ = {
  key: 'hooks' as const, label: 'host hooks', engine: { group: 'agents', name: 'agent-hooks', params: {} } as const,
  parse: (b: unknown) => (isObj(b) && Array.isArray(b.hosts) ? (b as DataOf<'hooks'>) : fail('host hooks')),
  page: { key: ['brief', 'hooks'], staleTime: 60_000 },
}
const evaluationOf = (what: string) => (body: unknown): Evaluation => (isObj(body) && Array.isArray(body.readings) ? (body as Evaluation) : fail(what))

/** The evaluation readout over `days` for `names`; compare adds the window before (the blocks' deltas). */
/** The most names one evaluation read carries: the engine's bus read takes 16 (ui-engine busReads NAMES); the
 *  Console's engine client leaves out a value the engine's pattern refuses, and with no name the engine reads the
 *  whole readout (12-08: the SDK page's 17 names ran it past its 35 s). A longer list is read in parts of 16. */
export const EVAL_NAMES_PER_READ = 16

/** A readout read by name: one request, or parts of 16 joined in the order asked. The parts must read the same window
 *  (one may cross a Chicago midnight the other did not); if they do not, the read fails and says so, never a page
 *  whose numbers come from two windows. */
function readingsByName(label: string, names: readonly string[], paramsOf: (ns: readonly string[]) => Record<string, string>): ReadDef<Evaluation> {
  const params = paramsOf(names)
  const parse = evaluationOf(label)
  const def: ReadDef<Evaluation> = { label, engine: { group: 'bus', name: 'evaluation', params }, parse }
  if (names.length <= EVAL_NAMES_PER_READ) return def
  const parts = Array.from({ length: Math.ceil(names.length / EVAL_NAMES_PER_READ) }, (_, i) => names.slice(i * EVAL_NAMES_PER_READ, (i + 1) * EVAL_NAMES_PER_READ))
  return { ...def, run: async get => {
    const read = (await Promise.all(parts.map(ns => { const p = paramsOf(ns); return get({ group: 'bus', name: 'evaluation', params: p }) }))).map(parse)
    const windows = new Set(read.map(r => JSON.stringify([(r as { window?: unknown }).window ?? null, (r as { previous_window?: unknown }).previous_window ?? null])))
    if (windows.size > 1) throw new Error(`${label}: the ${parts.length} parts of the read answered different windows; read again`)
    return { ...read[0], readings: read.flatMap(r => r.readings) }
  } }
}

export function evaluationRead(days: number, names: readonly string[], compare: boolean): ReadDef<Evaluation> {
  return readingsByName('evaluation readings', names, ns => ({ days: String(days), name: ns.join(','), ...(compare ? { compare: '1' } : {}) }))
}

/** One reading per day (series=day) for the trend view and the CI page's By day. */
export function seriesRead(days: number, names: readonly string[]): ReadDef<Evaluation> {
  return readingsByName('per-day readings', names, ns => ({ series: 'day', days: String(days), name: ns.join(',') }))
}

/** What the engine's ledger reads are asked with, fullest first: with the days of moves, then only what an older
 *  engine takes. The whole line, never one goal (?parent=): the page cuts to a goal itself, so its goal switch always
 *  offers every goal. An engine answers 400 "takes no parameter" to one it does not take
 *  (事故 2026-12-04 PROD: both plan blocks read nothing); the next ask is made then, and the block says what it lacks. */
export const LEDGER_LINE_ENGINE_ASKS = (line: string): Record<string, string>[] => [
  { line, days: String(PLAN_DAYS), done: 'all' },
  { line },
]
export const LEDGER_LINES_ENGINE_ASKS: Record<string, string>[] = [{ days: String(PLAN_DAYS) }, {}]

const ledgerEngine = (line: string): EngineRead => {
  const [params, ...older] = LEDGER_LINE_ENGINE_ASKS(line)
  return { group: 'agents', name: 'ledger-line', params: params!, older }
}

/** The map's workforce; also the map the page's task letters read their sub-lines from (one cached read). */
export const WORKFORCE_READ: ReadDef<DataOf<'workforce'>> = { label: 'workforce', engine: { group: 'catalog', name: 'workforce', params: {} }, parse: aliveMapOf }

/** The tasks to one roster seat, every state (the station's and the audit's desks). */
const deskRead = (seat: string, missing?: string): ReadDef<DataOf<'stationTasks'>> => ({
  label: 'tasks',
  engine: { group: 'agents', name: 'tasks', params: { for: `roster:${seat}`, state: 'all' } },
  parse: tasksOf,
  ...(!seat && missing ? { unavailable: missing } : {}),
})

/**
 * Every read a recipe may make, in a fixed order (the page asks them as one useQueries list), each with whether this
 * recipe reads it. readBriefSources asks the platform for those `on`; the page asks the engine for those `on` or
 * `page.on`.
 */
export function briefReadList(spec: BriefSpec, plan: BriefPlan): AnyBriefRead[] {
  const live = plan.tasks
  const lineNoteFor = spec.blocks.includes('line-plan') ? spec.line : null
  // Only the services-reach block is that answer and waits for it; line-plan places its open work with it and says
  // "still reading" in that column until it comes (GET /api/v1/delivery/unreleased, 11 to 20 s each on a cold platform, 12-05).
  const reachHolds = spec.blocks.includes('services-reach')
  const ci = isCiPage(spec)
  return [
    entry({
      key: 'evaluation', on: plan.names.length > 0, off: { ok: true, data: { readings: [] } },
      ...evaluationRead(spec.days, plan.names, true),
      page: { key: ['brief', 'evaluation', spec.days, plan.names.join(',')], staleTime: 60_000 },
    }),
    entry({
      key: 'series', on: plan.series.length > 0,
      ...seriesRead(spec.days, plan.series),
      page: { key: ['brief', 'series', spec.days, plan.series.join(',')], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'mcpTools', on: plan.tools, label: 'MCP tools', engine: { group: 'infra', name: 'mcp.tools', params: {} },
      parse: b => {
        if (!isObj(b) || !Array.isArray(b.tools)) fail('MCP tools')
        const o = b as { tools: { name: string; description: string; implemented?: boolean }[]; implemented_count?: number }
        return { tools: o.tools.filter(t => typeof t?.name === 'string'), implemented_count: Number(o.implemented_count ?? 0) }
      },
      page: { key: ['brief', 'mcp-tools'], staleTime: 300_000 },
    }),
    entry({
      key: 'actions', on: plan.actions, label: 'actions', engine: { group: 'agents', name: 'actions', params: {} },
      parse: b => (Array.isArray(b) ? b.filter((a): a is { id: string; tier: string; domain?: string; description: string } => isObj(a) && typeof a.id === 'string' && typeof a.tier === 'string') : fail('actions')),
      // The catalogue's key every page shares (the request button's).
      page: { key: ['actions', 'catalog'], staleTime: 60_000 },
    }),
    entry({ ...HOOKS_READ, on: plan.hooks }),
    entry({
      key: 'instruments', on: plan.instruments, label: 'instruments at main', engine: { group: 'catalog', name: 'instruments', params: {} },
      parse: b => {
        if (!isObj(b) || !Array.isArray(b.skills) || !isObj(b.mcp) || !Array.isArray((b.mcp as { servers?: unknown }).servers)) fail('instruments')
        const o = b as { skills: unknown[]; mcp: { servers: unknown[] } }
        const text = (v: unknown) => (typeof v === 'string' ? v : '')
        return {
          skills: o.skills.filter(isObj).map(x => ({ name: text(x.name), description: text(x.description), path: text(x.path), laws: Array.isArray(x.laws) ? x.laws.filter((l): l is string => typeof l === 'string') : [] })).filter(x => x.name),
          mcp: { servers: o.mcp.servers.filter(isObj).map(x => ({ name: text(x.name), transport: text(x.transport) })).filter(x => x.name) },
        }
      },
      page: { key: ['brief', 'instruments'], staleTime: 300_000 },
    }),
    entry({
      key: 'mcpOverview', on: plan.overview, label: 'MCP overview', engine: { group: 'infra', name: 'mcp.overview', params: {} },
      parse: b => (isObj(b) ? (b as DataOf<'mcpOverview'>) : fail('MCP overview')),
      page: { key: ['brief', 'mcp-overview'], staleTime: 60_000 },
    }),
    entry({
      key: 'servicesManifest', on: plan.overview, label: 'services manifest', engine: { group: 'catalog', name: 'services-manifest', params: {} },
      parse: b => (isObj(b) ? (b as ServicesManifest) : fail('services manifest')),
      page: { key: ['brief', 'services-manifest'], staleTime: 60_000, retry: 1 },
    }),
    entry({
      key: 'sessionManifests', on: plan.sessions, label: 'session manifests', engine: { group: 'agents', name: 'session-manifests', params: {} },
      parse: b => (isObj(b) && Array.isArray(b.sessions) ? (b.sessions as SessionManifest[]) : fail('session manifests')),
      page: { key: ['brief', 'session-manifests'], staleTime: 60_000 },
    }),
    entry({
      // What each environment runs, then per repository the commits main has that PROD lacks (delivery released, unreleased).
      key: 'reach', on: plan.reach, label: 'delivery', engine: { group: 'delivery', name: 'released', params: {} },
      run: readReach,
      parse: b => b as Reach,
      page: { key: ['brief', 'reach'], staleTime: 60_000, retry: false, on: plan.reach || ci, holds: plan.reach && reachHolds, ...(reachHolds ? {} : { meanwhile: 'which environment runs each commit' }) },
    }),
    entry({
      // The roster also signs the notes by seat: the page reads it whenever a note is shown (a note page, a plan's line note).
      key: 'seats', on: plan.seats, label: 'seats', engine: { group: 'catalog', name: 'seats', params: {} }, parse: seatsOf,
      page: { key: ['brief', 'seats'], staleTime: 300_000, retry: false, on: plan.seats || spec.notes.length > 0 || lineNoteFor != null },
    }),
    entry({
      key: 'ledger', on: plan.ledger != null, label: 'ledger', engine: ledgerEngine(plan.ledger ?? ''), parse: ledgerOf,
      page: { key: ['brief', 'ledger', plan.ledger], staleTime: 60_000, retry: false, poll: live },
    }),
    entry({
      // The platform's newest 500 cards in summary (line-plan: the state of a card an item waits on).
      key: 'cards', on: plan.ledger != null, label: 'cards', engine: { group: 'agents', name: 'approvals', params: { status: 'all', view: 'summary', limit: String(CARDS_LIMIT) } }, parse: requestsOf,
      page: { key: ['brief', 'cards'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'ownerRequests', on: plan.owner, label: 'requests', engine: { group: 'agents', name: 'approvals', params: { status: 'pending' } }, parse: pendingOf,
      page: { key: ['brief', 'owner-requests'], staleTime: 30_000, retry: false },
    }),
    entry({
      // Every question route requires X-Bifrost-Session; the Console sends the fixed label the Questions page sends.
      key: 'ownerQuestions', on: plan.owner, label: 'questions', engine: { group: 'agents', name: 'questions', params: { status: 'open' }, headers: READ_HEADERS['agents:questions'] }, parse: questionsOf,
      page: { key: ['brief', 'owner-questions'], staleTime: 30_000, retry: false },
    }),
    entry({
      // The map feeds the activity under the plan's items and Handed out's peers: the plan is drawn without waiting for it.
      key: 'workforce', on: plan.workforce, ...WORKFORCE_READ,
      page: { key: ['brief', 'workforce'], staleTime: 30_000, retry: false, poll: live, holds: plan.workforce && !plan.tasks, ...(plan.tasks ? { meanwhile: 'the map' } : {}) },
    }),
    entry({
      key: 'capabilities', on: plan.capabilities, label: 'capabilities', engine: { group: 'catalog', name: 'capabilities', params: {} }, parse: capabilitiesOf,
      page: { key: ['brief', 'capabilities'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'capRefs', on: plan.capRefs, label: 'domain references', engine: { group: 'catalog', name: 'status', params: { parts: CAP_REFS_PARTS } }, parse: capRefsOf,
      page: { key: ['brief', 'cap-refs'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'capShape', on: plan.capShape, label: 'domain shape', engine: { group: 'catalog', name: 'status', params: { parts: CAP_SHAPE_PARTS } }, parse: capShapeOf,
      page: { key: ['brief', 'cap-shape'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'capParts', on: plan.capParts, label: 'domain parts', engine: { group: 'catalog', name: 'status', params: { parts: CAP_PARTS_PARTS } }, parse: capPartsOf,
      page: { key: ['brief', 'cap-parts'], staleTime: 60_000, retry: false, holds: false, meanwhile: 'the applications inside a domain' },
    }),
    entry({
      key: 'overlap', on: plan.overlap, label: 'session overlap', engine: { group: 'catalog', name: 'overlap', params: {} }, parse: overlapOf,
      page: { key: ['brief', 'overlap'], staleTime: 300_000, retry: false, holds: false, meanwhile: 'who crossed a border' },
    }),
    entry({
      key: 'ledgerLines', on: plan.lines, label: 'ledger', engine: { group: 'agents', name: 'ledger-lines', params: LEDGER_LINES_ENGINE_ASKS[0]!, older: LEDGER_LINES_ENGINE_ASKS.slice(1) }, parse: ledgerLinesOf,
      page: { key: ['brief', 'ledger-lines'], staleTime: 60_000, retry: false },
    }),
    entry({
      // The commits (16 s on a cold platform, 12-05) feed only the activity under the plan's items and Recent: the plan
      // is drawn without waiting for them.
      key: 'lineage', on: plan.lineage, label: 'lineage', engine: { group: 'agents', name: 'lineage', params: { days: String(LINEAGE_DAYS) } }, parse: lineageOf,
      page: { key: ['brief', 'lineage'], staleTime: 30_000, retry: false, poll: live, holds: false, meanwhile: 'the commits' },
    }),
    entry({
      key: 'debt', on: plan.debt, label: 'debt', engine: { group: 'agents', name: 'ledger-debt', params: { line: spec.line ?? '' } }, parse: lineDebtOf,
      page: { key: ['brief', 'debt', spec.line], staleTime: 300_000, retry: false },
    }),
    entry({
      key: 'debtAll', on: plan.debtAll, label: 'debt', engine: { group: 'agents', name: 'ledger-debt', params: {} }, parse: lineDebtOf,
      page: { key: ['brief', 'debt-all'], staleTime: 300_000, retry: false },
    }),
    entry({
      // One request per scan (the route takes one).
      key: 'scanPlaces', on: plan.scanPlaces.length > 0, label: 'law-scan places', engine: scanPlacesRead(plan.scanPlaces[0] ?? OWED_SCANS[0]!, spec.days),
      run: get => readScanPlaces(plan.scanPlaces, spec.days, get), parse: b => b as ScanPlacesRead,
      page: { key: ['brief', 'scan-places', spec.days, plan.scanPlaces.join(',')], staleTime: 300_000, retry: false, holds: false, meanwhile: 'the scans\' places' },
    }),
    entry({
      key: 'releaseWindow', on: plan.releaseWindow, label: 'release window', engine: { group: 'delivery', name: 'release-window', params: {} },
      parse: b => (isObj(b) && typeof b.open === 'boolean' ? (b as unknown as ReleaseWindowResponse) : fail('release window')),
      page: { key: ['brief', 'release-window'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'stationTasks', on: plan.stationTasks, ...deskRead(STATION_SEAT),
      page: { key: ['brief', 'station-tasks'], staleTime: 30_000, retry: false, poll: true },
    }),
    entry({
      key: 'divisionTasks', on: plan.divisionTasks, ...deskRead(DIVISION_DESK, 'the division block names no desk'),
      page: { key: ['brief', 'division-tasks'], staleTime: 30_000, retry: false, poll: true, holds: false, meanwhile: 'the letters handed out' },
    }),
    entry({
      key: 'auditTasks', on: plan.auditTasks, ...deskRead(AUDIT_SEAT, 'the verify preset names no audit seat'),
      page: { key: ['brief', 'audit-tasks'], staleTime: 30_000, retry: false, poll: true },
    }),
    entry({
      key: 'ownerIssues', on: plan.issues, label: 'owner issues', engine: { group: 'agents', name: 'owner-issues', params: { brief: '1' } }, parse: issuesOf,
      page: { key: ['brief', 'owner-issues'], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'stationAsks', on: plan.stationAsks, label: 'asks', engine: { group: 'agents', name: 'letters-asks', params: { to: `roster:${STATION_SEAT}` } }, parse: stationAsksOf,
      page: { key: ['brief', 'station-asks'], staleTime: 30_000, retry: false, poll: true },
    }),
    entry({
      key: 'allIdle', on: plan.allIdle, label: 'team idle', engine: { group: 'agents', name: 'team-idle', params: { all: '1' } }, parse: allIdleOf,
      page: { key: ['brief', 'all-idle'], staleTime: 30_000, retry: false, poll: true },
    }),
    entry({
      key: 'guardHints', on: plan.hints, label: 'guard hints', engine: { group: 'bus', name: 'guard-hints', params: { days: String(spec.days) } }, parse: guardHintsOf,
      page: { key: ['brief', 'guard-hints', spec.days], staleTime: 60_000, retry: false },
    }),
    entry({
      key: 'ciLineage', on: plan.ciLineage != null, label: 'lineage', engine: { group: 'agents', name: 'lineage', params: { days: String(plan.ciLineage ?? 0), graph: 'true' } }, parse: ciLineageOf,
      page: { key: ['brief', 'ci-lineage', plan.ciLineage], staleTime: 60_000, retry: false },
    }),
    entry<'ciTargets', DataOf<'ledger'>>({
      // The CI line's ledger, cached under the same key as its plan page's ledger, so the cache holds the ledger.
      key: 'ciTargets', on: plan.ciTargets, label: 'CI targets', engine: ledgerEngine(CI_LINE),
      parse: ledgerOf, derive: ciTargetsOf,
      page: { key: ['brief', 'ledger', CI_LINE], staleTime: 60_000, retry: false },
    }),
    // The mailbox and bus blocks: letters of the last week, events of the last hour and day.
    entry<'busObserve'>({
      key: 'busObserve', on: plan.busObserve, label: 'bus observe', engine: { group: 'bus', name: 'observe', params: { hours: String(OBSERVE_HOURS) } },
      parse: busObserveOf, page: { key: ['brief', 'bus-observe'], staleTime: 60_000, retry: false },
    }),
    // Every mailbox's backlog.
    entry<'mailboxes'>({
      key: 'mailboxes', on: plan.mailboxes, label: 'mailboxes', engine: { group: 'agents', name: 'mailboxes', params: {} },
      parse: mailboxesOf, page: { key: ['brief', 'mailboxes'], staleTime: 60_000, retry: false },
    }),
    // The compute line's conclusion: the same read and cache as the Infrastructure page's Compute readings.
    entry<'computeReadings'>({
      key: 'computeReadings', on: plan.compute, label: 'compute readings', engine: { group: 'infra', name: 'telemetry.overview', params: { group: 'compute' } },
      parse: computeReadingsOf, page: { key: ['telemetry', 'compute'], staleTime: 60_000, retry: false },
    }),
    // The map's blocks: the same reads as the foundation pages. The status is the lights, the classes' checks, agent
    // services and inventory.
    entry<'mapStatus'>({
      key: 'mapStatus', on: plan.mapStatus, label: 'domain status', engine: { group: 'catalog', name: 'status', params: { parts: MAP_STATUS_PARTS } },
      parse: mapStatusOf, page: { key: ['brief', 'map-status'], staleTime: 60_000, retry: false },
    }),
    entry<'foundationStatus'>({
      key: 'foundationStatus', on: plan.foundationStatus, label: 'domain status', engine: { group: 'catalog', name: 'status', params: { parts: FOUNDATION_STATUS_PARTS } },
      parse: foundationStatusOf, page: { key: ['brief', 'foundation-status'], staleTime: 60_000, retry: false },
    }),
    entry<'foundationAcceptance'>({
      key: 'foundationAcceptance', on: plan.foundationAcceptance, label: 'decoupling acceptance', engine: { group: 'bus', name: 'acceptance', params: {} },
      parse: foundationAcceptanceOf, page: { key: ['brief', 'foundation-acceptance'], staleTime: 60_000, retry: false },
    }),
    entry<'mapPool'>({
      key: 'mapPool', on: plan.map, label: 'off-map entries', engine: { group: 'catalog', name: 'unperceived', params: { repo: MAP_REPO } },
      parse: mapPoolOf, page: { key: ['brief', 'map-pool', MAP_REPO], staleTime: 60_000, retry: false },
    }),
    entry<'mapIndex'>({
      key: 'mapIndex', on: plan.map, label: 'catalog index', engine: { group: 'catalog', name: 'index', params: {} },
      parse: mapIndexOf, page: { key: ['brief', 'map-index'], staleTime: 60_000, retry: false },
    }),
    entry<'mapOffPool'>({
      key: 'mapOffPool', on: plan.mapOff != null, label: 'off-map entries', engine: { group: 'catalog', name: 'unperceived', params: { repo: plan.mapOff ?? MAP_REPO } },
      parse: mapPoolOf, page: { key: ['brief', 'map-pool', plan.mapOff], staleTime: 60_000, retry: false },
    }),
    // The approvals line's readings: the same engine read and cache as Work > CI > Approval history.
    entry<'approvalReadings'>({
      key: 'approvalReadings', on: plan.approvals, label: 'approval readings', engine: { group: 'agents', name: 'approval-readings', params: {} },
      parse: approvalReadingsOf, page: { key: ['readings', 'approvals'], staleTime: 60_000, retry: false },
    }),
    // The places behind the standard's alignment (plugin-alignment): one scan's, over the last day (a stock: its newest
    // record).
    entry<'alignmentPlaces'>({
      key: 'alignmentPlaces', on: plan.alignment, label: 'alignment places', engine: scanPlacesRead(ALIGNMENT_READING, 1),
      parse: scanPlacesOneOf, page: { key: ['brief', 'alignment-places'], staleTime: 300_000, retry: false },
    }),
    ...moduleSourceReads(spec),
  ]
}

/** The sources block files declare (blockSource.ts), after the reads above: each read when the page asks a block in its
 *  `for` (as a block, a card or a full form), under src:<name>. */
export function moduleSourceReads(spec: Pick<BriefSpec, 'blocks' | 'cards' | 'full'>, modules: readonly Pick<BlockModule, 'ids' | 'sources'>[] = MODULES as unknown as BlockModule[]): AnyBriefRead[] {
  const asked = new Set<string>([...spec.blocks, ...(spec.cards ?? []), ...(spec.full ?? [])])
  return modules.flatMap(m => (m.sources ?? []).map(s => {
    const { of: _of, for: users, name, page, ...read } = s
    return { ...read, key: sourceKey(name), on: (users ?? m.ids).some(id => asked.has(id)), page: { ...page, key: ['brief', 'src', name] } } as unknown as AnyBriefRead
  }))
}
