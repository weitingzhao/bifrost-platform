import { type Block, type BlockFigure, type Cell, type Read, muted } from './briefCells'
import { defineBlocks } from './blockRegistry'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import type { LedgerLines, LedgerLinesRow } from './linesBlocks'
import { addressOf } from './engineReads'

/** The registered blocks this module draws (console/ui-blocks.json). */
export const CAPABILITY_BLOCKS = defineBlocks('line-capabilities')
export type CapabilityBlockId = (typeof CAPABILITY_BLOCKS)[number]

/*
 * line-capabilities: what each line opens to others, all lines or one (line=<seat id>): its domains' routes, MCP tools,
 * actions with their tier, events and storage, as the domain contracts of the map write them (config/domain-ownership.json),
 * grouped by the owner seats that sit those domains. The map works it all out (GET /api/v1/catalog/capabilities): the
 * grouping, the counts, the probes and what is off the map. Two kinds of probe, both only marking (LAW-17 six):
 * unused routes (no call in the window; null when the calls were not read: unknown, not none) and the MCP naming
 * findings as the MCP line judges them once (mcp/platform/naming.json, the naming section of tools.json), each with
 * its probe: verb, get_collection, list_single, noun_route, duplicate (kind across_slices or slice_of_full, both a
 * problem since naming v2: one tool, one server; home is the server it stays on).
 * The block picks and lays out; it counts nothing of its own (widget contract 5, ZONE-2): a number the map does not
 * serve is said not served.
 * Task: the SDK visibility plan 2026-12-07 §2.1 (owner_said 1b2960fe, b38b05bc).
 */

/** blocks: the registered blocks whose reads name the route (scan.py's route_key); [] none, null the registry not read. */
export type CapRoute = { domain: string; method: string; path: string; handler?: string; consumers?: string[]; calls: number | null; calls_measured: boolean; blocks?: string[] | null }
/** live: an MCP server registered the tool at the scanned commit. */
export type CapTool = { domain: string; name: string; servers?: string[]; routes?: string[]; live?: boolean }
export type CapAction = { domain: string; id: string; tier?: string; route?: string }
export type CapEvent = { domain: string; type: string; guarantee?: string; consumers?: string[] }
export type CapStorage = { domain: string; table: string; owner?: string }
/** One MCP naming finding, as tools.json's naming section writes it. */
export type CapFinding = { probe: string; tool: string; why: string; kind?: string; servers?: string[]; home?: string }
export type CapProbes = {
  /** null: the calls were not read. */
  unused_routes: string[] | null
  /** null: tools.json had no naming section. */
  mcp?: CapFinding[] | null
}
/** flagged: what the probes marked on the line; tiers: its actions by tier. Absent: the map does not serve it yet. */
/** get_routes_no_block: contract GET routes no registered block reads (scan.py routes_no_block); null: registry not read. */
export type CapCounts = { routes: number; tools: number; actions: number; events: number; storage: number; blocks?: number; flagged?: number; tiers?: Record<string, number>; get_routes_no_block?: number | null }
export type CapLine = {
  seat: string
  /** The seat's identity card as charters/cards/<seat>.yaml writes it; null: no card (0-2-catalog m_01M9BYEW). */
  card?: { for_business?: string | null; serves?: string | null } | null
  title?: string
  /** The seat that keeps this one, when no session sits it (a placeholder, seats.yaml session null with a liaison):
   *  its goal and score are its keeper's to have, not a gap of its own. */
  kept_by?: string | null
  domains: string[]
  /** Each of its domains another seat also sits, with those seats. */
  shared?: Record<string, string[]>
  /** The parts of a domain it holds when several lines share it, a domain it does not sit among them. */
  slices?: { domain: string }[]
  routes?: CapRoute[]
  tools?: CapTool[]
  actions?: CapAction[]
  events?: CapEvent[]
  storage?: CapStorage[]
  /** The #brief blocks the line owns (the UI block registry's line field). */
  blocks?: string[]
  counts: CapCounts
  probes?: CapProbes
  /** What this line's contracts claim that the code does not have, as the map counts it. */
  gaps?: { claimed_absent?: { tools?: CapOff; routes?: CapOff } }
}
export type CapOff = { measured: boolean; count: number; names?: string[]; note?: string }
/** The three gaps between the map and the code (Owner 2026-12-07: the top of line-capabilities), each as the map counts
 *  it: in the code with no claim (unclaimed), claimed with nothing in the code (claimed_absent), MCP tools that call no
 *  route (no_route). */
export type CapGaps = { unclaimed?: { tools?: CapOff; routes?: CapOff }; claimed_absent?: { tools?: CapOff; routes?: CapOff }; no_route?: CapOff; no_route_kept?: { tool: string; why?: string }[] | null }
/** The parts of GET /api/v1/catalog/capabilities this block reads. */
export type Capabilities = {
  at?: string
  commit?: string
  measured?: boolean
  note?: string
  calls_window_hours?: number
  calls_measured?: boolean
  calls_unmeasured?: string
  /** When the calls were counted; calls_stale set: this round's count failed and they are that earlier round's (m_01M9E28C). */
  calls_at?: string | null
  calls_stale?: string | boolean | null
  rules?: Record<string, string>
  lines: CapLine[]
  /** Over every line; a domain two lines sit counts once. Absent: not served yet. */
  totals?: Omit<CapCounts, 'tiers'> & { lines: number }
  domains_without_line?: string[]
  off_map?: { tools?: CapOff; routes?: CapOff; files?: CapOff }
  /** URL prefixes whose routes several domains own, with each domain's count: a path that does not say its owner. */
  prefix_spread?: { prefix: string; domains: Record<string, number> }[] | null
  /** MCP servers the naming judge did not judge (tools.json naming.outside). */
  /** As the map serves it ({server, why}); a bare name is read too. */
  naming_outside?: (string | { server: string; why?: string })[]
  /** Tool names the naming judge could not judge, per probe (tools.json naming.unjudged; noun_route: no route, no noun). */
  naming_unjudged?: Record<string, string[] | number> | null
  /** Findings the MCP line keeps on purpose, each with why it is one and why it stays (tools.json naming.kept, m_01M9A8NH1P0E). */
  naming_kept?: { probe: string; tool: string; why?: string; reason: string }[] | null
  naming_measured?: boolean
  /** The MCP naming findings on tools no line's contract names: off the map, counted by the map. null: no naming section. */
  mcp_unplaced?: { count: number; findings: CapFinding[] } | null
  gaps?: CapGaps
  /** The ideal the map and this block aim at, one number each (0-2-catalog m_01M9BPQX): value now, target, the best the
   *  map has seen (only ever moving toward target, kept by the map's scans), so a value worse than best is a step back.
   *  Record only: it gates nothing. */
  standard?: CapStandard[] | null
  /** Each domain's own account (LAW-10): what it is, how many tasks it lists, whether it keeps a self-description file,
   *  and the seats that sit it, sorted (m_01M9BYEW). null: the map built no domain pages this round. */
  domains?: CapDomain[] | null
  /** Each domain's SQL on a table another domain owns, with the packages that read and write it; null: not read. */
  table_uses?: { domain: string; table: string; owner: string; reads?: string[] | null; writes?: string[] | null }[] | null
}
export type CapDomain = { id: string; name?: string; about?: string | null; tasks_count?: number | null; self?: boolean; lines?: string[]; /** Whether it is cut as planned, test by test, as the map judges it: met null is not measured, na is nothing there to judge, gap says what is short. */ tests?: CapTest[] | null }
export type CapTest = { key: string; met: boolean | null; na: boolean; gap: string }
export type CapStandard = { id: string; title: string; value: number | null; target: number; best?: number | null; best_at?: string | null; measured: boolean; why?: string; /** Each time its value changed, oldest first (m_01M9E0CG); null: it has not; absent: the map keeps none yet. */ steps?: { at: string; from: number; to: number; commit?: string }[] | null; /** How many were checked this read, and of what (0-2-catalog m_01M9BXXW); null when not measured. */ of?: number | null; of_what?: string | null }

export const CAPABILITIES_PATH = addressOf({ group: 'catalog', name: 'capabilities', params: {} })
const NOT_SERVED = 'not served'

/** The map's answer, the platform's or the engine's ({data: …}). */
export function capabilitiesOf(body: unknown): Capabilities {
  const o = body as (Capabilities & { data?: Capabilities }) | null
  const c = o && Array.isArray(o.lines) ? o : o?.data
  if (!c || !Array.isArray(c.lines)) throw new Error('capabilities: the answer has no lines')
  return c
}

