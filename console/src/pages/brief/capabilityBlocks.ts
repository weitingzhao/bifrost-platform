import { type Block, type Cell, type Read, muted } from './briefCells'
import { defineBlocks } from './blockRegistry'
import type { CardException, CardSummary } from './cards/cardTypes'

/** The registered blocks this module draws (console/ui-blocks.json). */
export const CAPABILITY_BLOCKS = defineBlocks('line-capabilities')
export type CapabilityBlockId = (typeof CAPABILITY_BLOCKS)[number]
export const isCapabilityBlock = (id: string): id is CapabilityBlockId => (CAPABILITY_BLOCKS as readonly string[]).includes(id)

/*
 * line-capabilities: what each line opens to others, all lines or one (line=<seat id>): its domains' routes, MCP tools,
 * actions with their tier, events and storage, as the domain contracts of the map write them (config/domain-ownership.json),
 * grouped by the owner seats that sit those domains. The map works it all out (GET /api/v1/catalog/capabilities): the
 * grouping, the counts, the probes and what is off the map. Two kinds of probe, both only marking (LAW-17 six):
 * unused routes (no call in the window; null when the calls were not read: unknown, not none) and the MCP naming
 * findings as the MCP line judges them once (mcp/platform/naming.json, the naming section of tools.json), each with
 * its probe: verb, get_collection, list_single, duplicate (kind across_slices or slice_of_full).
 * The block picks and lays out; it counts nothing of its own (widget contract 5, ZONE-2): a number the map does not
 * serve is said not served.
 * Task: the SDK visibility plan 2026-12-07 §2.1 (owner_said 1b2960fe, b38b05bc).
 */

export type CapRoute = { domain: string; method: string; path: string; handler?: string; consumers?: string[]; calls: number | null; calls_measured: boolean }
/** live: an MCP server registered the tool at the scanned commit. */
export type CapTool = { domain: string; name: string; servers?: string[]; routes?: string[]; live?: boolean }
export type CapAction = { domain: string; id: string; tier?: string; route?: string }
export type CapEvent = { domain: string; type: string; guarantee?: string; consumers?: string[] }
export type CapStorage = { domain: string; table: string; owner?: string }
/** One MCP naming finding, as tools.json's naming section writes it. */
export type CapFinding = { probe: string; tool: string; why: string; kind?: string; servers?: string[] }
export type CapProbes = {
  /** null: the calls were not read. */
  unused_routes: string[] | null
  /** null: tools.json had no naming section. */
  mcp?: CapFinding[] | null
}
/** flagged: what the probes marked on the line; tiers: its actions by tier. Absent: the map does not serve it yet. */
export type CapCounts = { routes: number; tools: number; actions: number; events: number; storage: number; flagged?: number; tiers?: Record<string, number> }
export type CapLine = {
  seat: string
  title?: string
  domains: string[]
  /** Each of its domains another seat also sits, with those seats. */
  shared?: Record<string, string[]>
  routes?: CapRoute[]
  tools?: CapTool[]
  actions?: CapAction[]
  events?: CapEvent[]
  storage?: CapStorage[]
  counts: CapCounts
  probes?: CapProbes
}
export type CapOff = { measured: boolean; count: number; names?: string[]; note?: string }
/** The parts of GET /api/v1/catalog/capabilities this block reads. */
export type Capabilities = {
  at?: string
  commit?: string
  measured?: boolean
  note?: string
  calls_window_hours?: number
  calls_measured?: boolean
  calls_unmeasured?: string
  rules?: Record<string, string>
  lines: CapLine[]
  /** Over every line; a domain two lines sit counts once. Absent: not served yet. */
  totals?: Omit<CapCounts, 'tiers'> & { lines: number }
  domains_without_line?: string[]
  off_map?: { tools?: CapOff; routes?: CapOff; files?: CapOff }
  /** MCP servers the naming judge did not judge (tools.json naming.outside). */
  naming_outside?: string[]
  naming_measured?: boolean
  /** The MCP naming findings on tools no line's contract names: off the map, counted by the map. null: no naming section. */
  mcp_unplaced?: { count: number; findings: CapFinding[] } | null
}

export const CAPABILITIES_PATH = '/api/v1/catalog/capabilities'
const NOT_SERVED = 'not served'

/** The map's answer, the platform's or the engine's ({data: …}). */
export function capabilitiesOf(body: unknown): Capabilities {
  const o = body as (Capabilities & { data?: Capabilities }) | null
  const c = o && Array.isArray(o.lines) ? o : o?.data
  if (!c || !Array.isArray(c.lines)) throw new Error('capabilities: the answer has no lines')
  return c
}

