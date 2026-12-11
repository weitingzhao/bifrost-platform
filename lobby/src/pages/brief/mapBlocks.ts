/*
 * The map's conclusion (#brief?b=map-conclusion&line=0-2-catalog; asked by the foundation map line, 12-07): is
 * everything on the map, and how does the domain the map sits in (foundation) stand. One hero card and its table from
 * three reads the platform already serves, nothing counted here: the domain lights (GET /api/v1/catalog/status,
 * parts=domains), what the map cannot perceive in bifrost-platform (GET /api/v1/catalog/unperceived) and the classes
 * of things (GET /api/v1/catalog/index). A read that failed or says it did not measure is unknown, never 0 (LAW-8).
 */

import type { CatalogIndexResponse, ClassCheck, DomainStatusResponse, DomainStatusRow, PoolResponse } from '@/domains/foundation/catalog/api/domainStatus'
import { defineBlocks, UI_BLOCKS, UI_PRESETS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, READ_MISS_TEXT, failKind, missCell, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { type CardGauge, type CardSide, type CardSummary, type ChartPart, gaugeMain, type Mark } from './cards/cardTypes'
import { type WholeCounts, WHOLE_COLS, WHOLE_COLUMNS, interfaceLine, wholeCounts, wholeTable } from './capabilityBlocks'
import { blockModule } from './blockModule'
import { divisionBlock } from './mapDivision'
import type { MapCard, RepoFace, ReposFace } from './mapFace'
import { REPOSITORIES, type RepoRow, groupsOf, keeper, lastChange, usersOf } from './repositories'
import { fixesBlock, keptUpBlock, scanBlock, unclaimedBlock } from './mapMore'
import { type ProgressDay, type ProgressKey, wasOf } from './mapProgress'
import { type SummaryGoal, summaryGoal } from './summaryGoal'
import { addressOf } from './engineReads'

/** The map's page (preset=map, the map line for the Owner, 12-07): its conclusion and five detail blocks. */
export const MAP_BLOCKS = defineBlocks('map-conclusion', 'map-whole', 'map-division', 'map-off-map', 'map-domains', 'map-agent-services', 'map-checks', 'map-inventory', 'map-scan', 'map-kept-up', 'map-unclaimed', 'map-fixes')
export type MapBlockId = (typeof MAP_BLOCKS)[number]
/** The widgets on the map's page: its preset's, without its conclusion. */
const ON_PAGE = MAP_BLOCKS.filter(b => b !== 'map-conclusion' && UI_PRESETS.find(p => p.id === 'map')?.blocks?.includes(b))
/** Not evaluation readings: every map block reads the catalog's own routes. */
export const MAP_READINGS: Record<MapBlockId, string[]> = Object.fromEntries(MAP_BLOCKS.map(b => [b, []])) as unknown as Record<MapBlockId, string[]>

/** The line, the domain whose lights it shows and the repository whose off-map things it counts: the registry's. */
const ENTRY = UI_BLOCKS.find(b => b.id === 'map-conclusion')
export const MAP_LINE = ENTRY?.line ?? ''
export const MAP_DOMAIN = ENTRY?.owner ?? ''
export const MAP_REPO = String(ENTRY?.params?.repo ?? '')

/** The places the off-map block switches between (its registry params.repos); the first is the default. */
export const OFF_MAP_REPOS = String(UI_BLOCKS.find(b => b.id === 'map-off-map')?.params?.repos ?? MAP_REPO).split(',').filter(x => x)
/** The place the off-map block shows: the address's repo= when it is one of its places, else the first. */
export const offMapRepo = (spec: Pick<BriefSpec, 'repo'>) => (spec.repo && OFF_MAP_REPOS.includes(spec.repo) ? spec.repo : OFF_MAP_REPOS[0] ?? MAP_REPO)

/** The status parts the map's blocks read, in one read: the lights, the classes compared with the running system, the
 *  MCP tools and skills by domain, and each place's coverage. */
export const MAP_STATUS_PARTS = 'domains,checks,agent_services,inventory,progress,round'
export const mapStatusPath = () => addressOf({ group: 'catalog', name: 'status', params: { parts: MAP_STATUS_PARTS } })
export const mapPoolPath = (repo = MAP_REPO) => addressOf({ group: 'catalog', name: 'unperceived', params: { repo } })
export const mapIndexPath = () => addressOf({ group: 'catalog', name: 'index', params: {} })

export function mapStatusOf(body: unknown): DomainStatusResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as DomainStatusResponse).domains)) throw new Error('domain status: incomplete answer')
  return body as DomainStatusResponse
}
export function mapPoolOf(body: unknown): PoolResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as PoolResponse).entries)) throw new Error('off-map entries: incomplete answer')
  return body as PoolResponse
}
export function mapIndexOf(body: unknown): CatalogIndexResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as CatalogIndexResponse).classes)) throw new Error('catalog index: incomplete answer')
  return body as CatalogIndexResponse
}

const LIGHTS = [['alive', 'alive'], ['interfaces', 'interfaces'], ['boundary', 'boundary'], ['fresh', 'fresh']] as const
/** A light that says something is wrong or was not read. `nothing`: the domain has nothing for that light to look at (no route, no workload), and it does not weigh. */
const amiss = (l: { value: string }) => l.value !== 'good' && l.value !== 'nothing'
const why = (r: Read<unknown> | undefined, what: string) => (!r ? `${what} not read` : r.ok ? '' : `${what}: ${r.reason}`)
/** Why a read gave nothing: failed (signed out or not), or answered and did not measure. */
const kindOf = (r: Read<unknown> | undefined, reason: string): ReadMiss => (!r ? 'read-failed' : r.ok ? 'not-measured' : failKind(reason))

type MapView = {
  row: DomainStatusRow | null; statusWhy: string; statusKind: ReadMiss; stale: boolean
  pool: PoolResponse | null; poolWhy: string; poolKind: ReadMiss
  index: CatalogIndexResponse | null; indexWhy: string; indexKind: ReadMiss
}

function viewOf(src: BriefSources): MapView {
  const s = src.mapStatus, p = src.mapPool, i = src.mapIndex
  const row = s?.ok ? s.data.domains.find(d => d.id === MAP_DOMAIN) ?? null : null
  const pool = p?.ok && p.data.measured ? p.data : null
  const statusWhy = s?.ok ? (row ? '' : `domain status names no domain ${MAP_DOMAIN}`) : why(s, 'domain status')
  const poolWhy = p?.ok ? (pool ? '' : `off-map entries not measured${p.data.note ? `: ${p.data.note}` : ''}`) : why(p, 'off-map entries')
  const indexWhy = why(i, 'catalog index')
  return {
    statusKind: kindOf(s, statusWhy), poolKind: kindOf(p, poolWhy), indexKind: kindOf(i, indexWhy),
    row, stale: Boolean(s?.ok && (s.data.stale || row?.stale)),
    statusWhy,
    pool, poolWhy,
    index: i?.ok ? i.data : null, indexWhy,
  }
}