/** Who imports whom between the domains above the base (GET /api/v1/catalog/status, references): production and test
 *  imports, events, how many the contracts register; wrong_way, an import against the layers. references null: the
 *  domain graph was not measured. references_to_base: imports of the base, which ask no contract. */
export type CapReference = { kind: string; from: string; to: string; imports: number; prod_imports: number; test_imports: number; events: number; registered: number; unregistered: number; wrong_way: boolean; unregistered_pairs?: string[] }
export type CapRefs = { references: CapReference[] | null; references_to_base?: number }
export const CAP_REFS_PATH = '/api/v1/catalog/status?parts=references,references_to_base'
export function capRefsOf(body: unknown): CapRefs {
  const o = body as Partial<CapRefs> | null
  if (!o || typeof o !== 'object' || !('references' in o)) throw new Error('domain references: the answer has no references')
  return { references: o.references ?? null, ...(o.references_to_base != null ? { references_to_base: o.references_to_base } : {}) }
}

/** Each domain's shape as the map reads and judges it (GET /catalog/status?parts=shape, 0-2-catalog 38e16280d): size,
 *  production imports inside / to another domain / to the base, cohesion in/(in+out), and the map's verdict with the
 *  numbers it read. The verdict and its rules are the map line's (judging structure is 0-2-catalog's); this block shows
 *  them and computes none. */
export type CapShapeDomain = { id: string; packages: number; package_share?: number; tables?: number; routes?: number; workloads?: number | null; lines_of_code?: number | null; imports_in?: number; imports_out?: number; imports_base?: number; cohesion?: number | null; verdict?: 'ok' | 'big' | 'small' | 'loose' | string; why?: string; /** Each time its size or verdict changed, oldest first, package_share in percent (m_01M9E0CG); null: it has not; absent: the map keeps none yet. */ steps?: { at: string; from: CapSize; to: CapSize; commit?: string }[] | null }
export type CapSize = { packages: number; package_share?: number; verdict?: string }
export type CapShape = { measured: boolean; why?: string; packages?: number; rules?: string[]; domains: CapShapeDomain[] }
/** Its own read, apart from the references: a platform without the shape part answers 400, and only the shape goes. */
export const CAP_SHAPE_PATH = '/api/v1/catalog/status?parts=shape'
export function capShapeOf(body: unknown): CapShape {
  const o = (body as { shape?: Partial<CapShape> } | null)?.shape
  if (!o || typeof o !== 'object') throw new Error('domain shape: the answer has no shape')
  return { measured: o.measured !== false, ...(o.why ? { why: o.why } : {}), ...(o.packages != null ? { packages: o.packages } : {}), rules: o.rules ?? [], domains: o.domains ?? [] }
}

/** The blocks inside a domain that stays one domain (the payload's applications), as the map counts them (GET
 *  /catalog/status?parts=parts, m_01M9E04X): null files or workloads were not measured; inside false, a repository
 *  counted whole and not read inside; id '' holds what is in no part. */
export type CapPart = { domain: string; id: string; name: string; seat?: string; files: number | null; inside: boolean; workloads: number | null; repositories?: { repo: string }[] }
/** Its own read: a platform without it answers 400, and only these rows go. */
export const CAP_PARTS_PATH = '/api/v1/catalog/status?parts=parts'
export function capPartsOf(body: unknown): CapPart[] {
  const o = (body as { parts?: unknown } | null)?.parts
  if (!Array.isArray(o)) throw new Error('domain parts: the answer has no parts')
  return o as CapPart[]
}

/** A finding's mark in a few words. */
const PROBE_WORD: Record<string, string> = {
  verb: 'naming: verb', get_collection: 'get_ of many', list_single: 'list_ of one', noun_route: 'noun not its route',
  duplicate: 'on several servers',
}
const findingWord = (f: CapFinding) => (f.probe === 'duplicate' && f.kind === 'slice_of_full' ? 'also in its slice' : PROBE_WORD[f.probe] ?? f.probe)
const findingAside = (f: CapFinding) =>
  `${f.servers?.length ? `${f.why} (${f.servers.join(', ')})` : f.why}${f.home ? `; stays on ${f.home}` : ''}`
const serverName = (o: string | { server: string }) => (typeof o === 'string' ? o : o.server)
/** The kept findings on these lines' tools (all of them for every line). */
const keptOn = (c: Capabilities, ls?: CapLine[]) => {
  const names = ls ? new Set(ls.flatMap(l => (l.tools ?? []).map(t => t.name))) : null
  return (c.naming_kept ?? []).filter(k => !names || names.has(k.tool))
}

const unjudgedText = (u: Capabilities['naming_unjudged']) =>
  Object.entries(u ?? {}).map(([probe, v]) => `${probe} ${Array.isArray(v) ? v.length : v}`).join(', ')

const flaggedText = (l: CapLine) => (l.counts.flagged == null ? NOT_SERVED : String(l.counts.flagged))

/** Which marks a line carries, in words (how many is the map's flagged, never counted here). */
function flagsText(l: CapLine): string {
  const p = l.probes
  const words: string[] = []
  if (p?.unused_routes === null) words.push('unused not measured')
  else if (p?.unused_routes?.length) words.push('unused')
  for (const f of p?.mcp ?? []) if (!words.includes(findingWord(f))) words.push(findingWord(f))
  return words.length ? words.join(' · ') : '–'
}

/** The line's marks, one each: what is marked and why. */
function marksOf(l: CapLine): { text: string; aside: string }[] {
  const p = l.probes
  return [
    ...(p?.unused_routes ?? []).map(r => ({ text: r, aside: 'no calls in the window' })),
    ...(p?.mcp ?? []).map(f => ({ text: f.tool, aside: `${findingWord(f)}: ${findingAside(f)}` })),
  ]
}

const offText = (o: CapOff | undefined, what: string) => (!o ? `${what} ${NOT_SERVED}` : !o.measured ? `${what} not measured${o.note ? ` (${o.note})` : ''}` : `${o.count} ${what}`)
/** What the map has not registered: tools and routes no contract names, files no row covers (not on the map is not absent). */
const offMapLine = (c: Capabilities) => `Off the map: ${offText(c.off_map?.tools, 'MCP tools')} · ${offText(c.off_map?.routes, 'routes')} · ${offText(c.off_map?.files, 'files')}${c.mcp_unplaced ? ` · ${c.mcp_unplaced.count} MCP name findings on no line` : c.mcp_unplaced === undefined ? ` · MCP name findings on no line ${NOT_SERVED}` : ''}${c.naming_outside?.length ? ` · names not judged on ${c.naming_outside.map(serverName).join(', ')}` : ''}${unjudgedText(c.naming_unjudged) ? ` · tool names that cannot be judged: ${unjudgedText(c.naming_unjudged)}` : ''}. What is off the map is not seen here: nothing flagged does not mean nothing wrong.`

// An area or the by-domain view is the block's own range (scope=), not a line: the head and Home read line= as a seat.
const lineHref = (seat: string) => `#brief?b=line-capabilities&${seat === BY_DOMAIN || seat.startsWith(AREA) ? 'scope' : 'line'}=${encodeURIComponent(seat)}`
const BASE_SOURCE = `the map (GET ${CAPABILITIES_PATH}): each owner seat's domains' contracts in config/domain-ownership.json; route calls from the platform's request counts; MCP naming findings from tools.json's naming section (mcp/platform/naming.json); what is off the map from the map's scans`