/** A finding's mark in a few words. */
const PROBE_WORD: Record<string, string> = {
  verb: 'naming: verb', get_collection: 'get_ of many', list_single: 'list_ of one', duplicate: 'on several servers',
}
const findingWord = (f: CapFinding) => (f.probe === 'duplicate' && f.kind === 'slice_of_full' ? 'also in its slice (hint)' : PROBE_WORD[f.probe] ?? f.probe)
const findingAside = (f: CapFinding) => (f.servers?.length ? `${f.why} (${f.servers.join(', ')})` : f.why)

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
const offMapLine = (c: Capabilities) => `Off the map: ${offText(c.off_map?.tools, 'MCP tools')} · ${offText(c.off_map?.routes, 'routes')} · ${offText(c.off_map?.files, 'files')}${c.mcp_unplaced ? ` · ${c.mcp_unplaced.count} MCP name findings on no line` : c.mcp_unplaced === undefined ? ` · MCP name findings on no line ${NOT_SERVED}` : ''}${c.naming_outside?.length ? ` · names not judged on ${c.naming_outside.join(', ')}` : ''}. What is off the map is not seen here: nothing flagged does not mean nothing wrong.`

const lineHref = (seat: string) => `#brief?b=line-capabilities&line=${encodeURIComponent(seat)}`
const BASE_SOURCE = `the map (GET ${CAPABILITIES_PATH}): each owner seat's domains' contracts in config/domain-ownership.json; route calls from the platform's request counts; MCP naming findings from tools.json's naming section (mcp/platform/naming.json); what is off the map from the map's scans`

/** line-capabilities, either face: the table (XL, as=page, as=text) and its card (S). */
export function lineCapabilitiesBlock(read: Read<Capabilities> | undefined, line: string | null, now = Date.now()): Block {
  const base = {
    id: 'line-capabilities' as const,
    title: line ? `What ${line} opens` : 'What each line opens',
    source: BASE_SOURCE,
  }
  const columns = line ? LINE_COLUMNS : LINES_COLUMNS
  if (!read || !read.ok) {
    const why = !read ? 'not read' : `capabilities not read: ${read.reason}`
    return { ...base, columns, rows: [], empty: why, card: unmeasuredCard(line, why, now) }
  }
  const c = read.data
  if (line) {
    const l = c.lines.find(x => x.seat === line)
    if (!l) {
      const why = c.lines.length ? `${line} is not a line on the map (no owner seat of that id sits a domain)` : `the map has no lines yet${c.note ? ` (${c.note})` : ''}`
      return { ...base, columns, rows: [], empty: why, notes: [offMapLine(c)], card: unmeasuredCard(line, why, now) }
    }
    return { ...base, columns, cols: LINE_COLS, ...oneLineTable(l, c), card: oneLineCard(l, c, now) }
  }
  return { ...base, columns, cols: LINES_COLS, ...allLinesTable(c), card: allLinesCard(c, now) }
}

// ── XL: every line, one row each ──────────────────────────────────────────────────────────────────────────────────────
const LINES_COLUMNS = ['Line', 'Domains', 'Routes', 'MCP tools', 'Actions', 'Events', 'Storage', 'Flagged']
const LINES_COLS: Block['cols'] = [{ width: '22%', wrap: 'word' }, { role: 'text', wrap: 'word' }, undefined, undefined, undefined, undefined, undefined, { role: 'text', wrap: 'word' }]

/** Most flagged first where the map counts them, then by seat. */
const byFlagged = (a: CapLine, b: CapLine) => (b.counts.flagged ?? 0) - (a.counts.flagged ?? 0) || a.seat.localeCompare(b.seat)

function allLinesTable(c: Capabilities): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes'> {
  const rows: Cell[][] = [...c.lines].sort(byFlagged).map(l => {
    const flags = flagsText(l)
    return [
      { text: l.seat, ...(l.title ? { sub: l.title } : {}) },
      { text: l.domains.join(', ') || '–', ...(sharedNote(l) ? { sub: sharedNote(l)! } : {}) },
      { text: String(l.counts.routes) },
      { text: String(l.counts.tools) },
      { text: String(l.counts.actions), ...(tierText(l) ? { sub: tierText(l)! } : {}) },
      { text: String(l.counts.events) },
      { text: String(l.counts.storage) },
      flags === '–' ? muted(l.counts.flagged == null ? NOT_SERVED : '0', 'no probe marked anything') : { text: flaggedText(l), sub: flags, ...(marksOf(l).length ? { tone: 'down' as const } : {}) },
    ]
  })
  const t = c.totals
  return {
    rows,
    ...(rows.length
      ? { lead: t ? `${t.lines} lines · ${t.routes} routes · ${t.tools} MCP tools · ${t.actions} actions · ${t.flagged ?? NOT_SERVED} flagged` : `${c.lines.length} lines · totals ${NOT_SERVED}` }
      : { empty: c.note ? `no line yet: ${c.note}` : 'no owner seat sits a domain on the map' }),
    notes: commonNotes(c),
  }
}

// ── XL: one line, one row per thing it opens ─────────────────────────────────────────────────────────────────────────
const LINE_COLUMNS = ['Kind', 'Name', 'Domain', 'Detail', 'Flagged']
const LINE_COLS: Block['cols'] = [{ width: '10%' }, { width: '34%', wrap: 'word' }, { width: '14%' }, { role: 'text', wrap: 'word' }, { role: 'text', wrap: 'word' }]