const unknown = (reason: string): Cell => ({ ...notMeasured(reason), text: 'unknown' })
const count = (index: CatalogIndexResponse, check: string) => index.classes.filter(c => c.check === check).length
/** The pool's equation, in files (GET /catalog/unperceived: total = on_map + off_map + gap); absent from an older platform. */
type Equation = { total?: number; on_map?: number; off_map?: number; gap?: number }
const eqOf = (pool: PoolResponse): Required<Equation> | null => {
  const e = pool as PoolResponse & Equation
  return typeof e.total === 'number' && typeof e.on_map === 'number' && typeof e.gap === 'number' ? { total: e.total, on_map: e.on_map, off_map: e.off_map ?? 0, gap: e.gap } : null
}
/** The oldest off-map entry's age as the pool serves it; an older platform serves none. */
const oldestText = (pool: PoolResponse) => {
  const d = (pool as PoolResponse & { oldest_days?: number }).oldest_days
  return typeof d === 'number' ? `oldest ${d} d` : `oldest ${READ_MISS_TEXT['not-measured']}`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** The domain the map sits in, named as such so its lights are not read as the map's own (map line, 12-07). */
const DOMAIN_LABEL = `${MAP_DOMAIN} (map's domain)`

/*
 * How many domains, MCP tools and skills there are, and whose (the map line for the Owner, 12-07). Domains from the
 * status's class checks (registered against the seats that sit them); MCP tools and skills from its agent_services
 * part (0-2-catalog, platform e95d188cf): totals, each domain's count and the ones no domain owns (unassigned). The
 * skills reported by the hosts stay the check's live. A part the platform did not measure says not measured.
 */
export type AgentServices = {
  domains: { domain: string; mcp_tools: number; mcp_tools_not_live: number; skills: number; skill_names: string[] }[]
  unassigned: { mcp_tools: number; skills: number; mcp_tool_names: string[]; skill_names: string[] }
  totals: { domains: number; mcp_tools_live: number; mcp_tools_registered: number; skills: number; mcp_measured: boolean; skills_measured: boolean }
  rule?: string
  notes?: string[]
}
type Count = { label: string; value: string; /** On the card, where a tile has a third of a line. */ short: string; detail: string; key: Mark }
type Counted = { label: string; got: Count | null; kind: ReadMiss; why: string }
const servicesOf = (src: BriefSources): AgentServices | null => {
  const s = src.mapStatus
  const a = s?.ok ? (s.data as DomainStatusResponse & { agent_services?: AgentServices }).agent_services : undefined
  return a && a.totals && Array.isArray(a.domains) ? a : null
}
/** Every MCP tool running anywhere, the class check's count (bifrost-research's too): the platform's own list alone
 *  counts itself and always reads 100% (the map line, m_01M9E820; 12-09). */
function mcpOf(checks: ClassCheck[] | undefined, a: AgentServices) {
  const all = checks?.find(x => x.class === 'mcp-tool' && x.measured)
  return { live: Math.max(all?.live ?? 0, a.totals.mcp_tools_live), none: Math.max(all?.not_registered.length ?? 0, a.unassigned.mcp_tools), loose: [...new Set([...(all?.not_registered ?? []), ...a.unassigned.mcp_tool_names])] }
}
function countsOf(v: MapView, src: BriefSources): Counted[] {
  const s = src.mapStatus
  const failed = (label: string): Counted => ({ label, got: null, kind: v.statusKind === 'not-measured' ? 'read-failed' : v.statusKind, why: v.statusWhy || 'domain status not read' })
  if (!s?.ok) return ['Domains', 'MCP tools', 'Skills'].map(failed)
  const check = (cls: string) => s.data.checks?.find(x => x.class === cls)
  const none = (label: string, why: string): Counted => ({ label, got: null, kind: 'not-measured', why })
  const d = check('domain'), a = servicesOf(src), sk = check('skill'), m = a && mcpOf(s.data.checks, a)
  return [
    d?.measured ? { label: 'Domains', got: { label: 'domains', value: `${d.registered} · ${d.live} live`, short: d.live === d.registered ? String(d.live) : `${d.registered} · ${d.live} live`, detail: d.not_live.length ? `not live: ${d.not_live.join(', ')}` : 'every domain sat by its owner seat', key: d.live === d.registered ? 'done' : 'waiting' }, kind: 'not-measured', why: '' } : none('Domains', 'the status compares no domains'),
    !a ? none('MCP tools', 'the status serves no agent_services') : !a.totals.mcp_measured ? none('MCP tools', 'agent_services: MCP tools not measured')
      : { label: 'MCP tools', got: { label: 'MCP tools', value: `${m!.live} live · ${a.totals.mcp_tools_registered} in a domain's contract · ${m!.none} in none`, short: `${m!.live}${m!.none ? ` · ${m!.none} in none` : ''}`, detail: `${m!.none} live tools no domain's contract names`, key: m!.none ? 'waiting' : 'done' }, kind: 'not-measured', why: '' },
    !a ? none('Skills', 'the status serves no agent_services') : !a.totals.skills_measured ? none('Skills', 'agent_services: skills not measured')
      : { label: 'Skills', got: { label: 'skills', value: `${a.totals.skills} on main${sk?.measured ? ` · ${sk.live} reported` : ''}`, short: String(a.totals.skills), detail: `${a.unassigned.skills} with no map row of their own (kept by the skills directory's row)${sk?.measured ? '; reported: the skills the hosts\' Claude heartbeats named in 30 days' : ''}`, key: 'done' }, kind: 'not-measured', why: '' },
  ]
}

/** The block's answer in one line, every number from the three reads: coverage, the pool, the domain's lights. */
function leadOf(v: MapView): string {
  const eq = v.pool ? eqOf(v.pool) : null
  const open = v.pool ? v.pool.entries.filter(e => !e.review).length : 0
  const cover = v.pool ? (eq ? `On the map ${eq.on_map}/${eq.total} · gap ${eq.gap}` : 'On the map: not measured (the pool serves no totals)') : `On the map: unknown (${READ_MISS_TEXT[v.poolKind]})`
  const pool = v.pool ? `${plural(v.pool.entries.length, 'off-map entry', 'off-map entries')}${open ? `, ${open} unreviewed` : ''}` : null
  const notGood = v.row ? LIGHTS.filter(([k]) => amiss(v.row![k])).map(([k, label]) => `${label} ${v.row![k].value}: ${v.row![k].why}`) : []
  const lights = v.row ? `${MAP_DOMAIN} ${v.row.overall}${notGood.length ? ` (${notGood.join('; ')}; the domain, not the map)` : ''}` : `${MAP_DOMAIN}: unknown (${READ_MISS_TEXT[v.statusKind]})`
  return [cover, pool, lights].filter((x): x is string => x != null).join(' · ')
}

export function mapBlock(id: MapBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  if (id === 'map-whole') return wholeBlock(src, now)
  if (id === 'map-division') return divisionBlock({ id, title: BLOCK_NAME.get(id) ?? id, href: `#brief?b=${id}&line=${MAP_LINE}`, scope: 'every domain' }, src, now, (b, reason) => unread(id, b, now, 'sound', kindOf(src.capabilities, reason), reason, `#brief?b=${id}&line=${MAP_LINE}`))
  if (id !== 'map-conclusion') return detailBlock(id, spec, src, now)
  const v = viewOf(src)
  const eq = v.pool ? eqOf(v.pool) : null
  const rows: Cell[][] = [
    [{ text: `On the map in ${MAP_REPO}` }, v.pool ? (eq ? { text: `${eq.on_map} / ${eq.total}`, title: 'files a map row covers / files in the tree' } : notMeasured('the pool serves no totals')) : unknown(v.poolWhy), v.pool ? (eq ? { text: `gap ${eq.gap}`, ...(eq.gap ? { tone: 'down' as const, title: 'not 0: the scan misses or double-counts something' } : {}) } : muted('–')) : missCell(v.poolKind, v.poolWhy)],
    [{ text: `Off the map in ${MAP_REPO}` }, v.pool ? { text: String(v.pool.entries.length) } : unknown(v.poolWhy), v.pool ? { text: `${v.pool.entries.filter(e => !e.review).length} unreviewed` } : missCell(v.poolKind, v.poolWhy)],
    ...LIGHTS.map(([k, label]): Cell[] => [{ text: `${DOMAIN_LABEL} ${label}` }, v.row ? { text: v.row[k].value, title: v.row[k].why } : unknown(v.statusWhy), v.row ? muted(v.row[k].why) : missCell(v.statusKind, v.statusWhy)]),
    [{ text: 'Classes of things' }, v.index ? { text: String(v.index.classes.length) } : unknown(v.indexWhy), v.index ? muted(`scanned ${v.index.scanned ?? count(v.index, 'scanned')} · registry ${v.index.registry_only ?? count(v.index, 'registry')} · unseen ${v.index.unseen ?? count(v.index, 'unseen')} · out of scope ${v.index.out_of_scope ?? count(v.index, 'out-of-scope')}`) : missCell(v.indexKind, v.indexWhy)],
    ...countsOf(v, src).map((c): Cell[] => [{ text: c.label }, c.got ? { text: c.got.value } : unknown(c.why), c.got ? muted(c.got.detail) : missCell(c.kind, c.why)]),
  ]
  // The whole third, after what is on and off the map (owner_said 2026-12-08: the summary's main part).
  rows.splice(2, 0, wholeRow(src))
  // First of all the page's own judgement, the one its opening draws (summaryGoal), so a page has one and never two.
  const cards = ON_PAGE.flatMap(b => { const c = mapBlock(b, spec, src, now).card; return c ? [c] : [] })
  const all = summaryGoal('map', cards)
  // Not one of them read: the page has no judgement yet, not 0%.
  const goal = all && (all.met.length || all.open.some(r => r.state === 'short')) ? all : null
  rows.unshift(!goal ? [{ text: 'Widgets at their goal' }, unknown('no widget read'), muted('no widget read')] : [{ text: 'Widgets at their goal' }, { text: `${goal.pct} · ${goal.frac}`, ...(goal.open.length ? { tone: 'down' as const } : {}) }, muted(goal.gapNote || 'every one')])
  const block: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['What', 'Value', 'Detail'], rows, lead: `${goal ? `${goal.pct}, ${goal.frac} widgets at their goal${goal.gapNote ? `, ${goal.gapNote}` : ''} · ` : ''}${leadOf(v)}`,
    source: `domain lights and class checks (GET ${mapStatusPath()}) · off-map entries (GET ${mapPoolPath()}) · classes (GET ${mapIndexPath()})`,
    notes: [
      ...(v.pool ? v.pool.entries.map(e => `Off the map: ${e.path} (${e.kind}, ${plural(e.files, 'file')}, first seen ${e.first_seen.slice(0, 10)}${e.review ? `, reviewed: ${e.review.verdict}` : ', unreviewed'}).`) : []),
      ...(v.stale ? ['The domain lights are older than three scan rounds.'] : []),
    ],
  }
  return { ...block, wholeInText: true, card: mapCard(id, v, now, goal, cards, interfaceLine(src.capabilities, MAP_LINE)) }
}