/** line-capabilities, either face: the table (XL, as=page, as=text) and its card (S). */
export function lineCapabilitiesBlock(read: Read<Capabilities> | undefined, line: string | null, now = Date.now(), refs?: Read<CapRefs>): Block {
  const base = {
    id: 'line-capabilities' as const,
    wholeInText: true as const,
    title: line ? `What ${line} opens` : 'What each line opens',
    source: BASE_SOURCE,
  }
  const columns = line ? LINE_COLUMNS : LINES_COLUMNS
  if (!read || !read.ok) {
    const why = !read ? 'not read' : `capabilities not read: ${read.reason}`
    return { ...base, columns, rows: [], empty: why, card: unmeasuredCard(line, why, now) }
  }
  const c = read.data
  if (line === BY_DOMAIN) {
    const t = domainsTable(c, refs)
    return { ...base, title: 'What each domain opens, and who uses whom', columns: DOMAINS_COLUMNS, cols: DOMAINS_COLS, ...t, notes: [...(t.notes ?? []), ...gapNotes(c)], figures: [...domainFigures(c, refs), ...gapFigures(c).filter(f => f.group === 'Gaps')], filters: lineFilters(c, line), wide: true, foldNotes: true, card: allLinesCard(c, now) }
  }
  let area = areaOf(line)
  if (area != null) {
    // One area: its lines only, the figures summed over them; the gaps stay the whole system's (the map counts no area).
    const mine = c.lines.filter(l => nameOf(l).area.toLowerCase() === area)
    if (!mine.length) return { ...base, title: `What the ${area} lines open`, columns: LINES_COLUMNS, rows: [], empty: `no line on the map sits in ${area}`, notes: [offMapLine(c)], filters: lineFilters(c, line), card: unmeasuredCard(line, `no line in ${area}`, now) }
    const sub: Capabilities = { ...c, lines: mine }
    area = nameOf(mine[0]!).area
    const t = allLinesTable(sub)
    return { ...base, title: `What the ${area} lines open`, columns: LINES_COLUMNS, cols: LINES_COLS, ...t, lead: `${area}: ${areaMeaning(area)}. ${mine.length} lines, one row each; pick one for what it opens item by item. ${HOW_TO_READ}`, notes: [...gapNotes(c), ...(t.notes ?? [])], figures: gapFigures(c, undefined, { area, lines: mine }), filters: lineFilters(c, line), wide: true, foldNotes: true, card: allLinesCard(sub, now) }
  }
  if (line) {
    const l = c.lines.find(x => x.seat === line)
    if (!l) {
      const why = c.lines.length ? `${line} is not a line on the map (no owner seat of that id sits a domain)` : `the map has no lines yet${c.note ? ` (${c.note})` : ''}`
      return { ...base, columns, rows: [], empty: why, notes: [offMapLine(c)], filters: lineFilters(c, null), card: unmeasuredCard(line, why, now) }
    }
    const t = oneLineTable(l, c)
    const { area: a, name } = nameOf(l)
    return { ...base, title: `What ${name} opens`, columns, cols: LINE_COLS, ...t, lead: `${name} is one line (seat ${l.seat}) in ${a}; it owns ${l.domains.length ? `the domain${l.domains.length > 1 ? 's' : ''} ${l.domains.join(', ')}` : 'no domain'}. Below, everything that opens, by kind, with the domain each item belongs to.`, notes: [...gapNotes(c, l), ...(t.notes ?? [])], figures: gapFigures(c, l), filters: lineFilters(c, line), wide: true, foldNotes: true, card: oneLineCard(l, c, now) }
  }
  const t = allLinesTable(c)
  return { ...base, columns, cols: LINES_COLS, ...t, lead: t.lead ?? HOW_TO_READ, notes: [...gapNotes(c), ...(t.notes ?? [])], figures: gapFigures(c), filters: lineFilters(c, null), wide: true, foldNotes: true, card: allLinesCard(c, now) }
}

// ── The top: the totals, the gaps and the line switch (Owner 2026-12-07) ───────────────────────────────────────────
const ALL_HREF = '#brief?b=line-capabilities'
/** A count the map serves as a figure: the number, "not measured" with why on hover, or not served (never 0). */
function offFigure(label: string, o: CapOff | undefined, aside: string, group = 'Gaps'): BlockFigure {
  if (!o) return { group, label, value: '–', aside: `${NOT_SERVED} by the map`, tone: 'muted' }
  if (!o.measured) return { group, label, value: 'not measured', aside, tone: 'muted', ...(o.note ? { title: o.note } : {}) }
  return { group, label, value: String(o.count), aside, ...(o.count > 0 ? { tone: 'down' as const } : {}), ...(o.names?.length ? { title: o.names.join(', ') } : {}) }
}
const countFigure = (group: string, label: string, n: number | undefined, tone?: 'down'): BlockFigure =>
  n == null ? { group, label, value: '–', aside: NOT_SERVED, tone: 'muted' } : { group, label, value: String(n), ...(tone && n > 0 ? { tone } : {}) }

/** What a set of lines opens, each thing once: lines sharing a domain list the same route or tool each, so a sum of
 *  their counts counts it twice (18 rows summed 357 routes against the map's 275, 2026-12-08). unused: routes with no call
 *  in the window; naming: the MCP line's findings; calls: requests to those routes in the window. undefined: not served. */
type Scope = { routes?: number; tools?: number; actions?: number; events?: number; storage?: number; unused?: number; naming?: number; calls?: number }
function scopeOf(ls: CapLine[]): Scope {
  const distinct = (key: (l: CapLine) => string[] | undefined) => {
    const all = ls.map(key)
    return all.some(x => x == null) ? undefined : new Set(all.flat() as string[]).size
  }
  const list = <T,>(k: 'actions' | 'events' | 'storage') => (l: CapLine) => (l[k] as T[] | undefined)?.map(x => JSON.stringify(x))
  const one = ls.length === 1 ? ls[0]!.counts : null
  const routes = new Map<string, CapRoute>()
  for (const l of ls) for (const r of l.routes ?? []) routes.set(`${r.method} ${r.path}`, r)
  const callsKnown = ls.every(l => l.routes != null || l.counts.routes === 0) && [...routes.values()].every(r => r.calls_measured && r.calls != null)
  return {
    routes: one ? one.routes : distinct(l => l.routes?.map(r => `${r.method} ${r.path}`)),
    tools: one ? one.tools : distinct(l => l.tools?.map(t => t.name)),
    actions: one ? one.actions : distinct(list('actions')),
    events: one ? one.events : distinct(list('events')),
    storage: one ? one.storage : distinct(list('storage')),
    unused: distinct(l => (l.probes?.unused_routes == null ? undefined : l.probes.unused_routes)),
    naming: distinct(l => (l.probes?.mcp == null ? undefined : l.probes.mcp.map(f => `${f.probe} ${f.kind ?? ''} ${f.tool}`))),
    calls: callsKnown ? [...routes.values()].reduce((n, r) => n + (r.calls ?? 0), 0) : undefined,
  }
}
const num = (n: number | undefined) => (n == null ? '–' : String(n))
/** 1234567 → 1.2M, for a count of calls in a narrow cell; the exact number on hover. */
const shortNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : String(n))

function gapFigures(c: Capabilities, l?: CapLine, area?: { area: string; lines: CapLine[] }): BlockFigure[] {
  const g = c.gaps
  // Unclaimed is the map's off-map tools and routes, the same counts whichever field serves them.
  const unclaimed = g?.unclaimed ?? (c.off_map ? { tools: c.off_map.tools, routes: c.off_map.routes } : undefined)
  const mine = l?.gaps?.claimed_absent
  const t = c.totals
  // The scope's own figures: the map's totals for every line, each thing once for an area, the line's own counts.
  const ls = area?.lines ?? (l ? [l] : c.lines)
  const sc = scopeOf(ls)
  const group = area ? area.area : l ? 'This line' : 'Totals'
  const hours = c.calls_window_hours ?? 24
  const head = [
    ...(l ? [] : [countFigure(group, 'Lines', area ? ls.length : t?.lines)]),
    countFigure(group, 'API routes', area || l ? sc.routes : t?.routes),
    { ...countFigure(group, `Unused ${hours}h`, sc.unused), aside: 'API routes no one called' },
    { ...countFigure(group, `Calls ${hours}h`, sc.calls), ...(sc.calls != null ? { value: shortNum(sc.calls), title: String(sc.calls) } : {}) },
    countFigure(group, 'MCP tools', area || l ? sc.tools : t?.tools),
    { ...countFigure(group, 'Naming findings', sc.naming, 'down'), aside: 'MCP tool names to fix' },
    ...(c.naming_kept != null ? [{ ...countFigure(group, 'Names kept', keptOn(c, area || l ? ls : undefined).length), aside: 'a finding kept on purpose, each with its reason' }] : []),
    countFigure(group, 'Actions', area || l ? sc.actions : t?.actions),
  ]
  const routesAbsent = g?.claimed_absent?.routes
  const absentAside = `${routesAbsent && !routesAbsent.measured ? 'API routes not measured' : partText(routesAbsent, 'API routes')}${mine ? ` · ${l!.seat}: ${partText(mine.tools, 'MCP tools')}` : ''}`
  return [
    ...head,
    offFigure('MCP tools no line claims', unclaimed?.tools, `${ofAll(unclaimed?.tools, t?.tools, 'MCP tools')}in the code, in no contract`),
    offFigure('API routes no line claims', unclaimed?.routes, `${ofAll(unclaimed?.routes, t?.routes, 'API routes')}called by MCP tools, in no contract`),
    { ...offFigure('Claimed, not in the code', g?.claimed_absent?.tools, absentAside), ...(partWhy(routesAbsent) ? { title: partWhy(routesAbsent)! } : {}) },
    offFigure('MCP tools with no route', g?.no_route, 'registered, calling no route'),
  ]
}
/** "of N MCP tools · ": the gap's share of all there are, claimed plus unclaimed (both the map's counts); '' when either
 *  is not served, never a guess at the whole. */