function oneLineTable(l: CapLine, c: Capabilities): Pick<Block, 'rows' | 'lead' | 'empty' | 'notes'> {
  const unusedKnown = l.probes?.unused_routes != null
  const unused = new Set(l.probes?.unused_routes ?? [])
  const findings = new Map<string, CapFinding[]>()
  for (const f of l.probes?.mcp ?? []) findings.set(f.tool, [...(findings.get(f.tool) ?? []), f])
  const flag = (marks: string[]): Cell => (marks.length ? { text: marks.join(' · '), tone: 'down' } : muted('–'))
  const win = c.calls_window_hours ? `${c.calls_window_hours} h` : 'the window'
  const rows: Cell[][] = [
    ...(l.routes ?? []).map(r => {
      const key = `${r.method} ${r.path}`
      const calls: Cell = !r.calls_measured || r.calls == null ? muted('calls not measured', c.calls_unmeasured ?? 'the platform\'s request counts were not read') : { text: `${r.calls} calls in ${win}` }
      const mark = unusedKnown ? flag(unused.has(key) ? ['unused'] : []) : muted('unused not measured', c.calls_unmeasured ?? 'calls not read')
      return [{ text: 'route' }, { text: key, ...(r.handler ? { sub: r.handler } : {}) }, { text: r.domain }, { ...calls, ...(r.consumers?.length ? { sub: `used by ${r.consumers.join(', ')}` } : {}) }, mark]
    }),
    ...(l.tools ?? []).map(t => {
      const marks = (findings.get(t.name) ?? []).map(f => `${findingWord(f)}: ${findingAside(f)}`)
      const servers: Cell = t.live === false ? { text: 'no server registers it', tone: 'down' } : { text: t.servers?.join(', ') || '–' }
      return [{ text: 'MCP tool' }, { text: t.name }, { text: t.domain }, { ...servers, ...(t.routes?.length ? { sub: t.routes.join(', ') } : {}) }, flag(marks)]
    }),
    ...(l.actions ?? []).map(a => [{ text: 'action' }, { text: a.id }, { text: a.domain }, { text: `tier ${a.tier ?? '?'}`, ...(a.route ? { sub: a.route } : {}) }, muted('–')]),
    ...(l.events ?? []).map(e => [{ text: 'event' }, { text: e.type }, { text: e.domain }, { text: e.guarantee ?? '–', ...(e.consumers?.length ? { sub: `to ${e.consumers.join(', ')}` } : {}) }, muted('–')]),
    ...(l.storage ?? []).map(s => [{ text: 'storage' }, { text: s.table }, { text: s.domain }, { text: s.owner ? `written by ${s.owner}` : '–' }, muted('–')]),
  ]
  const n = l.counts
  return {
    rows,
    ...(rows.length ? { lead: `${n.routes} routes · ${n.tools} MCP tools · ${n.actions} actions · ${n.events} events · ${n.storage} storage · ${flaggedText(l)} flagged` } : { empty: `${l.seat}'s domains open nothing in their contracts` }),
    notes: [`Domains: ${l.domains.join(', ') || 'none'}.${sharedNote(l) ? ` ${sharedNote(l)}.` : ''}`, ...commonNotes(c)],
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
    'Flagged marks and refuses nothing. Unused: a route with no call in the window. MCP names as the MCP line judges them: naming: verb, a name not starting with a listed verb; get_ of many, get_ before a plural noun; list_ of one, list_ before a singular one; on several servers, one name on two or more slices or bridges; also in its slice (hint), on the full server and its own slice.',
    ...Object.entries(c.rules ?? {}).map(([k, v]) => `Rule ${k}: ${v}`),
    ...(c.measured === false ? [`The map could not measure this round${c.note ? `: ${c.note}` : ''}.`] : []),
  ]
}

// ── S: the card ──────────────────────────────────────────────────────────────────────────────────────────────────────
function card(line: string | null, now: number, rest: Pick<CardSummary, 'main' | 'say' | 'state' | 'exceptions'> & Partial<CardSummary>): CardSummary {
  return { id: 'line-capabilities', name: line ? `What ${line} opens` : 'What each line opens', scope: line ?? 'every line', at: new Date(now).toISOString(), every: '60 s', chart: null, href: line ? lineHref(line) : '#brief?b=line-capabilities', source: 'system', size: 's', ...rest }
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
    say: t ? `${t.lines} lines open ${t.routes} routes, ${t.tools} MCP tools, ${t.actions} actions` : `${c.lines.length} lines; totals ${NOT_SERVED}`,
    exceptions,
    side: [offMapLine(c).split('. ')[0]!],
  })
}

function oneLineCard(l: CapLine, c: Capabilities, now: number): CardSummary {
  return card(l.seat, now, {
    ...flaggedMain(l.counts.flagged),
    say: `${l.counts.routes} routes, ${l.counts.tools} MCP tools, ${l.counts.actions} actions in ${l.domains.join(', ') || 'no domain'}`,
    exceptions: marksOf(l).slice(0, 3).map(m => ({ key: 'todo', text: m.text, aside: m.aside, href: lineHref(l.seat) })),
    side: [offMapLine(c).split('. ')[0]!],
  })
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
