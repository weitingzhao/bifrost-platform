/*
 * The map's conclusion (#brief?b=map-conclusion&line=0-2-catalog; asked by the foundation map line, 12-07): is
 * everything on the map, and how does the domain the map sits in (foundation) stand. One hero card and its table from
 * three reads the platform already serves, nothing counted here: the domain lights (GET /api/v1/catalog/status,
 * parts=domains), what the map cannot perceive in bifrost-platform (GET /api/v1/catalog/unperceived) and the classes
 * of things (GET /api/v1/catalog/index). A read that failed or says it did not measure is unknown, never 0 (LAW-8).
 */

import type { CatalogIndexResponse, ClassCheck, DomainStatusResponse, DomainStatusRow, PoolResponse } from '@/domains/foundation/catalog/api/domainStatus'
import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, READ_MISS_TEXT, failKind, missCell, muted, notMeasured } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSide, CardSummary, ChartPart, Mark } from './cards/cardTypes'
import { interfaceLine } from './capabilityBlocks'
import { blockModule } from './blockModule'

/** The map's page (preset=map, the map line for the Owner, 12-07): its conclusion and five detail blocks. */
export const MAP_BLOCKS = defineBlocks('map-conclusion', 'map-off-map', 'map-domains', 'map-agent-services', 'map-checks', 'map-inventory')
export type MapBlockId = (typeof MAP_BLOCKS)[number]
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
export const MAP_STATUS_PARTS = 'domains,checks,agent_services,inventory'
export const mapStatusPath = () => `/api/v1/catalog/status?parts=${MAP_STATUS_PARTS}`
export const mapPoolPath = (repo = MAP_REPO) => `/api/v1/catalog/unperceived?${new URLSearchParams({ repo })}`
export const mapIndexPath = () => '/api/v1/catalog/index'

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
const MARK: Record<string, Mark> = { good: 'done', problem: 'waiting', bad: 'idle' }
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
type Count = { label: string; value: string; detail: string; key: Mark }
type Counted = { label: string; got: Count | null; kind: ReadMiss; why: string }
const servicesOf = (src: BriefSources): AgentServices | null => {
  const s = src.mapStatus
  const a = s?.ok ? (s.data as DomainStatusResponse & { agent_services?: AgentServices }).agent_services : undefined
  return a && a.totals && Array.isArray(a.domains) ? a : null
}
function countsOf(v: MapView, src: BriefSources): Counted[] {
  const s = src.mapStatus
  const failed = (label: string): Counted => ({ label, got: null, kind: v.statusKind === 'not-measured' ? 'read-failed' : v.statusKind, why: v.statusWhy || 'domain status not read' })
  if (!s?.ok) return ['Domains', 'MCP tools', 'Skills'].map(failed)
  const check = (cls: string) => s.data.checks?.find(x => x.class === cls)
  const none = (label: string, why: string): Counted => ({ label, got: null, kind: 'not-measured', why })
  const d = check('domain'), a = servicesOf(src), sk = check('skill')
  return [
    d?.measured ? { label: 'Domains', got: { label: 'domains', value: `${d.registered} · ${d.live} live`, detail: d.not_live.length ? `not live: ${d.not_live.join(', ')}` : 'every domain sat by its owner seat', key: d.live === d.registered ? 'done' : 'waiting' }, kind: 'not-measured', why: '' } : none('Domains', 'the status compares no domains'),
    !a ? none('MCP tools', 'the status serves no agent_services') : !a.totals.mcp_measured ? none('MCP tools', 'agent_services: MCP tools not measured')
      : { label: 'MCP tools', got: { label: 'MCP tools', value: `${a.totals.mcp_tools_live} live · ${a.totals.mcp_tools_registered} in a domain's contract · ${a.unassigned.mcp_tools} in none`, detail: `${a.unassigned.mcp_tools} live tools no domain's contract names`, key: a.unassigned.mcp_tools ? 'waiting' : 'done' }, kind: 'not-measured', why: '' },
    !a ? none('Skills', 'the status serves no agent_services') : !a.totals.skills_measured ? none('Skills', 'agent_services: skills not measured')
      : { label: 'Skills', got: { label: 'skills', value: `${a.totals.skills} on main${sk?.measured ? ` · ${sk.live} reported` : ''}`, detail: `${a.unassigned.skills} in no domain${sk?.measured ? '; reported: the skills the hosts\' Claude heartbeats named in 30 days' : ''}`, key: a.unassigned.skills ? 'waiting' : 'done' }, kind: 'not-measured', why: '' },
  ]
}