const ofAll = (o: CapOff | undefined, claimed: number | undefined, what: string) => (o?.measured && claimed != null ? `of ${claimed + o.count} ${what} · ` : '')
/** One part of a gap as the map counts it: its number, "not measured", or not served. */
const partText = (o: CapOff | undefined, what: string) => (!o ? `${what} ${NOT_SERVED}` : !o.measured ? `${what} not measured` : `${o.count} ${what}`)
const partWhy = (o: CapOff | undefined) => (o && !o.measured && o.note ? o.note : undefined)

/** The names behind each gap, one note each, as the map lists them. */
function gapNotes(c: Capabilities, l?: CapLine): string[] {
  const g = c.gaps
  const named = (what: string, o: CapOff | undefined) => (o?.measured && o.names?.length ? [`${what}: ${o.names.join(', ')}.`] : [])
  return [
    ...named('Claimed, no MCP server registers it', g?.claimed_absent?.tools),
    ...named('Claimed, no handler in the code', g?.claimed_absent?.routes),
    ...(l ? [...named(`${l.seat} claims, no MCP server registers it`, l.gaps?.claimed_absent?.tools), ...named(`${l.seat} claims, no handler in the code`, l.gaps?.claimed_absent?.routes)] : []),
    ...named('MCP tools with no route', g?.no_route),
  ]
}

/** A line's name as people say it: its title's part after the area ("Base · Map 地图" → area Base, name "Map 地图"). */
const GROUP_ORDER = ['Base', 'Agent', 'SDK', 'Govern', 'UI', 'Lead']
function nameOf(l: CapLine): { area: string; name: string } {
  const t = l.title?.trim()
  const i = t ? t.indexOf(' · ') : -1
  return t && i > 0 ? { area: t.slice(0, i), name: t.slice(i + 3) } : { area: 'Other', name: t || l.seat }
}
/** What each area of the roster is for (seats.yaml titles "<Area> · <name>"); the page's own words, one line each. */
const AREA_MEANING: Record<string, string> = {
  Base: 'the platform the other lines stand on',
  Agent: "makes one line's work readable to agents and people",
  SDK: 'the MCP service agents call',
  Govern: 'the laws and their audit',
  UI: 'the console itself',
  Lead: 'coordination across lines',
  Other: 'no area in its title',
}
const areaMeaning = (area: string) => AREA_MEANING[area] ?? 'an area of the roster'
/** How the page reads, top down (Owner 2026-12-08: what a line, an area and a domain are was not said). */
const HOW_TO_READ = 'Read top down: area › line › domain › what it opens. A line is one owner seat (an agent team); it owns domains of the system map, and each domain opens API routes (HTTP), MCP tools (what agents call), actions (writes, by approval tier), events (on the bus) and storage (tables). An area only groups lines. Under API routes, how many no one called in the window; under MCP tools, the names the MCP line asks to fix.'

/** line=area-base picks an area, lower case as the address allows (briefSpec NAME; a seat id starts with its number);
 *  null when line names a seat or nothing. */
const AREA = 'area-'
const areaOf = (line: string | null) => (line?.startsWith(AREA) ? line.slice(AREA.length) : null)
const areaKey = (area: string) => `${AREA}${area.toLowerCase()}`
const areaRank = (a: string) => (GROUP_ORDER.indexOf(a) < 0 ? GROUP_ORDER.length : GROUP_ORDER.indexOf(a))
const byArea = (a: CapLine, b: CapLine) => areaRank(nameOf(a).area) - areaRank(nameOf(b).area) || nameOf(a).area.localeCompare(nameOf(b).area) || nameOf(a).name.localeCompare(nameOf(b).name)

/** All lines, then each line the map serves by its area and name, the seat id on hover. */
/** The scope: every line or one area, then the picked area's lines (the table lists every line, so the switch lists
 *  none until an area is picked: each line once on the page, Owner 2026-12-08 on what repeats). */
function lineFilters(c: Capabilities, line: string | null): NonNullable<Block['filters']> {
  const sorted = [...c.lines].sort(byArea)
  const areas = [...new Set(sorted.map(l => nameOf(l).area))]
  const picked = areaOf(line) ?? (() => { const l = c.lines.find(x => x.seat === line); return l ? nameOf(l).area.toLowerCase() : null })()
  const out: NonNullable<Block['filters']> = [
    { label: `All ${c.lines.length} lines`, href: ALL_HREF, on: line == null, group: 'Scope' },
    { label: 'By domain', href: lineHref(BY_DOMAIN), on: line === BY_DOMAIN, title: 'one row per domain: how big, how many lines own it', group: 'Scope' },
  ]
  for (const area of areas) {
    const n = sorted.filter(x => nameOf(x).area === area).length
    out.push({ label: `${area} · ${n}`, href: lineHref(areaKey(area)), on: line === areaKey(area), title: `${area}: ${areaMeaning(area)}`, group: 'Scope' })
  }
  if (picked != null) {
    for (const l of sorted.filter(x => nameOf(x).area.toLowerCase() === picked)) {
      out.push({ label: nameOf(l).name, href: lineHref(l.seat), on: l.seat === line, title: l.seat, group: nameOf(l).area })
    }
  }
  return out
}

/** A mark in a word or two, for the table (the whole wording stays in the line view and on hover). */
const SHORT: Record<string, string> = { verb: 'verb', get_collection: 'get_ plural', list_single: 'list_ single', noun_route: 'noun', duplicate: '2+ servers' }
const shortWord = (f: CapFinding) => (f.probe === 'duplicate' && f.kind === 'slice_of_full' ? 'slice' : SHORT[f.probe] ?? f.probe)
function namingKinds(l: CapLine): string[] {
  const out: string[] = []
  for (const f of l.probes?.mcp ?? []) if (!out.includes(shortWord(f))) out.push(shortWord(f))
  return out
}

// ── XL: every line, one row each ──────────────────────────────────────────────────────────────────────────────────────
const LINES_COLUMNS = ['Line', 'Domains', 'API routes', 'Calls', 'MCP tools', 'Actions', 'UI blocks', 'Events · Storage']
const HIDE = { hideNarrow: true }
// A phone keeps the line, its API routes, its MCP tools and what is flagged; the line view has the rest.
const LINES_COLS: Block['cols'] = [{ width: '24%', narrow: '40%', wrap: 'normal' }, { width: '18%', role: 'text', wrap: 'normal', ...HIDE }, { narrow: '30%' }, HIDE, { width: '18%', narrow: '30%' }, HIDE, HIDE, HIDE]

/** Most flagged first where the map counts them, then by seat. */
const byFlagged = (a: CapLine, b: CapLine) => (b.counts.flagged ?? 0) - (a.counts.flagged ?? 0) || a.seat.localeCompare(b.seat)

function allLinesTable(c: Capabilities): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes' | 'rules'> {
  const areas = [...new Set([...c.lines].sort(byArea).map(l => nameOf(l).area))]
  const rows: Cell[][] = areas.flatMap(area => {
    const ls = c.lines.filter(l => nameOf(l).area === area).sort(byFlagged)
    const sc = scopeOf(ls)
    // One area's head, its counts beside it (each thing once); a single area needs none (the page head says it).
    const head: Cell[][] = areas.length > 1 ? [[{ text: area, head: true, href: lineHref(areaKey(area)), sub: `${areaMeaning(area)} · ${ls.length} line${ls.length > 1 ? 's' : ''} · ${num(sc.routes)} API routes · ${num(sc.tools)} MCP tools` }]] : []
    return [...head, ...ls.map(l => lineRow(l, c))]
  })
  const t = c.totals
  return {
    rows,
    ...(rows.length ? {} : { empty: c.note ? `no line yet: ${c.note}` : 'no owner seat sits a domain on the map' }),
    ...(rows.length && !t ? { lead: `${c.lines.length} lines · totals ${NOT_SERVED}` } : {}),
    notes: commonNotes(c),
    rules: commonRules(c),
  }
}