/** The conclusion's face: how many widgets are at their goal, the opening's number written as every card's (the share,
 *  then now over the goal); then what to mend first on each widget short of its goal, as that card says it. Under an
 *  opening the page leaves this card out. */
export function goalFace(goal: SummaryGoal | null, cards: CardSummary[]): Pick<CardSummary, 'main' | 'gauge' | 'say' | 'state' | 'exceptions'> {
  if (!goal) return { main: { value: 'unknown', unit: 'widgets at their goal' }, say: 'Not read.', state: 'unmeasured', exceptions: [] }
  const short = goal.open.filter(r => r.state === 'short')
  return {
    ...gauged({ good: goal.at, of: goal.of, what: 'widgets at their goal', was: null }),
    say: goal.open.length ? `${goal.gapNote[0]!.toUpperCase()}${goal.gapNote.slice(1)}.` : 'Every widget is at its goal.',
    state: short.length ? 'watch' : goal.open.length ? 'unmeasured' : 'clear',
    // Three: the opening lists every one.
    exceptions: short.slice(0, 3).map(r => { const f = cards.find(c => c.id === r.id)?.exceptions[0]; return { key: 'waiting' as const, text: r.name, aside: f ? [f.text, f.aside].filter(x => x).join(', ') : r.gap, title: r.goal, href: r.href } }),
  }
}