/** The block's answer in one line, every number from the three reads: coverage, the pool, the domain's lights. */
function leadOf(v: MapView): string {
  const eq = v.pool ? eqOf(v.pool) : null
  const open = v.pool ? v.pool.entries.filter(e => !e.review).length : 0
  const cover = v.pool ? (eq ? `On the map ${eq.on_map}/${eq.total} · gap ${eq.gap}` : 'On the map: not measured (the pool serves no totals)') : `On the map: unknown (${READ_MISS_TEXT[v.poolKind]})`
  const pool = v.pool ? `${plural(v.pool.entries.length, 'off-map entry', 'off-map entries')}${open ? `, ${open} unreviewed` : ''}` : null
  const notGood = v.row ? LIGHTS.filter(([k]) => v.row![k].value !== 'good').map(([k, label]) => `${label} ${v.row![k].value}: ${v.row![k].why}`) : []
  const lights = v.row ? `${MAP_DOMAIN} ${v.row.overall}${notGood.length ? ` (${notGood.join('; ')}; the domain, not the map)` : ''}` : `${MAP_DOMAIN}: unknown (${READ_MISS_TEXT[v.statusKind]})`
  return [cover, pool, lights].filter((x): x is string => x != null).join(' · ')
}

export function mapBlock(id: MapBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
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
  const block: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['What', 'Value', 'Detail'], rows, lead: leadOf(v),
    source: `domain lights and class checks (GET ${mapStatusPath()}) · off-map entries (GET ${mapPoolPath()}) · classes (GET ${mapIndexPath()})`,
    notes: [
      ...(v.pool ? v.pool.entries.map(e => `Off the map: ${e.path} (${e.kind}, ${plural(e.files, 'file')}, first seen ${e.first_seen.slice(0, 10)}${e.review ? `, reviewed: ${e.review.verdict}` : ', unreviewed'}).`) : []),
      ...(v.stale ? ['The domain lights are older than three scan rounds.'] : []),
    ],
  }
  return { ...block, wholeInText: true, card: mapCard(id, v, now, countsOf(v, src), servicesOf(src), interfaceLine(src.capabilities, MAP_LINE)) }
}