/** One line's row: its name (seat beneath), domains, the five counts, what is flagged. */
function lineRow(l: CapLine, c: Capabilities): Cell[] {
  const { name } = nameOf(l)
  const sc = scopeOf([l])
  const hours = c.calls_window_hours ?? 24
  const naming = namingKinds(l)
  const shared = Object.values(l.shared ?? {}).flat()
  return [
    { text: name, href: lineHref(l.seat), sub: l.seat },
    { text: l.domains.join(', ') || '–', ...(shared.length ? { sub: `shared with ${new Set(shared).size}`, title: sharedNote(l)! } : {}) },
    // Unused is a fact of the window (a weekly route reads unused most days), so it sits under the count, not as a fault.
    { text: String(l.counts.routes), ...(sc.unused ? { sub: `${sc.unused} unused ${hours}h`, title: `no call in ${hours}h: ${l.probes!.unused_routes!.join(', ')}` } : l.probes?.unused_routes === null ? { sub: 'unused not measured' } : {}) },
    sc.calls == null ? muted('–', 'calls not read') : { text: shortNum(sc.calls), title: `${sc.calls} requests in ${hours}h` },
    { text: String(l.counts.tools), ...(naming.length ? { sub: `${sc.naming} naming: ${naming.length > 2 ? `${naming.slice(0, 2).join(' · ')} +${naming.length - 2}` : naming.join(' · ')}`, title: flagsText(l), tone: 'down' as const } : {}) },
    { text: String(l.counts.actions), ...(tierText(l) ? { sub: tierText(l)!, title: 'by approval tier: B runs at once, C and D become a card' } : {}) },
    // A line that answers people and agents through #brief blocks opens no route of its own: its blocks are what it opens.
    l.blocks == null ? muted('–', 'the map served no blocks') : { text: String(l.blocks.length), ...(l.blocks.length ? { title: l.blocks.join(', ') } : {}) },
    { text: `${l.counts.events} · ${l.counts.storage}` },
  ]
}

// ── XL: one domain a row (Owner 2026-12-08: does the domain design keep high cohesion, low coupling) ──────────────────
/** line=domains: the domains, not the lines (a seat id starts with its number). */
const BY_DOMAIN = 'domains'
const DOMAINS_COLUMNS = ['Domain', 'Lines', 'API routes', 'MCP tools', 'Uses', 'Used by']
const DOMAINS_COLS: Block['cols'] = [{ width: '12%', narrow: '30%' }, { width: '20%', role: 'text', wrap: 'normal', ...HIDE }, { width: '9%', narrow: '20%' }, { width: '9%', ...HIDE }, { width: '25%', narrow: '25%', role: 'text', wrap: 'normal' }, { width: '25%', narrow: '25%', role: 'text', wrap: 'normal' }]

/** The base: config/domain-ownership.json's default, the domain every other stands on (the map's ToBase edges). */
const BASE_DOMAIN = 'foundation'
/** The production imports between domains, each pair once (the map's references; test imports and events beside). */
const prodPairs = (r: CapRefs) => (r.references ?? []).filter(x => x.prod_imports > 0 || x.events > 0)
/** One side of a domain's links: each other domain with its production imports, the unregistered and wrong-way ones
 *  marked (a link no contract registers is a door the map does not know of). */
function linkCell(refs: Read<CapRefs> | undefined, d: string, side: 'from' | 'to'): Cell {
  if (!refs) return muted('–', 'domain references not read')
  if (!refs.ok) return muted('–', `domain references not read: ${refs.reason}`)
  if (refs.data.references == null) return muted('not measured', 'the map did not measure the domain graph this round')
  // The base is what every domain stands on: imports of it ask no contract, the map counts them apart.
  if (d === BASE_DOMAIN) {
    const n = refs.data.references_to_base
    return side === 'from' ? muted('the base', 'the domain every other stands on; its own imports are not counted between domains')
      : { text: `every domain${n == null ? '' : ` · ${n}`}`, title: `${n ?? 'an uncounted number of'} imports of the base, which ask no contract` }
  }
  const mine = prodPairs(refs.data).filter(x => x[side] === d).sort((a, b) => b.prod_imports - a.prod_imports)
  if (!mine.length) return muted('none', side === 'from' ? 'imports no other domain above the base' : 'no other domain imports it')
  const other = (x: CapReference) => (side === 'from' ? x.to : x.from)
  const bad = mine.filter(x => x.unregistered > 0 || x.wrong_way)
  const text = mine.map(x => `${other(x)}: ${[x.prod_imports ? `${x.prod_imports} imports` : '', x.events ? `${x.events} events` : ''].filter(Boolean).join(', ')}`).join(' · ')
  return {
    text,
    ...(bad.length ? { sub: bad.map(x => `${other(x)}: ${[x.unregistered ? `${x.unregistered} unregistered` : '', x.wrong_way ? 'wrong way' : ''].filter(Boolean).join(', ')}`).join(' · '), tone: 'down' as const } : {}),
    title: mine.map(x => `${x.from} → ${x.to}: ${x.prod_imports} production imports, ${x.test_imports} test, ${x.events} events; ${x.registered} registered, ${x.unregistered} not${x.wrong_way ? '; against the layers' : ''}${x.unregistered_pairs?.length ? ` (${x.unregistered_pairs.join('; ')})` : ''}`).join('\n'),
  }
}

/** Each shared prefix with its domains, most routes first: "/api/v1/agentrt (coordination 21 · approvals 16 …)". */
const prefixText = (c: Capabilities) => (c.prefix_spread ?? []).map(p => `${p.prefix} (${Object.entries(p.domains).sort((a, b) => b[1] - a[1]).map(([d, n]) => `${d} ${n}`).join(' · ')})`).join('; ')

/** The domain view's own figures: how many domains, how many shared, and the links between them. */
function domainFigures(c: Capabilities, refs: Read<CapRefs> | undefined): BlockFigure[] {
  const names = [...new Set(c.lines.flatMap(l => l.domains))]
  const shared = names.filter(d => c.lines.filter(l => l.domains.includes(d)).length > 1)
  const g = 'Domains'
  const head = [countFigure(g, 'Domains', names.length), { ...countFigure(g, 'Owned by 2+ lines', shared.length, 'down'), ...(shared.length ? { title: shared.join(', ') } : {}) }]
  const notRead = (label: string, why: string): BlockFigure => ({ group: 'Links', label, value: '–', aside: why, tone: 'muted' })
  if (!refs || !refs.ok || refs.data.references == null) {
    const why = !refs ? 'not read' : !refs.ok ? refs.reason : 'domain graph not measured'
    return [...head, notRead('Domain pairs', why), notRead('Unregistered imports', why)]
  }
  const pairs = prodPairs(refs.data)
  const unreg = pairs.reduce((n, x) => n + x.unregistered, 0)
  const wrong = pairs.filter(x => x.wrong_way)
  return [
    ...head,
    { group: 'Links', label: 'Domain pairs linked', value: String(pairs.length), aside: 'by production imports or events' },
    { group: 'Links', label: 'Unregistered imports', value: String(unreg), aside: 'no contract names them', ...(unreg ? { tone: 'down' as const } : {}) },
    { group: 'Links', label: 'Against the layers', value: String(wrong.length), aside: 'a lower domain importing a higher one', ...(wrong.length ? { tone: 'down' as const, title: wrong.map(x => `${x.from} → ${x.to}`).join(', ') } : {}) },
    { group: 'Links', label: 'Imports of the base', value: refs.data.references_to_base == null ? '–' : String(refs.data.references_to_base), aside: 'shared code every domain may use', tone: 'muted' },
    ...(c.prefix_spread != null ? [{ group: 'Links', label: 'URL prefixes on 2+ domains', value: String(c.prefix_spread.length), aside: 'a path that does not say its owner', ...(c.prefix_spread.length ? { tone: 'down' as const, title: prefixText(c) } : {}) }] : []),
  ]
}

/** Each domain once: what every line that owns it lists of it, each thing once, and the lines that own it with their
 *  part. A domain several lines own is one place several owners answer for: the table says so, it does not judge. */