function mapCard(id: MapBlockId, v: MapView, now: number, goal: SummaryGoal | null, cards: CardSummary[], iface: CardSide): CardSummary {
  const href = `#brief?b=${id}&line=${MAP_LINE}`
  const eq = v.pool ? eqOf(v.pool) : null
  const unmeasured = [v.poolWhy, v.statusWhy, v.indexWhy].filter(x => x !== '')
  return {
    id, name: BLOCK_NAME.get(id) ?? id, scope: 'every domain', at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system', size: 'hero', fit: true,
    ...goalFace(goal, cards),
    // The conclusion format v1's Interface line comes first, the same words on every line's conclusion (capabilityBlocks).
    side: [iface, eq && eq.gap ? `The scan misses or double-counts ${eq.gap} file${eq.gap === 1 ? '' : 's'}.` : null].filter((x): x is CardSide => x != null),
    ...(unmeasured.length ? { notMeasured: unmeasured } : {}),
  }
}

// ---- the map page's detail blocks (preset=map; the map line for the Owner, 12-07) ----

type Status = DomainStatusResponse & { agent_services?: AgentServices; progress?: ProgressDay[] }
const gauged = (gauge: CardGauge): Pick<CardSummary, 'main' | 'gauge'> => ({ gauge, main: gaugeMain(gauge) })
/** A share with what it was before it last changed, from the map's kept days. */
const kept = (src: BriefSources, key: ProgressKey, g: Omit<CardGauge, 'was'>): CardGauge => ({ ...g, was: wasOf(src.mapStatus?.ok ? (src.mapStatus.data as Status).progress : undefined, key, g) })
const ago = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000))