function mapCard(id: MapBlockId, v: MapView, now: number, counts: Counted[], services: AgentServices | null, iface: CardSide): CardSummary {
  const href = `#brief?b=${id}&line=${MAP_LINE}`
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: `${MAP_DOMAIN} · ${MAP_REPO}`, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system' as const, size: 'hero' as const, fit: true, legendTone: true }
  const unmeasured = [v.poolWhy, v.statusWhy, v.indexWhy].filter(x => x !== '')
  const eq = v.pool ? eqOf(v.pool) : null
  const unknownPart = (label: string, kind: ReadMiss, why: string): ChartPart => ({ key: 'none', label, value: 0, shown: 'unknown', title: `${READ_MISS_TEXT[kind]}: ${why}`, href })
  // The tiles a person reads first (map line's review on 5194, 12-07): coverage, the classes, then the domain's four
  // lights, each value in its light's colour (no overall tile: it says what the lights say). The off-map count is the
  // card's own number.
  const legend: ChartPart[] = [
    !v.pool ? unknownPart('on the map', v.poolKind, v.poolWhy)
      : eq ? { key: eq.gap ? 'idle' : 'done', label: 'on the map', value: eq.on_map, shown: `${eq.on_map}/${eq.total}`, title: `files a map row covers / files in the tree; gap ${eq.gap}${eq.gap ? ': the scan misses or double-counts something' : ''}`, href }
      : { key: 'none', label: 'on the map', value: 0, shown: 'not measured', title: 'the pool serves no totals', href },
    v.index ? { key: 'grey-2', label: 'classes', value: v.index.classes.length, shown: `${v.index.classes.length} · ${v.index.scanned ?? count(v.index, 'scanned')} scanned`, title: `scanned ${v.index.scanned ?? count(v.index, 'scanned')} · registry ${v.index.registry_only ?? count(v.index, 'registry')} · unseen ${v.index.unseen ?? count(v.index, 'unseen')} · out of scope ${v.index.out_of_scope ?? count(v.index, 'out-of-scope')}`, href } : unknownPart('classes', v.indexKind, v.indexWhy),
    ...LIGHTS.map(([k, label]) => (v.row
      ? { key: MARK[v.row[k].value] ?? 'none', label, value: 0, shown: v.row[k].value, title: `${DOMAIN_LABEL} ${label}: ${v.row[k].value} — ${v.row[k].why}`, href }
      : unknownPart(label, v.statusKind, v.statusWhy))),
    ...counts.map((c): ChartPart => (c.got ? { key: c.got.key, label: c.got.label, value: 1, shown: c.got.value, title: c.got.detail, href } : unknownPart(c.label.toLowerCase(), c.kind, c.why))),
  ]
  const badLights = v.row ? LIGHTS.filter(([k]) => v.row![k].value !== 'good') : []
  // Short sentences, one thing each; the text face keeps the one-line lead (leadOf). The conclusion format v1's
  // Interface line comes first, the same words on every line's conclusion (capabilityBlocks).
  const side = [
    iface,
    v.row && badLights.length ? `${MAP_DOMAIN} is the domain the map sits in: ${badLights.map(([k, label]) => `${label} ${v.row![k].value}`).join(', ')} is the domain's, not the map's.` : null,
    eq && eq.gap ? `The scan misses or double-counts ${eq.gap} file${eq.gap === 1 ? '' : 's'}.` : null,
  ].filter((x): x is string => x != null)
  if (!v.pool) return { ...base, main: { value: 'unknown', unit: 'off the map' }, say: `${READ_MISS_TEXT[v.poolKind]}.`, state: 'unmeasured', exceptions: [], legend, side, notMeasured: unmeasured }
  const n = v.pool.entries.length
  const open = v.pool.entries.filter(e => !e.review)
  const exceptions: CardException[] = [
    ...open.map(e => ({ key: 'waiting' as const, text: e.path, aside: `${e.kind} · unreviewed`, href })),
    ...badLights.map(([k, label]) => ({ key: (v.row![k].value === 'bad' ? 'idle' : 'waiting') as Mark, text: `${DOMAIN_LABEL} ${label}: ${v.row![k].value}`, aside: v.row![k].why, href })),
    // What no domain owns, one line; the names on hover, the table per domain (map-agent-services) behind its link.
    ...(services && (services.unassigned.mcp_tools || services.unassigned.skills) ? [{ key: 'waiting' as const, text: `${plural(services.unassigned.mcp_tools, 'MCP tool')} and ${plural(services.unassigned.skills, 'skill')} belong to no domain`, aside: 'per domain ›', title: [...services.unassigned.mcp_tool_names, ...services.unassigned.skill_names].join(', '), href: `#brief?b=map-agent-services&line=${MAP_LINE}` }] : []),
  ].slice(0, 3)
  return {
    ...base,
    // The map charter's aim: every off-map entry reviewed, the oldest one's age only going down (oldest_days, the pool's own).
    main: { value: String(n), unit: 'off the map', tone: open.length ? 'waiting' : 'done', ...(n ? { aside: `${open.length} unreviewed · ${oldestText(v.pool)}` } : {}) },
    say: n ? `${n} thing${n === 1 ? '' : 's'} in ${MAP_REPO} the map cannot place.` : `Everything in ${MAP_REPO} is on the map.`,
    state: exceptions.length ? 'watch' : 'clear',
    exceptions, legend, side,
    ...(unmeasured.length ? { notMeasured: unmeasured } : {}),
  }
}