function domainsTable(c: Capabilities, refs?: Read<CapRefs>): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes' | 'rules'> {
  const names = [...new Set(c.lines.flatMap(l => l.domains))]
  const of = (d: string) => c.lines.map(l => ({
    ...l,
    routes: l.routes?.filter(x => x.domain === d), tools: l.tools?.filter(x => x.domain === d), actions: l.actions?.filter(x => x.domain === d),
    events: l.events?.filter(x => x.domain === d), storage: l.storage?.filter(x => x.domain === d),
    probes: l.probes && { ...l.probes, unused_routes: null, mcp: null },
  })).filter(l => l.domains.includes(d))
  const rows = names.map(d => {
    const owners = of(d)
    const listed = (k: 'routes' | 'tools' | 'actions' | 'events' | 'storage') => (owners.every(o => o[k] != null) ? new Set(owners.flatMap(o => (o[k] as object[]).map(x => JSON.stringify(k === 'routes' ? [(x as CapRoute).method, (x as CapRoute).path] : x)))).size : undefined)
    const part = owners.map(o => `${nameOf(o).name} ${o.routes?.length ?? '–'}`).join(' · ')
    return { d, owners, n: listed('routes'), row: [
      { text: d },
      { text: owners.map(o => nameOf(o).name).join(', '), ...(owners.length > 1 ? { sub: `${owners.length} lines · routes ${part}`, tone: 'down' as const } : {}) },
      { text: num(listed('routes')), sub: `${num(listed('actions'))} actions · ${num(listed('events'))} events` },
      { text: num(listed('tools')) },
      linkCell(refs, d, 'from'),
      linkCell(refs, d, 'to'),
    ] as Cell[] }
  }).sort((a, b) => (b.n ?? 0) - (a.n ?? 0) || a.d.localeCompare(b.d))
  const shared = rows.filter(r => r.owners.length > 1)
  return {
    rows: rows.map(r => r.row),
    ...(rows.length ? {} : { empty: 'no line owns a domain on the map' }),
    lead: `${rows.length} domains, largest first. A domain is one part of the system map; a line owns one or more. Domains should talk only through what they register (API routes, MCP tools, events, a registered Go surface): Uses and Used by count the production imports between domains, and mark the ones no contract registers. ${shared.length ? `${shared.length} domain${shared.length > 1 ? 's are' : ' is'} owned by more than one line (${shared.map(r => `${r.d} ${r.owners.length}`).join(', ')}).` : 'Every domain has one owner.'}`,
    notes: [...(c.prefix_spread?.length ? [`URL prefixes on several domains: ${prefixText(c)}.`] : []), ...commonNotes(c)],
    rules: [`Links: GET ${CAP_REFS_PATH}, the map's import graph of the domains above the base (Go packages by domain-ownership.json paths); imports of the base ask no contract and are counted apart. A domain reading another's tables directly is not measured.`, ...commonRules(c)],
  }
}

// ── XL: one line, its rows by kind under a heading each ──────────────────────────────────────────────────────────────
const LINE_COLUMNS = ['Name', 'Domain', 'Detail', 'Flagged']
const LINE_COLS: Block['cols'] = [{ width: '38%', narrow: '55%', wrap: 'any' }, { width: '12%', role: 'text', wrap: 'keep', ...HIDE }, { role: 'text', wrap: 'normal' }, { width: '22%', narrow: '25%', role: 'text', wrap: 'normal' }]

function oneLineTable(l: CapLine, c: Capabilities): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes' | 'rules'> {
  const unusedKnown = l.probes?.unused_routes != null
  const unused = new Set(l.probes?.unused_routes ?? [])
  const findings = new Map<string, CapFinding[]>()
  for (const f of l.probes?.mcp ?? []) findings.set(f.tool, [...(findings.get(f.tool) ?? []), f])
  const flag = (marks: string[], title?: string): Cell => (marks.length ? { text: marks.join(' · '), tone: 'down', ...(title ? { title } : {}) } : muted('–'))
  const win = c.calls_window_hours ? `${c.calls_window_hours} h` : 'the window'
  const head = (text: string, n: number, sub?: string): Cell[] => [{ text, head: true, sub: `${n}${sub ? ` · ${sub}` : ''}` }]
  const section = (text: string, rows: Cell[][], sub?: string): Cell[][] => (rows.length ? [head(text, rows.length, sub), ...rows] : [])
  const routes = (l.routes ?? []).map(r => {
    const key = `${r.method} ${r.path}`
    const calls: Cell = !r.calls_measured || r.calls == null ? muted('calls not measured', c.calls_unmeasured ?? 'the platform\'s request counts were not read') : { text: `${r.calls} calls in ${win}` }
    const mark = unusedKnown ? flag(unused.has(key) ? ['unused'] : []) : muted('unused not measured', c.calls_unmeasured ?? 'calls not read')
    return [{ text: key, ...(r.handler ? { sub: r.handler } : {}) }, { text: r.domain }, { ...calls, ...(r.consumers?.length ? { sub: `used by ${r.consumers.join(', ')}` } : {}) }, mark]
  })
  const kept = new Map<string, NonNullable<Capabilities['naming_kept']>>()
  for (const k of keptOn(c, [l])) kept.set(k.tool, [...(kept.get(k.tool) ?? []), k])
  const tools = (l.tools ?? []).map(t => {
    const fs = findings.get(t.name) ?? []
    const ks = kept.get(t.name) ?? []
    const servers: Cell = t.live === false ? { text: 'no server registers it', tone: 'down' } : { text: t.servers?.join(', ') || '–' }
    const mark = flag(fs.map(shortWord), fs.map(f => `${findingWord(f)}: ${findingAside(f)}`).join('\n'))
    // A kept finding is not a mark to fix: its reason is in the cell's own text, so the agent's face carries it too.
    const keptText = ks.map(k => `kept ${k.probe}: ${k.reason}`).join(' · ')
    return [{ text: t.name }, { text: t.domain }, { ...servers, ...(t.routes?.length ? { sub: t.routes.join(', ') } : {}) }, ks.length ? { ...mark, text: fs.length ? `${mark.text} · ${keptText}` : keptText, tone: fs.length ? ('down' as const) : ('muted' as const) } : mark]
  })
  const actions = (l.actions ?? []).map(a => [{ text: a.id }, { text: a.domain }, { text: `tier ${a.tier ?? '?'}`, ...(a.route ? { sub: a.route } : {}) }, muted('–')])
  const events = (l.events ?? []).map(e => [{ text: e.type }, { text: e.domain }, { text: e.guarantee ?? '–', ...(e.consumers?.length ? { sub: `to ${e.consumers.join(', ')}` } : {}) }, muted('–')])
  const storage = (l.storage ?? []).map(s => [{ text: s.table }, { text: s.domain }, { text: s.owner ? `written by ${s.owner}` : '–' }, muted('–')])
  const unusedN = l.probes?.unused_routes?.length
  const rows: Cell[][] = [
    ...section('API routes', routes, unusedKnown && unusedN ? `${unusedN} unused` : undefined),
    ...section('MCP tools', tools, [l.probes?.mcp?.length ? `${new Set(l.probes.mcp.map(f => f.tool)).size} with name marks` : '', kept.size ? `${kept.size} kept with reasons` : ''].filter(Boolean).join(' · ') || undefined),
    ...section('Actions', actions, tierText(l) ?? undefined),
    ...section('Events', events),
    ...section('Storage', storage),
    ...section('UI blocks', (l.blocks ?? []).map(id => [{ text: id, href: `#brief?b=${id}` }, muted('–'), { text: 'block registry' }, muted('–')])),
  ]
  return {
    rows,
    ...(rows.length ? {} : { empty: `${l.seat}'s domains open nothing in their contracts` }),
    notes: [`Domains: ${l.domains.join(', ') || 'none'}.${sharedNote(l) ? ` ${sharedNote(l)}.` : ''}`, ...commonNotes(c)],
    rules: commonRules(c),
  }
}

const sharedNote = (l: CapLine): string | null => {
  const s = Object.entries(l.shared ?? {}).filter(([, seats]) => seats.length)
  return s.length ? `shared: ${s.map(([d, seats]) => `${d} also with ${seats.join(', ')}`).join('; ')}` : null
}
const tierText = (l: CapLine): string | null => {
  const t = Object.entries(l.counts.tiers ?? {}).filter(([, k]) => k > 0)
  return t.length ? t.sort(([a], [b]) => a.localeCompare(b)).map(([tier, k]) => `${tier} ${k}`).join(' · ') : null
}

function commonNotes(c: Capabilities): string[] {
  return [
    offMapLine(c),
    ...(c.domains_without_line?.length ? [`Domains no line sits: ${c.domains_without_line.join(', ')}.`] : []),
    ...(c.mcp_unplaced?.findings.length ? [`MCP name findings on no line: ${c.mcp_unplaced.findings.map(f => `${f.tool} (${findingWord(f)})`).join(', ')}.`] : []),
    ...(c.naming_measured === false ? ['MCP names not judged: tools.json has no naming section; no name mark is unknown, not none.'] : []),
    ...(c.calls_measured === false ? [`Route calls not measured: ${c.calls_unmeasured ?? 'no reason served'}; which routes are unused is unknown, not none.`] : []),
    ...(c.measured === false ? [`The map could not measure this round${c.note ? `: ${c.note}` : ''}.`] : []),
  ]
}

/** What reads the same on every read: how things are flagged and named, and the map's own rules. They go to the block's
 *  rules (one pointer line in the text face, whole on rules=1; sdk-widget-shell/I19); never a number this read shows. */