/** The status as a detail block needs it, or the block that says why it is missing (three reasons, never 0). */
function statusOr(id: MapBlockId, src: BriefSources, columns: string[], source: string): { s: Status } | { b: Block } {
  const s = src.mapStatus
  if (s?.ok) return { s: s.data }
  const reason = why(s, 'domain status')
  return { b: { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: `${READ_MISS_TEXT[kindOf(s, reason)]}: ${reason}`, source } }
}
function unread(id: MapBlockId, b: Block, now: number, unit: string, kind: ReadMiss, reason: string, href: string): Block {
  return { ...b, card: { id, name: BLOCK_NAME.get(id) ?? id, scope: MAP_DOMAIN, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system', size: 'm', fit: true, main: { value: 'unknown', unit }, say: `${READ_MISS_TEXT[kind]}.`, state: 'unmeasured', exceptions: [], notMeasured: [reason] } }
}

function detailBlock(id: Exclude<MapBlockId, 'map-conclusion'>, spec: BriefSpec, src: BriefSources, now: number): Block {
  const href = `#brief?b=${id}&line=${MAP_LINE}`
  const card = (rest: Pick<CardSummary, 'say' | 'exceptions'> & Partial<MapCard>): MapCard =>
    ({ main: { value: '', unit: '' }, id, name: BLOCK_NAME.get(id) ?? id, scope: MAP_DOMAIN, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system', size: 'm', fit: true, state: rest.exceptions.length ? 'watch' : 'clear', ...rest })
  const statusSource = `GET ${mapStatusPath()}`
  const more = { head: { id, title: BLOCK_NAME.get(id) ?? id }, href, card, unread: (b: Block, unit: string, reason: string) => unread(id, b, now, unit, kindOf(src.mapStatus, reason), reason, href) }
  if (id === 'map-scan') return scanBlock(more, src, now)
  if (id === 'map-kept-up') return keptUpBlock(more, src)
  if (id === 'map-fixes') return fixesBlock(more, src, now)
  if (id === 'map-unclaimed') { const a = servicesOf(src); return unclaimedBlock(more, src, a?.totals.mcp_measured && src.mapStatus?.ok ? mcpOf(src.mapStatus.data.checks, a) : null) }

  if (id === 'map-off-map') {
    const repo = offMapRepo(spec)
    const columns = ['Path', 'Kind', 'Files', 'First seen', 'Review']
    const source = `off-map entries (GET ${mapPoolPath(repo)})`
    const filters = OFF_MAP_REPOS.map(x => ({ label: x, href: `#brief?b=${id}&line=${MAP_LINE}&repo=${x}`, on: x === repo }))
    // Alone the conclusion reads the platform's pool and not this card's own: the same answer.
    const p = src.mapOffPool ?? (repo === MAP_REPO ? src.mapPool : undefined)
    const pool = p?.ok && p.data.measured ? p.data : null
    if (!pool) {
      const reason = p?.ok ? `off-map entries in ${repo} not measured${p.data.note ? `: ${p.data.note}` : ''}` : why(p, `off-map entries in ${repo}`)
      const b: Block = { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: `${READ_MISS_TEXT[kindOf(p, reason)]}: ${reason}`, source }
      const u = unread(id, b, now, 'unreviewed', kindOf(p, reason), reason, href)
      return { ...u, card: { ...u.card!, scope: `${MAP_DOMAIN} · ${repo}`, filters } }
    }
    const entries = [...pool.entries].sort((a, b) => Date.parse(a.first_seen) - Date.parse(b.first_seen))
    const open = entries.filter(e => !e.review)
    // The kept days are the platform repository's; another place has none.
    const was = (key: ProgressKey, g: Omit<CardGauge, 'was'>): CardGauge => (repo === MAP_REPO ? kept(src, key, g) : { ...g, was: null })
    // Always out of everything there: out of the off-map entries alone, the last one would take it from 0% to 100%.
    const eq = eqOf(pool)
    const lost = open.reduce((n, e) => n + Math.max(1, e.files), 0)
    const all = eq ? { good: eq.total - lost, of: eq.total, what: 'files on the map or reviewed' } : null
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, source,
      lead: `${plural(entries.length, 'off-map entry', 'off-map entries')} in ${repo}, ${open.length} unreviewed · ${oldestText(pool)}`,
      rows: entries.map(e => [{ text: e.path }, { text: e.kind }, { text: String(e.files) }, { text: `${e.first_seen.slice(0, 10)} (${ago(e.first_seen, now)} d)` }, e.review ? { text: e.review.verdict, ...(e.review.domain ? { title: `${e.review.domain}${e.review.reason ? `: ${e.review.reason}` : ''}` } : {}) } : { text: 'unreviewed', tone: 'down' }]),
      ...(entries.length ? {} : { empty: `everything in ${repo} is on the map` }),
    }
    return { ...b, card: card({
      // The place goes in the head, so the number's unit stays one short line on a medium card (map line 12-07).
      scope: `${MAP_DOMAIN} · ${repo}`,
      // The kept days count the files on the map, so they compare only while no off-map entry is there for having been reviewed.
      ...(all ? gauged(entries.length === open.length ? was('on_map', all) : { ...all, was: null }) : entries.length ? gauged({ good: entries.length - open.length, of: entries.length, what: 'off-map entries reviewed', was: null }) : { main: { value: '0', unit: 'off the map', tone: 'done' as const } }),
      say: open.length ? `${plural(open.length, 'entry', 'entries')} nobody reviewed yet, ${oldestText(pool)}.` : entries.length ? 'Every off-map entry is reviewed.' : `Everything in ${repo} is on the map.`,
      exceptions: open.slice(0, 3).map(e => ({ key: 'waiting' as const, text: e.path, aside: `${ago(e.first_seen, now)} d · ${e.kind}`, href: `${href}&repo=${repo}` })),
      filters, zero: open.length === 0,
    }) }
  }

  if (id === 'map-domains') {
    const columns = ['Domain', 'Overall', 'Alive', 'Interfaces', 'Boundary', 'Fresh']
    const got = statusOr(id, src, columns, `domain lights (${statusSource})`)
    if ('b' in got) return unread(id, got.b, now, 'domains good', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
    const ds = got.s.domains
    const notGood = ds.filter(d => d.overall !== 'good')
    const unknownOnes = ds.filter(d => d.overall === 'unknown')
    const faults = notGood.filter(d => d.overall !== 'unknown')
    const light = (l: { value: string; why: string }): Cell => ({ text: l.value === 'nothing' ? 'nothing to measure' : l.value, title: l.why, ...(amiss(l) ? { tone: 'down' as const } : l.value === 'nothing' ? { tone: 'muted' as const } : {}) })
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, source: `domain lights (${statusSource})`,
      lead: `${ds.length - notGood.length} good, ${faults.length} not good, ${unknownOnes.length} not known`,
      rows: ds.map(d => [{ text: d.id }, light({ value: d.overall, why: d.overall }), light(d.alive), light(d.interfaces), light(d.boundary), light(d.fresh)]),
      notes: [...notGood.map(d => `${d.id}: ${LIGHTS.filter(([k]) => amiss(d[k])).map(([k, label]) => `${label} ${d[k].value} — ${d[k].why}`).join('; ')}`), ...(got.s.stale ? ['The domain lights are older than three scan rounds.'] : [])],
    }
    return { ...b, card: card({
      // The aim is every domain good (the Owner, 12-09: what is expected, what is, the share). One nobody can see yet has
      // not got there: it counts against, and is named.
      ...gauged(kept(src, 'domains_good', { good: ds.length - notGood.length, of: ds.length, what: `domains good${unknownOnes.length ? `, ${unknownOnes.length} not measured` : ''}` })),
      say: [faults.length ? `${faults.map(d => d.id).join(', ')} not good.` : 'No domain is in trouble.', ...(unknownOnes.length ? [`${unknownOnes.map(d => d.id).join(', ')} not known.`] : [])].join(' '),
      exceptions: faults.slice(0, 3).map(d => { const k = LIGHTS.find(([x]) => amiss(d[x])); return { key: (d.overall === 'bad' ? 'idle' : 'waiting') as Mark, text: `${d.id}: ${d.overall}`, aside: k ? k[1] : '', ...(k ? { title: `${k[1]} — ${d[k[0]].why}` } : {}), href } }),
      ...(unknownOnes.length ? { notMeasured: unknownOnes.map(d => `${d.id}'s lights`) } : {}),
      zero: notGood.length === 0,
      mapFace: {
        rows: notGood.map(d => { const ks = LIGHTS.filter(([k]) => amiss(d[k])); return { text: d.id, aside: d.overall, bad: d.overall !== 'unknown', marks: LIGHTS.map(([k, label]) => ({ name: label, met: d[k].value === 'unknown' ? null : !amiss(d[k]) })), note: ks.map(([k, label]) => `${label}: ${d[k].why}`).join('; ') } }),
        rest: { label: 'All good', names: ds.filter(d => d.overall === 'good').map(d => d.id) },
      },
    }) }
  }

  if (id === 'map-agent-services') {
    const columns = ['Domain', 'MCP tools', 'Skills']
    const source = `MCP tools and skills by domain (${statusSource}, agent_services)`
    const got = statusOr(id, src, columns, source)
    if ('b' in got) return unread(id, got.b, now, 'unclaimed', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
    const a = got.s.agent_services
    if (!a || !a.totals) return unread(id, { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: 'not measured: the status serves no agent_services', source }, now, 'unclaimed', 'not-measured', 'the status serves no agent_services', href)
    const { live, none, loose } = mcpOf(got.s.checks, a)
    const mcp = (n: number): Cell => (a.totals.mcp_measured ? { text: String(n) } : missCell('not-measured', 'agent_services: MCP tools not measured'))
    const sk = (n: number, names: string[]): Cell => (a.totals.skills_measured ? { text: String(n), ...(names.length ? { title: names.join(', ') } : {}) } : missCell('not-measured', 'agent_services: skills not measured'))
    const rows = [
      ...a.domains.map(d => ({ n: d.mcp_tools, cells: [{ text: d.domain }, mcp(d.mcp_tools), sk(d.skills, d.skill_names)] as Cell[] })),
      { n: none, cells: [{ text: 'no row of its own', ...(none ? { tone: 'down' as const } : {}), title: [...loose, ...a.unassigned.skill_names].join(', ') }, mcp(none), sk(a.unassigned.skills, a.unassigned.skill_names)] as Cell[] },
    ].sort((x, y) => y.n - x.n).map(r => r.cells)
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, rows, source,
      lead: `${live} MCP tools live, ${a.totals.mcp_tools_registered} in a domain's contract · ${a.totals.skills} skills on main · in no domain: ${none} MCP tools · ${a.unassigned.skills} skills with no map row of their own`,
      notes: [...(a.rule ? [`Rule: ${a.rule}`] : []), ...(a.notes ?? [])],
    }
    return { ...b, card: card({
      ...gauged(kept(src, 'mcp_tools', { good: live - none, of: live, what: 'MCP tools in a domain' })),
      say: none ? `${none} of ${live} live MCP tools belong to no domain.` : 'Every live MCP tool is in a domain\'s contract.',
      // What no domain owns, not the domains with the most: a domain with many tools is no exception.
      exceptions: none ? [{ key: 'waiting' as const, text: 'in no domain', aside: plural(none, 'MCP tool'), title: loose.join(', '), href }] : [],
      state: none ? 'watch' : 'clear',
      ...(a.totals.mcp_measured && a.totals.skills_measured ? {} : { notMeasured: [!a.totals.mcp_measured ? 'MCP tools' : '', !a.totals.skills_measured ? 'skills' : ''].filter(x => x) }),
    }) }
  }

  if (id === 'map-checks') {
    const columns = ['Class', 'Registered', 'Live', 'Expected', 'Not registered', 'Not live', 'Problems']
    const got = statusOr(id, src, columns, `classes against the running system (${statusSource}, checks)`)
    if ('b' in got) return unread(id, got.b, now, 'differ', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
    // expected: a difference the map explains (rules a chart brings, event types silent this week), so it is no fault;
    // without it 38 registered against 74 live read as a contradiction (a Codex reader, 2026-12-09).
    const cs: (ClassCheck & { expected?: string[] })[] = got.s.checks ?? []
    // A class differs only by its three lists (running but not registered, registered but not live, problems), never by
    // its two counts: for some classes they are not meant to match (seat: roster rows against charter pages; the read
    // route's owner, 0-2-catalog, 12-07).
    const probs = (c: ClassCheck) => c.problems ?? []
    const differs = (c: ClassCheck) => c.measured && (c.not_registered.length > 0 || c.not_live.length > 0 || probs(c).length > 0)
    const diff = cs.filter(differs)
    const listCell = (xs: string[], note?: string): Cell => ({ text: String(xs.length), ...(xs.length ? { tone: 'down' as const, title: `${xs.join(', ')}${note ? ` (${note})` : ''}` } : {}) })
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, source: `classes against the running system (${statusSource}, checks)`,
      lead: `${diff.length} of ${cs.length} classes differ from the running system`,
      rows: cs.map(c => c.measured
        ? [{ text: c.class, ...(c.note ? { title: c.note } : {}) }, { text: String(c.registered) }, { text: String(c.live) }, c.expected?.length ? { text: String(c.expected.length), title: c.expected.join(', ') } : muted('–'), listCell(c.not_registered), listCell(c.not_live, c.note), listCell(probs(c))]
        : [{ text: c.class }, missCell('not-measured', c.note ?? `${c.class} not measured`), muted('–'), muted('–'), muted('–'), muted('–'), muted('–')]),
      ...(cs.length ? {} : { empty: 'not measured: the status compares no class' }),
    }
    const named = (xs: string[]) => `${xs.slice(0, 2).map(x => x.replace(/ \(.*$/, '')).join(', ')}${xs.length > 2 ? ` and ${xs.length - 2} more` : ''}`
    const what = (c: ClassCheck) => [c.not_registered.length ? `${c.not_registered.length} not registered` : '', c.not_live.length ? `${c.not_live.length} not live` : '', probs(c).length ? plural(probs(c).length, 'problem') : ''].filter(x => x).join(' · ')
    return { ...b, card: card({
      ...gauged(kept(src, 'classes_match', { good: cs.filter(c => c.measured).length - diff.length, of: cs.length, what: 'classes match' })),
      say: diff.length ? `${plural(diff.length, 'class does', 'classes do')} not match what runs.` : 'Every class matches the running system.',
      exceptions: diff.slice(0, 4).map(c => ({ key: 'waiting' as const, text: c.class, aside: what(c), title: [[...c.not_registered, ...c.not_live, ...probs(c)].join(', '), c.note ?? ''].filter(x => x).join(' · '), href })),
      zero: diff.length === 0,
      mapFace: {
        // The MCP tools no domain names are counted once on the page, in map-unclaimed.
        rows: [...diff.map(c => c.class === 'mcp-tool' && c.not_registered.length && !c.not_live.length && !probs(c).length ? { text: c.class, aside: 'counted in Unclaimed', bad: true } : ({ text: c.class, aside: what(c), bad: true, note: named([...c.not_registered, ...c.not_live, ...probs(c)]) })), ...cs.filter(c => !c.measured).map(c => ({ text: c.class, aside: 'not measured' }))],
        rest: { label: 'Match', names: cs.filter(c => c.measured && !differs(c)).map(c => c.class) },
      },
    }) }
  }

  // map-inventory
  const columns = ['Place', 'Total', 'On map', 'Off map', 'Gap', 'Stale rows']
  const source = `each place's coverage (${statusSource}, inventory)`
  const got = statusOr(id, src, columns, source)
  if ('b' in got) return unread(id, got.b, now, 'with a gap', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
  const inv = got.s.inventory ?? []
  if (!inv.length) return unread(id, { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: 'not measured: the status serves no inventory', source }, now, 'with a gap', 'not-measured', 'the status serves no inventory', href)
  const gaps = inv.filter(x => x.measured && x.gap !== 0)
  const stale = inv.filter(x => x.measured && (x.stale_rows ?? 0) > 0)
  const read = inv.filter(x => x.measured)
  const sum = (f: (x: (typeof inv)[number]) => number | undefined) => read.reduce((n, x) => n + (f(x) ?? 0), 0)
  const off = read.filter(x => (x.off_map ?? 0) > 0).sort((a, z) => (z.off_map ?? 0) - (a.off_map ?? 0))
  const whole = read.filter(x => !x.gap && !x.off_map && !x.stale_rows)
  // The places that are repositories, each with what the list says of it; the others, and the retired, in one line.
  const listed = REPOSITORIES.of(src), known = listed.ok ? listed.data.rows : [], at = new Map(inv.map(x => [x.repo, x]))
  const aside = (p: (typeof inv)[number] | undefined) => (!p?.measured ? 'Not scanned' : p.gap ? `gap ${p.gap}` : p.stale_rows ? `${p.stale_rows} stale` : !p.off_map ? 'All' : p.on_map ? `${p.off_map} off` : 'None')
  const faceOf = (r: RepoRow): RepoFace => {
    const p = at.get(r.name), lost = r.state === 'not_registered'
    return {
      name: r.name, about: lost ? 'In Gitea, and not in the list' : r.purpose ?? '', keeper: keeper(r), usedBy: usersOf(r), changed: lastChange(r.last_commit, now) ?? '',
      on: p?.measured ? (p.total ? p.on_map! / p.total : 1) : null, aside: aside(p), bad: Boolean(p?.measured && !whole.includes(p)),
      ...(p?.measured ? { title: `${p.on_map} of ${p.total} on the map` } : {}), ...(lost ? { off: 'Not in the list' } : r.state === 'not_built' ? { off: 'Being made' } : {}),
    }
  }
  const retired = known.filter(r => r.state === 'retired'), others = inv.filter(x => !known.some(r => r.name === x.repo))
  const repos: ReposFace | undefined = known.length ? {
    groups: groupsOf(known).map(g => ({ ...g, rows: g.rows.map(faceOf) })),
    rest: [{ label: 'Also on the map', names: others.map(x => `${x.repo} (${aside(x).toLowerCase()})`) }, { label: 'Retired', names: retired.map(r => r.name) }].filter(x => x.names.length),
  } : undefined
  const inUse = known.filter(r => r.state === 'in_use' || r.state === 'not_registered'), lost = inUse.filter(r => r.state === 'not_registered'), being = known.length - inUse.length - retired.length
  const open = inUse.filter(r => r.public === true).length, shut = inUse.filter(r => r.public === false).length
  const says = repos ? [`${plural(inUse.length, 'repository', 'repositories')}, ${inUse.filter(r => whole.some(x => x.repo === r.name)).length} of them wholly on the map.`, lost.length ? `Not in the list: ${lost.map(r => r.name).join(', ')}.` : '', open || shut ? `${open} public, ${shut} private.` : '', being ? `${being} being made.` : ''].filter(Boolean).join(' ') : `${whole.length} of ${inv.length} places are whole.${listed.ok ? '' : ' The list of repositories was not read.'}`
  const b: Block = repos ? {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Repository', 'On the map', 'Kept by', 'Used by', 'Last change'], wholeInText: true, nameSubInText: true,
    cols: [{ width: '40%', narrow: '62%', wrap: 'any' }, { narrow: '38%', role: 'text' }, { role: 'text', wrap: 'word', hideNarrow: true }, { role: 'text', wrap: 'any', hideNarrow: true }, { role: 'text', hideNarrow: true }],
    source: `the list of repositories, each place's coverage (${statusSource}, inventory)`,
    lead: `${sum(x => x.on_map)} of ${sum(x => x.total)} on the map · ${inUse.length} repositories`,
    rows: repos.groups.flatMap(g => [[{ text: `${g.name}, ${g.rows.length}`, sub: g.about, head: true }], ...g.rows.map(r => [
      { text: r.name, sub: r.about, ...(r.off === 'Not in the list' ? { tone: 'down' as const } : {}) }, { text: r.aside, ...(r.title ? { sub: r.title } : {}), ...(r.bad ? { tone: 'down' as const } : r.on == null ? { tone: 'muted' as const } : {}) },
      r.keeper ? { text: r.keeper.name } : muted('Nobody'), r.usedBy ? { text: r.usedBy } : muted('–'), r.off === 'Being made' ? { text: r.off } : r.changed ? { text: r.changed } : muted('Not read'),
    ])]),
    notes: [...repos.rest.map(x => `${x.label}: ${x.names.join(', ')}.`), ...(listed.ok && listed.data.uses_not_read.length ? [`Not read for what they use: ${listed.data.uses_not_read.join(', ')}; Used by may lack them.`] : [])],
  } : {
    id, title: BLOCK_NAME.get(id) ?? id, columns, source,
    lead: `${sum(x => x.on_map)} of ${sum(x => x.total)} on the map · ${inv.length} places · ${gaps.length} with a gap · ${stale.length} with stale rows`,
    rows: inv.map(x => x.measured
      ? [{ text: x.repo, ...(x.whole ? { title: 'kept as one entry on purpose' } : {}) }, { text: String(x.total) }, { text: String(x.on_map) }, { text: String(x.off_map) }, { text: String(x.gap), ...(x.gap ? { tone: 'down' as const, title: 'not 0: the scan misses or double-counts something' } : {}) }, { text: String(x.stale_rows ?? 0), ...((x.stale_rows ?? 0) ? { tone: 'down' as const } : {}) }]
      : [{ text: x.repo }, missCell('not-measured', `${x.repo} not measured`), muted('–'), muted('–'), muted('–'), muted('–')]),
  }
  return { ...b, card: card({
    // How much is on the map, as the name says. That the sums add up is a check on the scan, not coverage: it read 100%
    // with all of Finance off the map (a Codex reader, 2026-12-09).
    ...gauged(kept(src, 'inventory', { good: sum(x => x.on_map), of: sum(x => x.total), what: 'files, tables and workloads on the map' })),
    say: gaps.length ? `${gaps.map(x => x.repo).join(', ')}: the scan misses or double-counts files.` : says,
    exceptions: [...lost.map(r => ({ key: 'idle' as const, text: r.name, aside: 'not in the list', href })), ...gaps.map(x => ({ key: 'idle' as const, text: x.repo, aside: `gap ${x.gap}`, href })), ...stale.map(x => ({ key: 'waiting' as const, text: x.repo, aside: plural(x.stale_rows ?? 0, 'stale row'), href })), ...off.map(x => ({ key: 'waiting' as const, text: x.repo, aside: `${x.off_map} off the map${x.whole ? ', kept as one entry' : ''}`, href }))].slice(0, 3),
    ...(read.length < inv.length ? { notMeasured: inv.filter(x => !x.measured).map(x => x.repo) } : {}),
    zero: gaps.length === 0 && stale.length === 0,
    mapFace: {
      ...(repos ? { repos } : {}),
      rows: inv.filter(x => !whole.includes(x)).sort((a, z) => (z.off_map ?? 0) - (a.off_map ?? 0)).map(x => x.measured ? { text: x.repo, share: x.total ? x.on_map / x.total : 1, aside: x.gap ? `gap ${x.gap}` : x.off_map ? `${x.off_map} off` : plural(x.stale_rows ?? 0, 'stale row'), bad: Boolean(x.gap || x.off_map), title: `${x.on_map} of ${x.total} on the map` } : { text: x.repo, aside: 'not measured' }),
      rest: { label: 'Whole', names: whole.map(x => x.repo) },
    },
  }) }
}

/** The map blocks (Brief spec 3b). */
export const MAP = blockModule({ ids: MAP_BLOCKS, readings: MAP_READINGS, build: mapBlock, card: true, sources: [REPOSITORIES] })

// ---- the whole (map-whole; owner_said 2026-12-08: the elephant in one page, each domain's own piece) ----

const WHOLE_HREF = `#brief?b=map-whole&line=${MAP_LINE}`
const wholeOf = (src: BriefSources): WholeCounts | null => (src.capabilities?.ok ? wholeCounts(src.capabilities.data, src.ledgerLines) : null)
function wholeSay(w: WholeCounts): string {
  return [
    w.noAbout ? `${w.domains - w.noAbout.length} of ${w.domains} domains say what they are` : `${w.domains} domains; what each is not served yet`,
    `${w.shared.length} shared by 2+ lines`,
    w.noCard ? `${w.lines - w.noCard.length} of ${w.lines} lines have a card` : 'cards not served yet',
    // Goals and scores only where the ledger was read (map-whole reads it; the conclusion leaves it to that block).
    ...(w.noGoal ? [`${w.lines - w.kept - w.noGoal.length} a goal`] : []),
    ...(w.noScore ? [`${w.met} of ${w.scored} standards met${w.unknown ? ` (${w.unknown} with no number yet)` : ''}`] : []),
  ].join(' · ')
}
function wholeRow(src: BriefSources): Cell[] {
  const c = src.capabilities
  const w = wholeOf(src)
  if (w?.noAbout) return [{ text: 'The whole', href: WHOLE_HREF }, { text: `${w.domains - w.noAbout.length} / ${w.domains}`, title: 'domains that say what they are', ...(w.noAbout.length ? { tone: 'down' as const } : {}) }, muted(wholeSay(w))]
  if (w) return [{ text: 'The whole', href: WHOLE_HREF }, { text: `${w.domains} domains`, title: 'what each domain is: not served by the map yet' }, muted(wholeSay(w))]
  const reason = !c ? 'capabilities not read' : c.ok ? 'the map serves no domain pages yet (capabilities.domains)' : `capabilities: ${c.reason}`
  return [{ text: 'The whole', href: WHOLE_HREF }, unknown(reason), missCell(c?.ok ? 'not-measured' : kindOf(c, reason), reason)]
}

/** The lines' standards by how they stand: met, missed, and the ones nobody can tell yet. */
function standards(w: WholeCounts): CardSummary['chart'] {
  if (!w.noScore || !w.scored) return null
  const parts: ChartPart[] = [
    { key: 'done', label: 'met', value: w.met, title: `${w.met} standards met`, href: WHOLE_HREF },
    { key: 'you', label: 'missed', value: w.missed, title: `${w.missed} standards missed`, href: WHOLE_HREF },
    { key: 'todo', label: 'no number', value: w.unknown, title: `${w.unknown} standards with no number yet: whether they are met cannot be told`, href: WHOLE_HREF },
  ]
  return { kind: 'segments', parts: parts.filter(p => p.value) }
}
/** How much there is of each kind of thing, the map's own counts (status checks: live; inventory: the cluster's and the
 *  database's totals); a kind it did not measure is left out, named in none. */
const SIZE_KINDS = [['seat', 'lines with a charter'], ['mcp-tool', 'MCP tools'], ['skill', 'skills'], ['action', 'actions'], ['ui-block', 'Console blocks'], ['repository', 'repositories'], ['node', 'machines']] as const
/** The ones the card has room for; the widget alone lists them all. */
const CARD_SIZES = ['domains', 'MCP tools', 'workloads', 'machines']
function sizeOfAll(src: BriefSources): string[] {
  const s = src.mapStatus
  if (!s?.ok) return []
  const check = (k: string) => s.data.checks?.find(x => x.class === k && x.measured)
  const place = (k: string) => s.data.inventory?.find(x => x.repo === k && x.measured)
  const all = [
    ...SIZE_KINDS.map(([k, label]) => { const x = check(k); return x ? `${x.live} ${label}` : null }),
    ...([['cluster', 'workloads'], ['platform-db', 'tables']] as const).map(([k, label]) => { const x = place(k); return x ? `${x.total} ${label}` : null }),
  ]
  return [`${s.data.domains.length} domains`, ...all.filter((x): x is string => x != null)]
}

function wholeBlock(src: BriefSources, now: number): Block {
  const id = 'map-whole' as const
  const source = 'each domain\'s own account and each line\'s card (GET /api/v1/catalog/capabilities) · each line\'s goal and scorecard (GET /api/v1/agentrt/ledger/lines)'
  const base = { id, title: BLOCK_NAME.get(id) ?? id, columns: WHOLE_COLUMNS, cols: WHOLE_COLS, source, wide: true, wholeInText: true as const }
  const c = src.capabilities
  if (!c?.ok) {
    const reason = !c ? 'capabilities not read' : `capabilities: ${c.reason}`
    return unread(id, { ...base, rows: [], empty: `${READ_MISS_TEXT[kindOf(c, reason)]}: ${reason}` }, now, 'described', kindOf(c, reason), reason, WHOLE_HREF)
  }
  const size = sizeOfAll(src)
  const t = wholeTable(c.data, src.ledgerLines, size)
  const w = wholeCounts(c.data, src.ledgerLines)
  const b: Block = { ...base, ...t }
  if (!w) return unread(id, b, now, 'described', 'not-measured', t.empty ?? 'not served', WHOLE_HREF)
  const missing = [
    // First the widest gap: what nobody can tell hides the others.
    ...(w.noScore && w.unknown ? [{ key: 'waiting' as const, text: `${w.unknown} of ${w.scored} standards`, aside: 'no number yet', title: 'a standard in words with no reading bound and no audit conclusion: whether it is met cannot be told', href: WHOLE_HREF }] : []),
    ...(w.noAbout ?? []).map(d => ({ key: 'waiting' as const, text: `${d}: what it is not written`, aside: 'domain', href: WHOLE_HREF })),
    ...(w.noCard ?? []).map(s => ({ key: 'waiting' as const, text: `${s}: no card`, aside: 'line', href: WHOLE_HREF })),
    ...(w.noGoal ?? []).map(s => ({ key: 'waiting' as const, text: `${s}: no goal`, aside: 'line', href: WHOLE_HREF })),
  ]
  return { ...b, card: {
    id, name: BLOCK_NAME.get(id) ?? id, scope: 'every domain', at: new Date(now).toISOString(), every: '60 s', chart: standards(w), ...(size.length ? { side: [size.filter(x => CARD_SIZES.some(k => x.endsWith(` ${k}`))).join(' · ')] } : {}), href: WHOLE_HREF, source: 'system', size: 'm', fit: true,
    ...(w.noScore && w.scored ? gauged({ good: w.met, of: w.scored, what: `standards met${w.unknown ? `, ${w.unknown} not measured` : ''}`, was: null })
      : w.noAbout ? { main: { value: `${w.domains - w.noAbout.length} / ${w.domains}`, unit: 'domains described' } }
      : { main: { value: 'not served', unit: 'described', aside: `${w.domains} domains · ${w.shared.length} shared by 2+ lines` } }),
    say: wholeSay(w),
    state: missing.length ? 'watch' : 'clear',
    exceptions: missing.slice(0, 3),
    ...(w.noGoal && w.noAbout ? {} : { notMeasured: [...(w.noAbout ? [] : ['what each domain is: not served by the map yet']), ...(w.noGoal ? [] : ['goals and scores: the ledger not read'])] }),
  } }
}