// ---- the map page's detail blocks (preset=map; the map line for the Owner, 12-07) ----

type Status = DomainStatusResponse & { agent_services?: AgentServices }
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
  const card = (rest: Pick<CardSummary, 'main' | 'say' | 'exceptions'> & Partial<CardSummary>): CardSummary =>
    ({ id, name: BLOCK_NAME.get(id) ?? id, scope: MAP_DOMAIN, at: new Date(now).toISOString(), every: '60 s', chart: null, href, source: 'system', size: 'm', fit: true, state: rest.exceptions.length ? 'watch' : 'clear', ...rest })
  const statusSource = `GET ${mapStatusPath()}`

  if (id === 'map-off-map') {
    const repo = offMapRepo(spec)
    const columns = ['Path', 'Kind', 'Files', 'First seen', 'Review']
    const source = `off-map entries (GET ${mapPoolPath(repo)})`
    const filters = OFF_MAP_REPOS.map(x => ({ label: x, href: `#brief?b=${id}&line=${MAP_LINE}&repo=${x}`, on: x === repo }))
    const p = src.mapOffPool
    const pool = p?.ok && p.data.measured ? p.data : null
    if (!pool) {
      const reason = p?.ok ? `off-map entries in ${repo} not measured${p.data.note ? `: ${p.data.note}` : ''}` : why(p, `off-map entries in ${repo}`)
      const b: Block = { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: `${READ_MISS_TEXT[kindOf(p, reason)]}: ${reason}`, source }
      const u = unread(id, b, now, 'unreviewed', kindOf(p, reason), reason, href)
      return { ...u, card: { ...u.card!, scope: `${MAP_DOMAIN} · ${repo}`, filters } }
    }
    const entries = [...pool.entries].sort((a, b) => Date.parse(a.first_seen) - Date.parse(b.first_seen))
    const open = entries.filter(e => !e.review)
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, source,
      lead: `${plural(entries.length, 'off-map entry', 'off-map entries')} in ${repo}, ${open.length} unreviewed · ${oldestText(pool)}`,
      rows: entries.map(e => [{ text: e.path }, { text: e.kind }, { text: String(e.files) }, { text: `${e.first_seen.slice(0, 10)} (${ago(e.first_seen, now)} d)` }, e.review ? { text: e.review.verdict, ...(e.review.domain ? { title: `${e.review.domain}${e.review.reason ? `: ${e.review.reason}` : ''}` } : {}) } : { text: 'unreviewed', tone: 'down' }]),
      ...(entries.length ? {} : { empty: `everything in ${repo} is on the map` }),
    }
    return { ...b, card: card({
      // The place goes in the head, so the number's unit stays one short line on a medium card (map line 12-07).
      scope: `${MAP_DOMAIN} · ${repo}`,
      main: { value: String(open.length), unit: 'unreviewed', tone: open.length ? 'waiting' : 'done', aside: `${entries.length} off the map · ${oldestText(pool)}` },
      say: open.length ? `${plural(open.length, 'entry', 'entries')} nobody reviewed yet.` : entries.length ? 'Every off-map entry is reviewed.' : `Everything in ${repo} is on the map.`,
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
    const light = (l: { value: string; why: string }): Cell => ({ text: l.value, title: l.why, ...(l.value === 'good' ? {} : { tone: 'down' as const }) })
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, source: `domain lights (${statusSource})`,
      lead: `${ds.length - notGood.length} good, ${notGood.length} not good`,
      rows: ds.map(d => [{ text: d.id }, light({ value: d.overall, why: d.overall }), light(d.alive), light(d.interfaces), light(d.boundary), light(d.fresh)]),
      notes: notGood.map(d => `${d.id}: ${LIGHTS.filter(([k]) => d[k].value !== 'good').map(([k, label]) => `${label} ${d[k].value} — ${d[k].why}`).join('; ')}`),
      ...(got.s.stale ? { notes: ['The domain lights are older than three scan rounds.'] } : {}),
    }
    return { ...b, card: card({
      main: { value: `${ds.length - notGood.length} / ${ds.length}`, unit: 'domains good', tone: notGood.length ? 'waiting' : 'done', ...(notGood.length ? { aside: `${notGood.length} not good` } : {}) },
      say: notGood.length ? `${notGood.map(d => d.id).join(', ')} not good.` : 'Every domain is good.',
      exceptions: notGood.slice(0, 3).map(d => { const k = LIGHTS.find(([x]) => d[x].value !== 'good'); return { key: (d.overall === 'bad' ? 'idle' : 'waiting') as Mark, text: `${d.id}: ${d.overall}`, aside: k ? k[1] : '', ...(k ? { title: `${k[1]} — ${d[k[0]].why}` } : {}), href } }),
      zero: notGood.length === 0,
    }) }
  }

  if (id === 'map-agent-services') {
    const columns = ['Domain', 'MCP tools', 'Skills']
    const source = `MCP tools and skills by domain (${statusSource}, agent_services)`
    const got = statusOr(id, src, columns, source)
    if ('b' in got) return unread(id, got.b, now, 'in no domain', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
    const a = got.s.agent_services
    if (!a || !a.totals) return unread(id, { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: 'not measured: the status serves no agent_services', source }, now, 'in no domain', 'not-measured', 'the status serves no agent_services', href)
    const mcp = (n: number): Cell => (a.totals.mcp_measured ? { text: String(n) } : missCell('not-measured', 'agent_services: MCP tools not measured'))
    const sk = (n: number, names: string[]): Cell => (a.totals.skills_measured ? { text: String(n), ...(names.length ? { title: names.join(', ') } : {}) } : missCell('not-measured', 'agent_services: skills not measured'))
    const rows = [
      ...a.domains.map(d => ({ n: d.mcp_tools, cells: [{ text: d.domain }, mcp(d.mcp_tools), sk(d.skills, d.skill_names)] as Cell[] })),
      { n: a.unassigned.mcp_tools, cells: [{ text: 'none (unassigned)', tone: 'down' as const, title: [...a.unassigned.mcp_tool_names, ...a.unassigned.skill_names].join(', ') }, mcp(a.unassigned.mcp_tools), sk(a.unassigned.skills, a.unassigned.skill_names)] as Cell[] },
    ].sort((x, y) => y.n - x.n).map(r => r.cells)
    const b: Block = {
      id, title: BLOCK_NAME.get(id) ?? id, columns, rows, source,
      lead: `${a.totals.mcp_tools_live} MCP tools live, ${a.totals.mcp_tools_registered} in a domain's contract · ${a.totals.skills} skills on main · in no domain: ${a.unassigned.mcp_tools} MCP tools, ${a.unassigned.skills} skills`,
      notes: [...(a.rule ? [`Rule: ${a.rule}`] : []), ...(a.notes ?? [])],
    }
    const none = a.unassigned.mcp_tools + a.unassigned.skills
    return { ...b, card: card({
      main: { value: String(a.unassigned.mcp_tools), unit: `MCP tools · ${a.unassigned.skills} skills in no domain`, tone: none ? 'waiting' : 'done' },
      say: none ? `${a.unassigned.mcp_tools} of ${a.totals.mcp_tools_live} live MCP tools and ${a.unassigned.skills} of ${a.totals.skills} skills belong to no domain.` : 'Every MCP tool and skill belongs to a domain.',
      exceptions: [...a.domains].sort((x, y) => y.mcp_tools - x.mcp_tools).slice(0, 3).map(d => ({ key: 'grey-2' as const, text: d.domain, aside: `${plural(d.mcp_tools, 'MCP tool')} · ${plural(d.skills, 'skill')}`, href })),
      state: none ? 'watch' : 'clear',
      ...(a.totals.mcp_measured && a.totals.skills_measured ? {} : { notMeasured: [!a.totals.mcp_measured ? 'MCP tools' : '', !a.totals.skills_measured ? 'skills' : ''].filter(x => x) }),
    }) }
  }

  if (id === 'map-checks') {
    const columns = ['Class', 'Registered', 'Live', 'Not registered', 'Not live', 'Problems']
    const got = statusOr(id, src, columns, `classes against the running system (${statusSource}, checks)`)
    if ('b' in got) return unread(id, got.b, now, 'classes differ', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
    const cs = got.s.checks ?? []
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
        ? [{ text: c.class, ...(c.note ? { title: c.note } : {}) }, { text: String(c.registered) }, { text: String(c.live) }, listCell(c.not_registered), listCell(c.not_live, c.note), listCell(probs(c))]
        : [{ text: c.class }, missCell('not-measured', c.note ?? `${c.class} not measured`), muted('–'), muted('–'), muted('–'), muted('–')]),
      ...(cs.length ? {} : { empty: 'not measured: the status compares no class' }),
    }
    const what = (c: ClassCheck) => [c.not_registered.length ? `${c.not_registered.length} not registered` : '', c.not_live.length ? `${c.not_live.length} not live` : '', probs(c).length ? plural(probs(c).length, 'problem') : ''].filter(x => x).join(' · ')
    return { ...b, card: card({
      main: { value: String(diff.length), unit: `of ${cs.length} classes differ`, tone: diff.length ? 'waiting' : 'done' },
      say: diff.length ? 'Running off the map, on the map but not live, or a problem.' : 'Every class matches the running system.',
      exceptions: diff.slice(0, 4).map(c => ({ key: 'waiting' as const, text: c.class, aside: what(c), ...(c.note ? { title: c.note } : {}), href })),
      zero: diff.length === 0,
    }) }
  }

  // map-inventory
  const columns = ['Place', 'Total', 'On map', 'Off map', 'Gap', 'Stale rows']
  const source = `each place's coverage (${statusSource}, inventory)`
  const got = statusOr(id, src, columns, source)
  if ('b' in got) return unread(id, got.b, now, 'places with a gap', kindOf(src.mapStatus, got.b.empty!), got.b.empty!, href)
  const inv = got.s.inventory ?? []
  if (!inv.length) return unread(id, { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: 'not measured: the status serves no inventory', source }, now, 'places with a gap', 'not-measured', 'the status serves no inventory', href)
  const gaps = inv.filter(x => x.measured && x.gap !== 0)
  const stale = inv.filter(x => x.measured && (x.stale_rows ?? 0) > 0)
  const b: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns, source,
    lead: `${inv.length} places · ${gaps.length} with a gap · ${stale.length} with stale rows`,
    rows: inv.map(x => x.measured
      ? [{ text: x.repo, ...(x.whole ? { title: 'kept as one entry on purpose' } : {}) }, { text: String(x.total) }, { text: String(x.on_map) }, { text: String(x.off_map) }, { text: String(x.gap), ...(x.gap ? { tone: 'down' as const, title: 'not 0: the scan misses or double-counts something' } : {}) }, { text: String(x.stale_rows ?? 0), ...((x.stale_rows ?? 0) ? { tone: 'down' as const } : {}) }]
      : [{ text: x.repo }, missCell('not-measured', `${x.repo} not measured`), muted('–'), muted('–'), muted('–'), muted('–')]),
  }
  return { ...b, card: card({
    main: { value: String(gaps.length), unit: `of ${inv.length} places with a gap`, tone: gaps.length ? 'idle' : 'done', ...(stale.length ? { aside: `${plural(stale.length, 'place')} with stale rows` } : {}) },
    say: gaps.length ? `${gaps.map(x => x.repo).join(', ')}: the scan misses or double-counts files.` : 'Every place adds up: total = on map + off map.',
    exceptions: [...gaps.map(x => ({ key: 'idle' as const, text: x.repo, aside: `gap ${x.gap}`, href })), ...stale.map(x => ({ key: 'waiting' as const, text: x.repo, aside: plural(x.stale_rows ?? 0, 'stale row'), href }))].slice(0, 3),
    zero: gaps.length === 0 && stale.length === 0,
  }) }
}

/** The map blocks (Brief spec 3b). */
export const MAP = blockModule({ ids: MAP_BLOCKS, readings: MAP_READINGS, build: mapBlock, card: true })