function commonRules(c: Capabilities): string[] {
  return [
    'Flagged marks and refuses nothing. Unused: a route with no call in the window. MCP names as the MCP line judges them: naming: verb, a name not starting with a listed verb; get_ of many, get_ before a plural noun; list_ of one, list_ before a singular one; noun not its route, no word after the verb names the domain object of its route; on several servers, one name on two or more slices or bridges; also in its slice, on the full server and its own slice. One tool stays on one server (its home); the others stop carrying it, it is not renamed.',
    ...Object.entries(c.rules ?? {}).map(([k, v]) => `Rule ${k}: ${v}`),
  ]
}

// ── S: the card ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** said: the line as people say it (its name, not its seat id); the seat stays the card's scope and address. */
function card(line: string | null, now: number, rest: Pick<CardSummary, 'main' | 'say' | 'state' | 'exceptions'> & Partial<CardSummary>, said?: string): CardSummary {
  return { id: 'line-capabilities', name: line ? `What ${said ?? line} opens` : 'What each line opens', scope: line ?? 'every line', at: new Date(now).toISOString(), every: '60 s', chart: null, href: line ? lineHref(line) : '#brief?b=line-capabilities', source: 'system', size: 's', ...rest }
}

function unmeasuredCard(line: string | null, why: string, now: number): CardSummary {
  return card(line, now, { main: { value: '–', unit: 'flagged' }, say: why, state: 'unmeasured', exceptions: [], notMeasured: [why] })
}

/** The flagged number when the map serves it; a card whose number is not served is unmeasured, its rows still listed. */
function flaggedMain(n: number | undefined): Pick<CardSummary, 'main' | 'state'> & { notMeasured?: string[] } {
  if (n == null) return { main: { value: '–', unit: 'flagged' }, state: 'unmeasured', notMeasured: [`flagged: ${NOT_SERVED} by the map`] }
  return { main: { value: String(n), unit: 'flagged', ...(n ? { tone: 'todo' as const } : {}) }, state: n ? 'watch' : 'clear' }
}

function allLinesCard(c: Capabilities, now: number): CardSummary {
  const t = c.totals
  const most = [...c.lines].filter(l => marksOf(l).length > 0).sort(byFlagged).slice(0, 3)
  const exceptions: CardException[] = most.map(l => ({ key: 'todo', text: l.seat, aside: flagsText(l), href: lineHref(l.seat) }))
  return card(null, now, {
    ...flaggedMain(t?.flagged),
    say: t ? `${t.lines} lines open ${t.routes} API routes, ${t.tools} MCP tools, ${t.actions} actions` : `${c.lines.length} lines; totals ${NOT_SERVED}`,
    exceptions,
    side: [offMapLine(c).split('. ')[0]!],
  })
}

function oneLineCard(l: CapLine, c: Capabilities, now: number): CardSummary {
  return card(l.seat, now, {
    ...flaggedMain(l.counts.flagged),
    say: `${l.counts.routes} API routes, ${l.counts.tools} MCP tools, ${l.counts.actions} actions in ${l.domains.join(', ') || 'no domain'}`,
    exceptions: marksOf(l).slice(0, 3).map(m => ({ key: 'todo', text: m.text, aside: m.aside, href: lineHref(l.seat) })),
    side: [offMapLine(c).split('. ')[0]!],
  }, nameOf(l).name)
}

// ── The Interface line every <line>-conclusion carries (conclusion format v1, ADDING-A-BLOCK.md) ─────────────────────
/** The line a line's conclusion card puts under its number: what the line opens and what the probes flagged, from the
 *  map's capabilities read of its seat, with where to look (line-capabilities). One wording for every line, so the
 *  conclusions read side by side (SDK capability alignment 2026-12-08). Never a 0 for a read that failed. */
export function interfaceLine(read: Read<Capabilities> | undefined, seat: string): { text: string; href: string } {
  const href = lineHref(seat)
  if (!read) return { text: 'Interface: not read', href }
  if (!read.ok) return { text: `Interface: not read (${read.reason})`, href }
  const l = read.data.lines.find(x => x.seat === seat)
  if (!l) return { text: `Interface: ${seat} is not a line on the map`, href }
  return { text: `Interface: ${l.counts.routes} routes · ${l.counts.tools} MCP tools · ${l.counts.actions} actions · ${flaggedText(l)} flagged`, href }
}

/** A line's capabilities (Brief spec 3b): scope= names the line, else line=. */
export const CAPABILITY = blockModule({ ids: CAPABILITY_BLOCKS, readings: noReadings(CAPABILITY_BLOCKS), build: (_id, spec, src) => lineCapabilitiesBlock(src.capabilities, spec.scope ?? spec.line, Date.now(), src.capRefs), card: true })

// ── The whole: the elephant in one page (owner_said 2026-12-08) ─────────────────────────────────────────────────────
// Every domain's own account (the map's domains[]), the lines that sit it, each line's card as written, and each
// line's goal and scorecard from the ledger's all-lines read (8-4-cadence's; a thin read is coming, m_01M9BYH8). Nothing
// here is written by this view: a blank is said as not written, and whose it is to write, never left empty.
const VERDICT_WORD: Record<string, string> = { big: 'too big', small: 'too small', loose: 'loose (most imports leave it)' }
/** A domain's size and cohesion cell: packages (share), cohesion with its imports; not read or not judged says so. */
export function shapeCell(shape: Read<CapShape> | undefined, x: CapShapeDomain | undefined): Cell {
  if (!shape) return muted('–', 'domain shape not read')
  if (!shape.ok) return muted('–', `domain shape not read: ${shape.reason}`)
  if (!shape.data.measured) return muted('not measured', shape.data.why ?? 'the map did not measure the shape this round')
  if (!x) return muted('–', 'the map gave no shape for this domain')
  const share = x.package_share != null ? ` (${Math.round(x.package_share * 100)}%)` : ''
  const coh = x.cohesion == null ? 'cohesion –' : `cohesion ${x.cohesion.toFixed(2)}`
  const bad = x.verdict && x.verdict !== 'ok'
  return {
    text: `${x.packages} pkg${x.packages === 1 ? '' : 's'}${share}`,
    sub: `${coh} · in ${x.imports_in ?? '–'} / out ${x.imports_out ?? '–'}${bad ? ` · ${VERDICT_WORD[x.verdict!] ?? x.verdict}` : ''}`,
    title: [`${x.tables ?? '–'} tables · ${x.workloads ?? '–'} workloads · ${x.imports_base ?? '–'} imports of the base`, x.lines_of_code == null ? 'lines of code not measured' : `${x.lines_of_code} lines of code`, ...(x.why ? [`verdict ${x.verdict}: ${x.why}`] : [])].join('\n'),
    ...(bad ? { tone: 'down' as const } : {}),
  }
}

export type WholeLedger = Read<LedgerLines> | undefined
type ScoredRow = LedgerLinesRow & { scorecard?: { met?: boolean | null }[] | null }
export const WHOLE_COLUMNS = ['Domain · what it is', 'Lines', 'For the business (their card)', 'Goal', 'Score']
export const WHOLE_COLS: Block['cols'] = [{ width: '26%', narrow: '45%', role: 'text', wrap: 'normal' }, { width: '12%', narrow: '25%', role: 'text', wrap: 'normal' }, { width: '30%', narrow: '30%', role: 'text', wrap: 'normal' }, { width: '22%', role: 'text', wrap: 'normal', ...HIDE }, { width: '10%', ...HIDE }]
export type WholeCounts = { domains: number; /** null: the map serves no domain pages yet. */ noAbout: string[] | null; shared: string[]; lines: number; /** Its lines that are a placeholder another line keeps. */ kept: number; /** null: the map serves no cards yet. */ noCard: string[] | null; noGoal: string[] | null; noScore: string[] | null; met: number; /** Standards whose met is not known yet (no reading, not judged). */ unknown: number; missed: number; scored: number }
/** The domains to draw: the map's pages; before it serves them, the domain ids its lines sit, each with what it is
 *  not served (undefined), so the lines, cards, goals and scores still show. */
function domainsOf(c: Capabilities): { list: CapDomain[]; served: boolean } | null {
  if (c.domains) return { list: c.domains, served: true }
  if (c.domains === null) return null
  const ids = [...new Set(c.lines.flatMap(l => l.domains))]
  return { list: ids.map(id => ({ id })), served: false }
}
const seatsIn = (c: Capabilities, d: CapDomain) => d.lines ?? c.lines.filter(l => l.domains.includes(d.id)).map(l => l.seat)
function ledgerRows(ledger: WholeLedger): Map<string, ScoredRow> | null {
  return ledger?.ok ? new Map(ledger.data.lines.map(r => [r.id, r as ScoredRow])) : null
}
/** The whole's counts for the card and the map's conclusion: what is not written yet, and how the lines score. */
export function wholeCounts(c: Capabilities, ledger: WholeLedger): WholeCounts | null {
  const ds = domainsOf(c)
  if (!ds) return null
  const led = ledgerRows(ledger)
  const seats = [...new Set(ds.list.flatMap(d => seatsIn(c, d)))]
  const bySeat = new Map(c.lines.map(l => [l.seat, l]))
  const own = seats.filter(s => !bySeat.get(s)?.kept_by)
  const rows = led ? seats.map(s => led.get(s)) : []
  return {
    domains: ds.list.length,
    noAbout: ds.served ? ds.list.filter(d => !d.about?.trim()).map(d => d.id) : null,
    shared: ds.list.filter(d => seatsIn(c, d).length > 1).map(d => d.id),
    lines: seats.length,
    kept: seats.length - own.length,
    noCard: seats.some(s => bySeat.get(s)?.card !== undefined) ? seats.filter(s => bySeat.get(s)?.card === null) : null,
    noGoal: led ? own.filter(s => !led.get(s)?.goal?.trim()) : null,
    noScore: led ? own.filter(s => !(led.get(s)?.scorecard ?? []).length) : null,
    met: rows.reduce((n, r) => n + (r?.scorecard ?? []).filter(x => x.met === true).length, 0),
    unknown: rows.reduce((n, r) => n + (r?.scorecard ?? []).filter(x => x.met == null).length, 0),
    missed: rows.reduce((n, r) => n + (r?.scorecard ?? []).filter(x => x.met === false).length, 0),
    scored: rows.reduce((n, r) => n + (r?.scorecard ?? []).length, 0),
  }
}
/** The domain's score in one short cell: its lines' standards met of all, what is not known yet beneath, and each
 *  line's own on hover; a line with no scorecard is named beneath (several lines' scores side by side read as noise). */
function scoreCell(seats: string[], led: Map<string, ScoredRow> | null, ledWhy: string, said: (s: string) => string, keptBy: (s: string) => string | null): Cell {
  if (!led) return { text: NOT_SERVED, tone: 'muted', title: ledWhy }
  if (!seats.length) return muted('–')
  const per = seats.map(s => ({ s, sc: led.get(s)?.scorecard ?? [] }))
  const all = per.flatMap(x => x.sc)
  const none = per.filter(x => !x.sc.length && !keptBy(x.s)).map(x => said(x.s))
  const unk = all.filter(x => x.met == null).length
  const met = all.filter(x => x.met === true).length
  if (!all.length) return none.length ? { text: 'no scorecard', tone: 'down' } : muted('–', per.map(x => keptBy(x.s)).join('; '))
  const sub = [unk ? `${unk} with no number yet` : '', none.length ? `no scorecard: ${none.join(', ')}` : ''].filter(x => x).join(' · ')
  return {
    text: `${met}/${all.length} met`,
    ...(sub ? { sub } : {}),
    // More than half of them with no number: whether the line does what it promised cannot be told.
    ...(none.length || unk * 2 > all.length ? { tone: 'down' as const } : {}),
    ...(per.length > 1 ? { title: per.map(x => `${said(x.s)}: ${x.sc.length ? `${x.sc.filter(y => y.met === true).length}/${x.sc.length} met` : keptBy(x.s) ?? 'no scorecard'}`).join('; ') } : {}),
  }
}
export function wholeTable(c: Capabilities, ledger?: WholeLedger, size: string[] = []): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes' | 'rules'> {
  const lead = 'The whole system on one page: every domain, what it says it is for, the lines that own it, what each line promises the business on its card, its goal and how it scores. Where something is not written, the cell says so and whose it is to write.'
  const rules = ['What a domain is comes from its own row in the map (about, tasks, a self-description file; LAW-10); a line\'s promise to the business from its card as written; goal and score from its ledger. This view writes none of them.']
  const n = wholeCounts(c, ledger)
  const ds = domainsOf(c)
  if (!ds || !n) return { rows: [], lead, empty: 'the map built no domain pages this round', notes: [], rules }
  const bySeat = new Map(c.lines.map(l => [l.seat, l]))
  const led = ledgerRows(ledger)
  const ledWhy = !ledger ? 'the ledger not read' : ledger.ok ? '' : `the ledger: ${ledger.reason}`
  const said = (s: string) => { const l = bySeat.get(s); return l ? nameOf(l).name : s }
  const keptBy = (s: string) => { const k = bySeat.get(s)?.kept_by; return k ? `kept by ${said(k)}` : null }
  const gaps = [
    n.noAbout ? `${n.noAbout.length} of ${n.domains} domains say nothing of what they are` : `what each domain is: ${NOT_SERVED} by the map yet`,
    `${n.shared.length} shared by 2+ lines`,
    n.noCard ? `${n.noCard.length} of ${n.lines} lines with no card` : `cards ${NOT_SERVED} by the map yet`,
    n.noGoal ? `${n.noGoal.length} with no goal` : `goals ${NOT_SERVED}`,
    n.noScore ? `${n.noScore.length} with no scorecard` : `scores ${NOT_SERVED}`,
    ...(n.noScore && n.unknown ? [`${n.unknown} of ${n.scored} standards with no number yet`] : []),
  ]
  const anyGap = (n.noAbout?.length ?? 0) || (n.noCard?.length ?? 0) || (n.noGoal?.length ?? 0) || (n.noScore?.length ?? 0) || (n.noScore ? n.unknown : 0)
  const head: Cell[] = [{ text: 'Not written yet', head: true, sub: gaps.join(' · '), ...(anyGap ? { tone: 'down' as const } : {}) }]
  const rows: Cell[][] = ds.list.map(d => {
    const seats = seatsIn(c, d)
    const ls = seats.map(s => bySeat.get(s)).filter((l): l is CapLine => !!l)
    const about = d.about?.trim()
    const card = (l: CapLine) => (l.card === null ? 'no card' : l.card?.for_business?.trim() || (l.card === undefined ? NOT_SERVED : 'not written'))
    const goal = (s: string) => (led ? led.get(s)?.goal?.trim() || keptBy(s) || 'no goal' : NOT_SERVED)
    const each = (f: (s: string) => string) => (seats.length > 1 ? seats.map(s => `${said(s)}: ${f(s)}`).join(' · ') : seats.length ? f(seats[0]!) : '–')
    const bad = (f: (s: string) => string, words: string[]) => seats.some(s => words.includes(f(s)))
    return [
      { text: d.id, href: '#brief?b=line-capabilities&scope=domains', ...(d.name ? { title: d.name } : {}), sub: about || (ds.served ? `what it is: not written (${seats.join(', ') || 'no line'} to write it)` : `what it is: ${NOT_SERVED} by the map yet`), ...(about ? {} : ds.served ? { tone: 'down' as const } : {}) },
      ls.length ? { text: ls.map(l => nameOf(l).name).join(', '), href: lineHref(ls[0]!.seat), title: seats.join(', '), ...(ls.length > 1 ? { sub: `${ls.length} lines share it` } : {}) } : { text: 'no line', tone: 'down' as const },
      { text: ls.length > 1 ? ls.map(l => `${nameOf(l).name}: ${card(l)}`).join(' · ') : ls.length ? card(ls[0]!) : '–', ...(ls.some(l => l.card === null || (l.card && !l.card.for_business?.trim())) ? { tone: 'down' as const } : ls.every(l => l.card === undefined) ? { tone: 'muted' as const } : {}) },
      { text: each(goal), ...(!led ? { tone: 'muted' as const, title: ledWhy } : bad(goal, ['no goal']) ? { tone: 'down' as const } : {}) },
      scoreCell(seats, led, ledWhy, said, keptBy),
    ]
  })
  return {
    rows: [...(size.length ? [[{ text: 'How much there is', head: true, sub: size.join(' · ') }] as Cell[]] : []), head, ...rows],
    lead,
    notes: [
      ...(n.noAbout?.length ? [`What it is, not written: ${n.noAbout.join(', ')}.`] : []),
      ...(ds.served ? [] : ['What each domain is and each line\'s card: not served by the map yet (0-2-catalog is adding capabilities.domains and lines[].card); the domains here are the ones the lines sit.']),
      ...(n.noCard?.length ? [`No card: ${n.noCard.join(', ')}.`] : []),
      ...(n.noGoal?.length ? [`No goal in the ledger: ${n.noGoal.join(', ')}.`] : []),
      ...(n.noScore?.length ? [`No scorecard: ${n.noScore.join(', ')}.`] : []),
      ...(ledWhy ? [`Goal and score: ${ledWhy}.`] : []),
    ],
    rules,
  }
}
