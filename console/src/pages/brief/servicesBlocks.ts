import {
  type Block, type BriefSources, type Cell, type Evaluation, type HarnessManifest, type HookSet, type Reading, type SeatEntry, type SessionManifest,
  NOT_READ_HERE_WHY, muted, pct, secondsText, notMeasured, notReadHere, rowsOf, sumOf, valueText,
} from './briefCells'
import type { BriefSpec } from './briefSpec'
import { reachBlock } from './reachBlock'
import { defineBlocks } from './blockRegistry'
import { blockModule } from './blockModule'
import { BOOK_USES } from './sdkBook'
import { CT_TIME } from './briefKit'

/** The registered blocks this module draws (console/ui-blocks.json). */
defineBlocks('services', 'services-current', 'services-tools', 'services-skills', 'services-hooks', 'services-guard', 'services-can', 'services-actions', 'services-outcomes', 'services-users', 'services-lines', 'services-gaps')

/*
 * The services the system gives agents, as blocks: what there is (catalogs), whether it is used and by whom (MCP
 * calls by tool and harness, skill runs, action records, boundary refusals), what it costs (failure ratios), and what
 * is not recorded at all. Each "not measured" names the record that is missing, so the blocks are also the list of
 * records still owed.
 */

export const SERVICE_BLOCKS = ['services', 'services-current', 'services-reach', 'services-tools', 'services-skills', 'services-hooks', 'services-guard', 'services-can', 'services-actions', 'services-outcomes', 'services-users', 'services-lines', 'services-gaps'] as const
export type ServiceBlockId = (typeof SERVICE_BLOCKS)[number]

export const SERVICE_READINGS: Record<ServiceBlockId, string[]> = {
  services: ['mcp_tool_calls', 'agent_actions', 'agent_actions_by_action', 'skill_calls', 'guard_blocks'],
  'services-tools': ['mcp_tool_calls', 'mcp_tool_failure_ratio', 'mcp_tool_last_called', 'mcp_tool_response_bytes', 'mcp_tool_duration_p50'],
  'services-skills': ['skill_calls'],
  'services-hooks': [],
  'services-guard': ['guard_blocks'],
  'services-can': [],
  'services-actions': ['agent_actions_by_action'],
  'services-outcomes': ['agent_actions'],
  'services-users': ['mcp_tool_calls'],
  'services-lines': ['mcp_line_calls', 'mcp_line_response_bytes', 'mcp_line_duration_seconds'],
  'services-current': [],
  'services-reach': [],
  // capability_misses: never asked for until 12-07, so the block could only say not measured.
  'services-gaps': ['capability_misses'],
}

/** The counts whose window before is the two-window read less this one. ci_failures: the CI report's Fixed steps,
 *  which the compare read cannot show (ciGlance fixedSteps). */
export const TWO_WINDOW_READINGS = ['mcp_tool_calls', 'agent_actions', 'skill_calls', 'ci_failures']

/** Records this platform does not keep unless it is PROD. */
const PROD_ONLY = new Set(['agent_actions', 'agent_actions_by_action', 'guard_blocks'])

// Records that do not exist yet: what each missing one would answer. Stated once here; the blocks cite them.
export const MISSING = {
  lastCall: 'mcp_tool_last_called is not served on this platform yet',
  answerSize: 'mcp_tool_response_bytes is not served on this platform yet',
  callTime: 'mcp_tool_duration_p50 is not served on this platform yet',
  line: 'mcp_line_calls is not served on this platform yet',
  perAction: 'agent_actions_by_action is not served on this platform yet',
  hookRuns: 'no record of each hook run: hosts report which hooks are set, and hooks send events only when they act',
  rightRefusal: 'no record says whether a refusal was right',
  notFound: 'capability_misses is not served on this platform yet',
  skillsCurrent: 'no session has reported its skill and hook lists yet (thread-heartbeat sends them at session start)',
  mainLists: 'the platform has not scanned main\'s hook and skill lists yet (GET /api/v1/catalog/services-manifest)',
  sessionLine: 'the engine serves no seat roster read, so a session is not named by its line',
  askedStation: 'letters to the station (roster:11-station) are not counted by any reading',
} as const

type Ctx = { ev: Evaluation | null; two: Evaluation | null; src: BriefSources; spec: BriefSpec }

const failed = (r: { ok: boolean; reason?: string } | undefined) => (r == null ? 'not read' : r.ok ? undefined : r.reason)
const notHere = (c: Ctx, name: string) => c.src.prodRecords === false && PROD_ONLY.has(name)

/** The window-before rows of a reading, mapped; null when that read has no measured row (past the readout's reach,
 *  e.g. older than Prometheus keeps), so the cell says "–" and the block says why, never 0. */
function mapTwo<T>(c: Ctx, name: string, f: (rs: Reading[]) => T): T | null {
  const rs = c.two ? rowsOf(c.two, name) : []
  return rs.some(r => r.value != null) ? f(rs) : null
}

/** Why the window before is not measured for a block's readings, once per block. */
function twoNote(c: Ctx, id: ServiceBlockId): string | undefined {
  if (!c.two) return undefined
  for (const name of SERVICE_READINGS[id].filter(n => TWO_WINDOW_READINGS.includes(n))) {
    if (notHere(c, name)) continue
    const rs = rowsOf(c.two, name)
    if (rs.length > 0 && !rs.some(r => r.value != null)) return `Before: not measured — ${rs[0].note ?? 'no record of the window before'}`
  }
  return undefined
}

/** The rows that changed most against the window before, biggest first (at most three): the block marks better and
 *  worse itself, so a reader needs no row-by-row read. Nothing when the window before is not measured. */
export function changedLead(now: ReadonlyMap<string, number>, both: ReadonlyMap<string, number> | null): string | undefined {
  if (both == null) return undefined
  const keys = new Set([...now.keys(), ...both.keys()])
  const moves = [...keys]
    .map(k => {
      const n = now.get(k) ?? 0
      return [k, n - Math.max(0, (both.get(k) ?? 0) - n)] as const
    })
    .filter(([, d]) => Math.round(d) !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]))
    .slice(0, 3)
  return moves.length ? `Changed most: ${moves.map(([k, d]) => `${k} ${d > 0 ? '+' : '−'}${Math.abs(Math.round(d))}`).join(', ')}` : undefined
}

/** A reading's rows, or why the block cannot have them. */
function rows(c: Ctx, name: string): Reading[] | Cell {
  if (notHere(c, name)) return notReadHere()
  if (!c.ev) return notMeasured(failed(c.src.evaluation))
  return rowsOf(c.ev, name)
}

/** A reading's rows when the readout serves it at all (an unknown name comes back with no row), else null. */
function served(c: Ctx, name: string): Reading[] | null {
  if (!c.ev || notHere(c, name)) return null
  const rs = rowsOf(c.ev, name)
  return rs.length ? rs : null
}

/** The first sentence of a description, short enough for a second line. */
export function gist(description: string | undefined): string | undefined {
  if (!description) return undefined
  const first = description.split(/(?<=[.;])\s/)[0].replace(/[.;]$/, '')
  return first.length > 72 ? `${first.slice(0, 69).trimEnd()}…` : first
}

/** Per label value: the sum of a reading's rows. */
function sumBy(rs: Reading[], label: string): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rs) if (r.value != null) m.set(r.labels?.[label] ?? '?', (m.get(r.labels?.[label] ?? '?') ?? 0) + r.value)
  return m
}

/** The window before for one key: the two windows' count less this window's; '–' when the two windows are not read. */
function beforeOf(now: number, both: Map<string, number> | null, key: string): Cell {
  if (both == null) return muted('–', 'the window before is not read')
  return { text: String(Math.max(0, Math.round((both.get(key) ?? 0) - now))) }
}

/** Bytes as people read them. */
export function bytesText(n: number): string {
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Seconds, short: 0.12s, 4.5s, 2m 3s. */
export function shortSeconds(v: number): string {
  return v < 10 ? `${(Math.round(v * 100) / 100).toString()}s` : secondsText(v)
}

/** Per label value, the measured value of one reading (rows not measured are left out). */
function valueBy(rs: Reading[] | null, label: string): Map<string, number> {
  return new Map((rs ?? []).filter(r => r.value != null && r.labels?.[label]).map(r => [r.labels![label], r.value!]))
}

const num = (n: number): Cell => (n === 0 ? muted('0') : { text: String(Math.round(n)) })

function liveSets(c: Ctx): HookSet[] | Cell {
  if (c.src.prodRecords === false) return notReadHere()
  if (!c.src.hooks) return notMeasured('not read')
  if (!c.src.hooks.ok) return notMeasured(c.src.hooks.reason)
  return (c.src.hooks.data.hosts ?? []).filter(h => !h.stale)
}

/** Each reported name and how many host and harness pairs report it; a Cell when nothing is reported. */
function reported(c: Ctx, pick: (h: HookSet) => string[] | null | undefined): Map<string, number> | Cell {
  const sets = liveSets(c)
  if (!Array.isArray(sets)) return sets
  const with_ = sets.filter(h => pick(h) != null)
  if (with_.length === 0) return notMeasured('no host has reported them yet')
  const m = new Map<string, number>()
  for (const h of with_) for (const n of new Set(pick(h) ?? [])) m.set(n, (m.get(n) ?? 0) + 1)
  return m
}

/** guard_blocks' by_rule label ("approval 6, owner 13") as counts. */
export function byRule(rs: Reading[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rs)
    for (const part of (r.labels?.by_rule ?? '').split(',')) {
      const mm = /^\s*(.+?)\s+(\d+)\s*$/.exec(part)
      if (mm) m.set(mm[1], (m.get(mm[1]) ?? 0) + Number(mm[2]))
    }
  return m
}

/** guard_blocks' refusals of the window before, by rule; null when that window has no value. The server leaves
 *  prev_labels out when both windows read the same labels. */
export function refusalsBefore(rs: Reading[]): Map<string, number> | null {
  return rs.length && rs.every(r => r.prev_status === 'ok') ? byRule(rs.map(r => ({ ...r, labels: r.prev_labels ?? r.labels }))) : null
}

/** Whether the services have reached the sessions: the MCP overview's count, and what is not measured for the rest. */
function reachedLine(c: Ctx): string | undefined {
  const o = c.src.mcpOverview
  if (!o) return undefined
  if (!o.ok) return `Reached: not read (${o.reason})`
  const s = o.data.sessions
  if (!s) return 'Reached: not measured'
  const n = (s.current ?? 0) + (s.behind ?? 0) + (s.unknown ?? 0)
  const lists = listsReached(c)
  const listsText = lists ? `skills and hooks: main's in ${lists.full} of ${lists.reported} sessions` : 'skills and hooks not measured'
  // Right after a deploy no session has called yet: "current in 0 of 0" read as a broken count.
  if (n === 0) return `Reached: no session has called the MCP since the platform started · ${listsText}`
  return `Reached: MCP current in ${s.current ?? 0} of ${n} sessions${s.behind ? `, ${s.behind} behind` : ''}${s.unknown ? `, ${s.unknown} unknown` : ''} · ${listsText}`
}

/** The lists main gives a harness, as "hook:<name>" and "skill:<name>" keys. */
function mainKeys(h: HarnessManifest | undefined): string[] {
  if (!h) return []
  return [...(h.hooks ?? []).map(n => `hook:${n}`), ...(h.skills ?? []).map(n => `skill:${n}`)]
}

/** What main gives the session's harness that the session's last lists do not have; null when either side is not
 *  known (no list from the session, no scan of main, a harness main keeps no lists for). A list the session never
 *  sent (null) is not counted against it. */
export function lacksOf(main: Record<string, HarnessManifest | undefined> | null, m: SessionManifest | undefined): string[] | null {
  if (!main || !m) return null
  const h = main[m.harness.toLowerCase()]
  if (!h) return null
  const have = new Set([...(m.hooks ?? []).map(n => `hook:${n}`), ...(m.skills ?? []).map(n => `skill:${n}`)])
  return mainKeys(h).filter(k => (k.startsWith('hook:') ? m.hooks != null : m.skills != null) && !have.has(k))
}

type Lists = { main: Record<string, HarnessManifest | undefined>; first: string | undefined; all: SessionManifest[]; bySession: Map<string, SessionManifest> }

function listsOf(c: Ctx): Lists | null {
  const sm = c.src.servicesManifest, ss = c.src.sessionManifests
  if (!sm?.ok || !ss?.ok) return null
  const bySession = new Map<string, SessionManifest>()
  // Keyed by every id the session goes by: the overview names a Codex session by its own id or its desktop thread.
  for (const m of ss.data) for (const id of new Set([m.session, m.thread, m.sidebar])) if (id) bySession.set(`${m.harness.toLowerCase()}/${id}`, m)
  return { main: { claude: sm.data.claude, codex: sm.data.codex }, first: sm.data.first_scan, all: ss.data, bySession }
}

function listsReached(c: Ctx): { full: number; reported: number } | null {
  const l = listsOf(c)
  if (!l) return null
  let full = 0, reported = 0
  for (const m of l.all) {
    const lacks = lacksOf(l.main, m)
    if (lacks == null) continue
    reported++
    if (lacks.length === 0) full++
  }
  return reported ? { full, reported } : null
}

/** How long names that landed on main after the platform first scanned it took to show up in each session that has
 *  them: median and count of (session, name) pairs, a session that had it before main's sighting counting 0. Names
 *  main had at the first scan are left out: when they landed is not known. */
export function arrivalOf(main: Record<string, HarnessManifest | undefined>, first: string | undefined, sessions: Iterable<SessionManifest>): { median: number; pairs: number; names: number } | null {
  const firstAt = first ? Date.parse(first) : NaN
  const delays: number[] = []
  const names = new Set<string>()
  for (const m of sessions) {
    const h = main[m.harness.toLowerCase()]
    if (!h?.since) continue
    for (const [k, at] of Object.entries(h.since)) {
      const landed = Date.parse(at)
      if (!(landed > firstAt)) continue
      names.add(k)
      const seen = m.first_seen?.[k]
      if (seen) delays.push(Math.max(0, (Date.parse(seen) - landed) / 1000))
    }
  }
  if (delays.length === 0) return names.size ? { median: NaN, pairs: 0, names: names.size } : null
  delays.sort((a, b) => a - b)
  const mid = delays.length >> 1
  return { median: delays.length % 2 ? delays[mid] : (delays[mid - 1] + delays[mid]) / 2, pairs: delays.length, names: names.size }
}

function overview(c: Ctx): Block {
  const cols = ['Service', 'Listed', 'In use', 'Uses', 'Before']
  const twoSum = (name: string): number | null => (c.two ? sumOf(rowsOf(c.two, name)) : null)
  const usesAndBefore = (name: string, what: string): [Cell, Cell] => {
    const rs = rows(c, name)
    if (!Array.isArray(rs)) return [rs, muted('–')]
    const now = sumOf(rs)
    if (now == null) return [notMeasured(rs[0]?.note), muted('–')]
    if (!TWO_WINDOW_READINGS.includes(name)) {
      const before = rs.every(r => r.prev_status === 'ok') ? sumOf(rs.map(r => ({ ...r, value: r.prev ?? null }))) : null
      return [{ text: String(Math.round(now)), title: what }, before == null ? muted('–') : { text: String(Math.round(before)) }]
    }
    const both = twoSum(name)
    return [{ text: String(Math.round(now)), title: what }, both == null ? muted('–') : { text: String(Math.max(0, Math.round(both - now))) }]
  }
  const listed = (r: { ok: boolean } & ({ ok: true; data: unknown[] } | { ok: false; reason: string }) | undefined): Cell =>
    r?.ok ? { text: String(r.data.length) } : notMeasured(failed(r))
  const out: Cell[][] = []

  // How many items were used at least once; not measured when the reading has no value.
  const inUse = (rs: Reading[] | Cell, label: string, what: string): Cell => {
    if (!Array.isArray(rs)) return rs
    if (!rs.some(r => r.value != null)) return notMeasured(rs[0]?.note)
    return { text: String([...sumBy(rs, label).values()].filter(n => n > 0).length), title: what }
  }
  const toolRows = rows(c, 'mcp_tool_calls')
  out.push([{ text: 'MCP tools' }, listed(c.src.mcpTools?.ok ? { ok: true, data: c.src.mcpTools.data.tools } : c.src.mcpTools ? { ok: false, reason: c.src.mcpTools.reason } : undefined),
    inUse(toolRows, 'tool', 'tools called at least once in the window'), ...usesAndBefore('mcp_tool_calls', 'calls')])

  const skills = reported(c, h => h.skills)
  out.push([{ text: 'Skills' }, skills instanceof Map ? { text: String(skills.size), title: 'distinct names the hosts report' } : skills,
    inUse(rows(c, 'skill_calls'), 'skill', 'skills run at least once in the window'), ...usesAndBefore('skill_calls', 'runs')])

  const hooks = reported(c, h => h.hooks)
  out.push([{ text: 'Hooks' }, hooks instanceof Map ? { text: String(hooks.size), title: 'distinct names the hosts report' } : hooks,
    notMeasured(MISSING.hookRuns), ...usesAndBefore('guard_blocks', 'refusals by the boundary hook')])

  const byAction = served(c, 'agent_actions_by_action')
  out.push([{ text: 'Platform actions' }, listed(c.src.actions),
    notHere(c, 'agent_actions_by_action') ? notReadHere() : byAction ? inUse(byAction, 'action', 'actions asked for at least once in the window') : notMeasured(MISSING.perAction),
    ...usesAndBefore('agent_actions', 'records, whatever the outcome')])

  const reached = reachedLine(c)
  return {
    id: 'services', title: 'Services for agents', columns: cols, cols: [{ width: '25%' }], rows: out, ...(reached ? { lead: reached } : {}),
    source: 'Uses: MCP calls, skill runs, boundary refusals, action records · before: two windows less this one · each kind has its own block',
  }
}

function tools(c: Ctx): Block {
  // A failure ratio not measured folds onto two lines rather than widen the table past a phone.
  const base = { id: 'services-tools' as const, title: 'MCP tools, most used first', columns: ['Tool', 'Calls', 'Before', 'Failed'], cols: [{ width: '50%', wrap: 'word' as const }, undefined, undefined, { wrap: 'normal' as const }], source: 'MCP tool catalog · mcp_tool_calls (by tool and harness) and mcp_tool_failure_ratio · before: two windows less this one · under each name: last call, median time, bytes read, who called it, what it is for' }
  const rs = rows(c, 'mcp_tool_calls')
  const catalog = c.src.mcpTools?.ok ? c.src.mcpTools.data.tools : null
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: `calls not read: ${rs.title ?? rs.text}` }
  const calls = sumBy(rs, 'tool')
  const both = mapTwo(c, 'mcp_tool_calls', rs => sumBy(rs, 'tool'))
  const fail = new Map((c.ev ? rowsOf(c.ev, 'mcp_tool_failure_ratio') : []).map(r => [r.labels?.tool ?? '?', r]))
  const byHarness = new Map<string, Map<string, number>>()
  for (const r of rs) {
    if (r.value == null || !r.labels?.tool) continue
    const m = byHarness.get(r.labels.tool) ?? new Map<string, number>()
    m.set(r.labels.harness ?? '?', (m.get(r.labels.harness ?? '?') ?? 0) + r.value)
    byHarness.set(r.labels.tool, m)
  }
  const lastRows = served(c, 'mcp_tool_last_called')
  const last = valueBy(lastRows, 'tool')
  const sizeRows = served(c, 'mcp_tool_response_bytes')
  const size = valueBy(sizeRows, 'tool')
  const timeRows = served(c, 'mcp_tool_duration_p50')
  const time = valueBy(timeRows, 'tool')
  const measuredIn = (rs: Reading[] | null) => rs != null && rs.some(r => r.value != null)
  const desc = new Map((catalog ?? []).map(t => [t.name, t.description]))
  const names = new Set([...(catalog ?? []).map(t => t.name), ...calls.keys()])
  const order = [...names].sort((a, b) => (calls.get(b) ?? 0) - (calls.get(a) ?? 0) || a.localeCompare(b))
  // A window the readout cannot reach (older than Prometheus keeps) answers rows with no value: that is not
  // measured, never "nobody called it" (design review 2026-12-04, days=31).
  const measuredNow = rs.some(r => r.value != null)
  if (!measuredNow) {
    const why = rs.find(r => r.note)?.note ?? 'no record of the window'
    // The reason is the block's one note; a title on the cell would repeat it as a second note.
    const row: Cell[] = [{ text: `${names.size} tools`, sub: order.join(', ') }, muted(NOT_MEASURED_TEXT), muted('–'), muted('–')]
    return { ...base, rows: names.size ? [row] : [], notes: [`Calls: ${NOT_MEASURED_TEXT} — ${why}.`], ...(names.size ? {} : { empty: `calls not measured: ${why}` }) }
  }
  const called = order.filter(n => (calls.get(n) ?? 0) > 0)
  const idle = order.filter(n => (calls.get(n) ?? 0) === 0)
  const unused = idle.length
  const gone = catalog ? called.filter(n => !desc.has(n)) : []
  const out = called.map(n => {
    const k = calls.get(n) ?? 0
    const by = [...(byHarness.get(n) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h).join(', ')
    // Under the name: when it was last called and by whom, then what it is for.
    const at = last.get(n)
    const sz = size.get(n)
    const tm = time.get(n)
    const sub = [
      at != null ? `last ${CT_TIME.format(new Date(at * 1000))}` : '',
      tm != null ? `${shortSeconds(tm)} median` : '',
      sz != null ? `${bytesText(sz)} read` : '',
      by, gist(desc.get(n)),
    ].filter(Boolean).join(' · ')
    return [
      { text: n, ...(sub ? { sub } : {}), ...(desc.get(n) ? { title: desc.get(n), hoverOnly: true } : {}) },
      num(k), beforeOf(k, both, n),
      k === 0 ? muted('–') : valueText(fail.get(n)),
    ] as Cell[]
  })
  // The tools nobody called fold into one row across the table that still names every one of them (a phone gave
  // the names only the first column: narrow and very long, design review 2026-12-04).
  if (idle.length) {
    const before = both ? idle.reduce((t, n) => t + Math.max(0, both.get(n) ?? 0), 0) : null
    const was = before ? ` · ${Math.round(before)} call${Math.round(before) === 1 ? '' : 's'} in the window before` : ''
    out.push([{ text: `${idle.length} not called${was}`, sub: idle.join(', '), span: 4 }])
  }
  const notes = [
    `${unused} of ${catalog ? catalog.length : names.size} tools were not called in the window: the last row names them.`,
    // A tool called and since taken out, or another server's, is a row but not one of the catalog's.
    ...(gone.length ? [`Called, and not in the catalog: ${gone.join(', ')}.`] : []),
    lastRows ? 'Last call: to the minute, Chicago time (mcp_tool_last_called).' : `Last call: ${NOT_MEASURED_TEXT} — ${MISSING.lastCall}.`,
    measuredIn(sizeRows) ? '"read": every answer\'s bytes in the window together, what agents paid to read that tool (mcp_tool_response_bytes).' : `Bytes read: ${NOT_MEASURED_TEXT} — ${sizeRows?.find(r => r.note)?.note ?? MISSING.answerSize}.`,
    measuredIn(timeRows) ? '"median": half the calls took less (mcp_tool_duration_p50); a long-poll tool has none.' : `Time per call: ${NOT_MEASURED_TEXT} — ${timeRows?.find(r => r.note)?.note ?? MISSING.callTime}.`,
  ]
  const servers = c.src.instruments?.ok ? c.src.instruments.data.mcp.servers : null
  notes.push(servers ? `MCP servers .mcp.json names at main (${servers.length}): ${servers.map(x => `${x.name}${x.transport ? ` (${x.transport})` : ''}`).join(', ')}.` : `MCP servers: not read (${failed(c.src.instruments) ?? 'not read'}).`)
  if (!catalog) notes.unshift(`Catalog not read (${failed(c.src.mcpTools) ?? 'not read'}): only called tools are listed.`)
  if (c.spec.domain) notes.unshift('Tools carry no domain in the catalog; every tool is listed.')
  const lead = changedLead(calls, both)
  return { ...base, rows: out, notes, ...(lead ? { lead } : {}), ...(out.length ? {} : { empty: 'no tool in the catalog and none called' }) }
}

// When skill runs were first counted: the skill_calls probe's date in the SDK book (sdk-checks.json uses).
const SKILL_RUNS_SINCE = BOOK_USES.find(u => u.reading === 'skill_calls')?.probe.since ?? null

const NOT_MEASURED_TEXT = 'not measured'

function skillsBlock(c: Ctx): Block {
  const base = { id: 'services-skills' as const, title: 'Skills', columns: ['Skill', 'Runs', 'Before', 'Hosts'], source: 'skills the hosts report · skill_calls by skill · before: two windows less this one' }
  const rep = reported(c, h => h.skills)
  const rs = rows(c, 'skill_calls')
  const runs = Array.isArray(rs) ? sumBy(rs, 'skill') : null
  const measured = Array.isArray(rs) && rs.some(r => r.value != null)
  const both = mapTwo(c, 'skill_calls', rs => sumBy(rs, 'skill'))
  // What main declares about each Skill: what it is for and the laws its SKILL.md cites (the Owner page's old
  // Laws, skills & tools section, folded in here 12-08, task m_01M9BKGBJRKWDPQB0FYKP5DK47).
  const main = c.src.instruments?.ok ? new Map(c.src.instruments.data.skills.map(x => [x.name, x])) : null
  const names = new Set([...(rep instanceof Map ? rep.keys() : []), ...(runs ? [...runs.keys()].filter(k => k !== '?') : []), ...(main?.keys() ?? [])])
  const order = [...names].sort((a, b) => (runs?.get(b) ?? 0) - (runs?.get(a) ?? 0) || a.localeCompare(b))
  const out = order.map(n => {
    const k = runs?.get(n) ?? 0
    const m = main?.get(n)
    const sub = [gist(m?.description), m?.laws.length ? `cites ${m.laws.join(', ')}` : ''].filter(Boolean).join(' · ')
    return [
      { text: n, ...(sub ? { sub } : {}), ...(m?.description ? { title: `${m.description}${m.path ? ` (${m.path})` : ''}`, hoverOnly: true } : {}) },
      !Array.isArray(rs) ? rs : measured ? num(k) : notMeasured(rs[0]?.note),
      measured ? beforeOf(k, both, n) : muted('–'),
      rep instanceof Map ? (rep.has(n) ? { text: String(rep.get(n)) } : muted('0', 'no host reports it now')) : rep,
    ] as Cell[]
  })
  const lead = runs && measured ? changedLead(new Map([...runs].filter(([k]) => k !== '?')), both) : undefined
  return {
    ...base, rows: out, ...(lead ? { lead } : {}),
    notes: [`Runs are counted from the hosts' heartbeats${SKILL_RUNS_SINCE ? ` since ${SKILL_RUNS_SINCE}` : ''}.`, main ? 'Under each name: what its SKILL.md at main says it is for, and the laws it cites (GET /api/v1/governance/instruments).' : `What each Skill is for and the laws it cites: not read (${failed(c.src.instruments) ?? 'not read'}).`],
    ...(out.length ? {} : { empty: rep instanceof Map ? 'no skill reported or run' : `skills not read: ${rep.title ?? rep.text}` }),
  }
}

function hooksBlock(c: Ctx): Block {
  const base = { id: 'services-hooks' as const, title: 'Hooks', columns: ['Hook', 'Hosts', 'Runs'], source: 'hooks the hosts report in their heartbeats' }
  const rep = reported(c, h => h.hooks)
  if (!(rep instanceof Map)) return { ...base, rows: [], empty: rep.text === 'not read here' ? `not read here: ${rep.title}` : `hooks not read: ${rep.title ?? rep.text}` }
  const out = [...rep.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n, k]) => [{ text: n }, { text: String(k) }, notMeasured(MISSING.hookRuns)])
  return { ...base, rows: out, ...(out.length ? {} : { empty: 'no hook reported' }) }
}

function guardBlock(c: Ctx): Block {
  const base = { id: 'services-guard' as const, title: 'Boundary hook refusals', columns: ['Rule', 'Refused', 'Before'], source: 'guard_blocks by rule · before: the same reading of the window before' }
  const rs = rows(c, 'guard_blocks')
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: rs.text === 'not read here' ? `not read here: ${rs.title}` : `refusals not read: ${rs.title ?? rs.text}` }
  if (rs.length > 0 && rs.every(r => r.value == null)) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: ${rs[0]?.note ?? 'no value'}` }
  const now = byRule(rs)
  const before = refusalsBefore(rs)
  const names = new Set([...now.keys(), ...(before?.keys() ?? [])])
  const out = [...names].sort((a, b) => (now.get(b) ?? 0) - (now.get(a) ?? 0) || a.localeCompare(b)).map(n => [{ text: n }, num(now.get(n) ?? 0), before ? { text: String(before.get(n) ?? 0) } : muted('–', 'the window before is not read')])
  return { ...base, rows: out, notes: [`Refused rightly or wrongly: ${NOT_MEASURED_TEXT} — ${MISSING.rightRefusal}.`], ...(out.length ? {} : { empty: 'no refusal in either window' }) }
}

function actionsBlock(c: Ctx): Block {
  const base = { id: 'services-actions' as const, title: 'Platform actions', columns: ['Action', 'Tier', 'Domain'], source: 'action catalog (GET /api/v1/actions)' }
  if (!c.src.actions?.ok) return { ...base, rows: [], empty: `catalog not read: ${failed(c.src.actions) ?? 'not read'}` }
  const all = c.src.actions.data
  const domains = new Set(all.map(a => a.domain).filter((d): d is string => !!d))
  const known = c.spec.domain != null && domains.has(c.spec.domain)
  const list = (known ? all.filter(a => a.domain === c.spec.domain) : all).slice().sort((a, b) => (a.domain ?? '').localeCompare(b.domain ?? '') || a.id.localeCompare(b.id))
  const byAction = served(c, 'agent_actions_by_action')
  const uses = byAction ? sumBy(byAction, 'action') : null
  const failedBy = byAction ? sumBy(byAction.filter(r => r.labels?.outcome === 'failed'), 'action') : null
  const ordered = uses ? list.slice().sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0)) : list
  const out = ordered.map(a => {
    const g = gist(a.description)
    const row: Cell[] = [{ text: a.id, ...(g ? { sub: g } : {}), title: a.description }, { text: a.tier }, a.domain ? { text: a.domain } : muted('–')]
    if (uses) {
      const f = failedBy?.get(a.id) ?? 0
      row.push({ ...num(uses.get(a.id) ?? 0), ...(f ? { title: `${f} failed` } : {}) })
    }
    return row
  })
  const notes = [uses
    ? 'Uses: records in the window, whatever the outcome (agent_actions_by_action); most used first.'
    : notHere(c, 'agent_actions_by_action') ? `Uses per action: not read here — ${NOT_READ_HERE_WHY}.` : `Uses per action: ${NOT_MEASURED_TEXT} — ${MISSING.perAction}.`]
  if (c.spec.domain && !known) notes.unshift('No action belongs to the domain the address names; every action is listed.')
  // The id and what it does take the room; how and owner are one word each, shown whole (a domain never folds inside a
  // word). With a Uses column the id gives up room: at 50% the domain was cut to "delive…" (390px, design review 12-04).
  const word = { role: 'text', wrap: 'keep', clip: 'all' } as const
  const cols = uses ? [{ width: '38%', wrap: 'word', clip: 'all' } as const, { ...word, width: '12%' }, word, { width: '15%', wrap: 'keep', clip: 'all' } as const] : [{ width: '50%', wrap: 'word', clip: 'all' } as const, word, word]
  return { ...base, cols, ...(uses ? { columns: [...base.columns, 'Uses'] } : {}), title: known ? `Platform actions · ${c.spec.domain}` : base.title, rows: out, notes, ...(out.length ? {} : { empty: 'the catalog lists no action' }) }
}

/** How an action is done at its catalog tier: B runs at once, C becomes a card, D a card only the Owner approves. */
export function howOf(tier: string): Cell {
  if (tier === 'B') return { text: 'direct', title: 'tier B: runs at once' }
  if (tier === 'C') return { text: 'card', title: 'tier C: becomes an approval card' }
  if (tier === 'D') return { text: 'Owner card', title: 'tier D: a card only the Owner approves' }
  return muted(tier || '?', 'a tier the page does not know')
}

function canBlock(c: Ctx): Block {
  const base = { id: 'services-can' as const, columns: ['Action', 'How', 'Owner'], cols: [{ width: '50%', wrap: 'word', clip: 'all' } as const, { role: 'text', wrap: 'keep', clip: 'all' } as const, { role: 'text', wrap: 'keep', clip: 'all' } as const], source: 'action catalog (GET /api/v1/actions): resting tier and owning domain' }
  if (!c.src.actions?.ok) return { ...base, title: 'What a line can do', rows: [], empty: `catalog not read: ${failed(c.src.actions) ?? 'not read'}` }
  const all = c.src.actions.data
  const domains = new Set(all.map(a => a.domain).filter((d): d is string => !!d))
  const mine = c.spec.domain != null && domains.has(c.spec.domain) ? c.spec.domain : null
  const rank = (t: string) => ({ B: 0, C: 1, D: 2 } as Record<string, number>)[t] ?? 3
  const list = all.slice().sort((a, b) => rank(a.tier) - rank(b.tier) || Number(b.domain === mine) - Number(a.domain === mine) || (a.domain ?? '').localeCompare(b.domain ?? '') || a.id.localeCompare(b.id))
  const rows = list.map(a => {
    const g = gist(a.description)
    const owner: Cell = !a.domain ? muted('–') : a.domain === mine ? { text: 'yours', title: a.domain } : { text: a.domain }
    return [{ text: a.id, ...(g ? { sub: g } : {}), title: a.description }, howOf(a.tier), owner]
  })
  const direct = list.filter(a => a.tier === 'B').length
  const notes = [
    `${direct} of ${list.length} actions run at once (tier B); the rest become cards. The platform sets the final tier per namespace and environment when an action is asked for.`,
  ]
  if (c.spec.domain && !mine) notes.unshift('No action belongs to the domain the address names; owners are shown by domain.')
  return { ...base, title: mine ? `What ${mine} can do` : 'What a line can do', rows, notes, ...(rows.length ? {} : { empty: 'the catalog lists no action' }) }
}

function outcomesBlock(c: Ctx): Block {
  const base = { id: 'services-outcomes' as const, title: 'Action outcomes', columns: ['Law', 'Done', 'Failed', 'Refused', 'Before'], source: 'agent_actions by law and outcome · before: two windows less this one' }
  const rs = rows(c, 'agent_actions')
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: rs.text === 'not read here' ? `not read here: ${rs.title}` : `records not read: ${rs.title ?? rs.text}` }
  const measured = rs.filter(r => r.value != null && r.labels?.law)
  if (measured.length === 0) return { ...base, rows: [], empty: rs.some(r => r.value === 0) ? 'no action record in the window' : `${NOT_MEASURED_TEXT}: ${rs[0]?.note ?? 'no value'}` }
  const laws = [...new Set(measured.map(r => r.labels!.law))].sort()
  const both = mapTwo(c, 'agent_actions', rs => sumBy(rs, 'law'))
  const of = (law: string, outcome: string) => measured.filter(r => r.labels!.law === law && r.labels!.outcome === outcome).reduce((s, r) => s + (r.value ?? 0), 0)
  const out = laws.map(l => {
    const total = measured.filter(r => r.labels!.law === l).reduce((s, r) => s + (r.value ?? 0), 0)
    const f = of(l, 'failed')
    return [{ text: l.replace(/^action catalog: /, ''), title: l }, num(of(l, 'done')), f > 0 ? { text: String(f), tone: 'down' as const } : num(0), num(of(l, 'refused')), beforeOf(total, both, l)]
  })
  return { ...base, rows: out }
}

function usersBlock(c: Ctx): Block {
  const base = { id: 'services-users' as const, title: 'Who calls the MCP tools', columns: ['Harness', 'Tools', 'Calls', 'Share', 'Before'], source: 'mcp_tool_calls by harness · share: of all MCP tool calls in the window · before: two windows less this one' }
  const rs = rows(c, 'mcp_tool_calls')
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: `calls not read: ${rs.title ?? rs.text}` }
  if (rs.length > 0 && !rs.some(r => r.value != null)) return { ...base, rows: [], empty: `calls not measured: ${rs.find(r => r.note)?.note ?? 'no record of the window'}` }
  const calls = sumBy(rs, 'harness')
  const both = mapTwo(c, 'mcp_tool_calls', rs => sumBy(rs, 'harness'))
  const tools = new Map<string, Set<string>>()
  for (const r of rs) if (r.value && r.labels?.tool) tools.set(r.labels.harness ?? '?', (tools.get(r.labels.harness ?? '?') ?? new Set()).add(r.labels.tool))
  const names = new Set([...calls.keys(), ...(both?.keys() ?? [])])
  const total = [...calls.values()].reduce((a, b) => a + b, 0)
  const shareOf = (h: string) => (total > 0 ? pct((calls.get(h) ?? 0) / total) : '–')
  const order = [...names].sort((a, b) => (calls.get(b) ?? 0) - (calls.get(a) ?? 0))
  const out = order.map(h => [{ text: h }, num(tools.get(h)?.size ?? 0), num(calls.get(h) ?? 0), { text: shareOf(h) }, beforeOf(calls.get(h) ?? 0, both, h)])
  // The split between harnesses leads, so an imbalance shows without reading the rows; then what moved.
  const split = total > 0 ? `Share of calls: ${order.filter(h => (calls.get(h) ?? 0) > 0).map(h => `${h} ${shareOf(h)}`).join(', ')}` : undefined
  const lead = [split, changedLead(calls, both)].filter(Boolean).join(' · ') || undefined
  return { ...base, rows: out, notes: ['Share counts MCP tool calls, not tokens or time.', 'By line: the services-lines block.'], ...(lead ? { lead } : {}), ...(out.length ? {} : { empty: 'no MCP call in either window' }) }
}

/** A session id as people can tell them apart: local_ and the first eight hex, or a harness id's first eight. */
export function shortSession(id: string): string {
  const m = /^(local_)?([0-9a-f]{8})/.exec(id)
  return m ? `${m[1] ?? ''}${m[2]}` : id.slice(0, 14)
}

function currentBlock(c: Ctx): Block {
  const base = { id: 'services-current' as const, title: 'Have the services reached every line', columns: ['Line or session', 'Harness', 'Behind', 'Calls', 'Lacks'], cols: [{ width: '44%' }, { role: 'text' as const }], source: 'MCP overview (GET /api/v1/mcp/overview): each session\'s server code against main · lacks: each session\'s reported hooks and skills (GET /api/v1/agent/sessions/manifests) against main\'s (GET /api/v1/catalog/services-manifest)' }
  const o = c.src.mcpOverview
  if (!o?.ok) return { ...base, rows: [], empty: `not read: ${failed(o) ?? 'not read'}` }
  const s = o.data.sessions
  if (!s) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: the overview names no sessions` }
  const l = listsOf(c)
  const items = (s.items ?? []).slice().sort((a, b) => (b.behind ?? -1) - (a.behind ?? -1) || (b.calls ?? 0) - (a.calls ?? 0))
  const seatOf = seatIndex(c)
  const rows = items.map(i => [
    { text: seatOf?.get(i.session)?.title ?? shortSession(i.session), title: `${i.session}${seatOf?.get(i.session) ? ` · seat ${seatOf.get(i.session)!.seat}` : ''}${i.last_seen ? ` · last seen ${CT_TIME.format(new Date(i.last_seen))} CT` : ''}` },
    i.harness ? { text: i.harness } : muted('–'),
    i.behind == null ? muted('unknown', 'its checkout\'s main is not known') : i.behind > 0 ? { text: String(i.behind), tone: 'down' as const, title: 'commits to mcp/platform/src it does not have' } : muted('0'),
    num(i.calls ?? 0),
    lacksCell(l, i.session, i.harness),
  ])
  const since = s.since ? CT_TIME.format(new Date(s.since)) : null
  const reached = listsReached(c)
  const arrival = l ? arrivalOf(l.main, l.first, l.all) : null
  return {
    ...base, rows,
    ...(rows.length ? { lead: `MCP: ${s.current ?? 0} current, ${s.behind ?? 0} behind, ${s.unknown ?? 0} unknown${since ? ` · calls since ${since} CT` : ''}` } : {}),
    notes: [
      ...(s.rule ? [`${s.rule[0].toUpperCase()}${s.rule.slice(1)}.`] : []),
      listsNote(c, reached),
      arrivalNote(l, arrival),
      lineNote(c, items.map(i => i.session), seatOf),
    ],
    ...(rows.length ? {} : { empty: 'no session has called since the platform started' }),
  }
}

/** Each seat's session, without the thread: prefix (the roster writes thread:local_… and thread:<codex id>). */
function seatIndex(c: Ctx): Map<string, SeatEntry> | null {
  const s = c.src.seats
  if (!s?.ok) return null
  return new Map(s.data.filter(e => e.thread).map(e => [e.thread!.replace(/^thread:/, ''), e]))
}

function lineNote(c: Ctx, sessions: string[], seatOf: Map<string, SeatEntry> | null): string {
  if (!seatOf) return `Which line: ${c.src.seats && !c.src.seats.ok ? `not read (${c.src.seats.reason})` : `${NOT_MEASURED_TEXT} — ${MISSING.sessionLine}`}.`
  const named = sessions.filter(s => seatOf.has(s)).length
  return `Which line: ${named} of ${sessions.length} sessions sit a seat in the roster and show its line; the rest sit none and show their session.`
}

function lacksCell(l: Lists | null, session: string, harness: string | undefined): Cell {
  if (!l) return muted('–', 'lists not read')
  const m = l.bySession.get(`${(harness ?? '').toLowerCase()}/${session}`)
  if (!m) return muted('–', 'this session has sent no list yet')
  const lacks = lacksOf(l.main, m)
  if (lacks == null) return muted('–', `main keeps no lists for ${m.harness}`)
  const at = m.reported_at ? ` · reported ${CT_TIME.format(new Date(m.reported_at))} CT` : ''
  if (lacks.length === 0) return muted('0', `has every hook and skill main gives ${m.harness}${at}`)
  return { text: String(lacks.length), tone: 'down', title: `lacks ${lacks.join(', ')}${at}` }
}

function listsNote(c: Ctx, reached: { full: number; reported: number } | null): string {
  const sm = c.src.servicesManifest, ss = c.src.sessionManifests
  if (sm && !sm.ok) return `Skills and hooks per session: ${NOT_MEASURED_TEXT} — ${/not_scanned|404/.test(sm.reason) ? MISSING.mainLists : `main's lists not read (${sm.reason})`}.`
  if (ss && !ss.ok) return `Skills and hooks per session: not read (${ss.reason}).`
  if (!sm || !ss) return 'Skills and hooks per session: not read.'
  if (!reached) return `Skills and hooks per session: ${NOT_MEASURED_TEXT} — ${MISSING.skillsCurrent}.`
  const at = sm.data.commit ? ` at ${sm.data.commit.slice(0, 8)}` : ''
  return `Skills and hooks per session: ${reached.full} of ${reached.reported} reporting sessions have every one main${at} gives their harness; Lacks names the rest.`
}

function arrivalNote(l: Lists | null, a: ReturnType<typeof arrivalOf>): string {
  const head = 'How long a new hook or skill took to reach each session'
  if (!l) return `${head}: not read.`
  const since = l.first ? ` since ${CT_TIME.format(new Date(l.first))} CT` : ''
  if (!a) return `${head}: nothing to time yet — no hook or skill has landed on main${since}.`
  if (a.pairs === 0) return `${head}: ${a.names} landed on main${since}; no session has reported one yet.`
  return `${head}: median ${secondsText(a.median)} over ${a.pairs} session sightings of ${a.names} landed on main${since} (within one scan, 10 min).`
}

function linesBlock(c: Ctx): Block {
  const base = { id: 'services-lines' as const, title: 'MCP use by line', columns: ['Line', 'Calls', 'Read', 'Time in all'], source: 'mcp_line_calls, mcp_line_response_bytes, mcp_line_duration_seconds by domain (the roster\'s), unknown when a session sits no seat; time in all: every call of the window added up, a long wait counted' }
  const calls = served(c, 'mcp_line_calls')
  if (!calls) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: ${MISSING.line}` }
  if (!calls.some(r => r.value != null)) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: ${calls.find(r => r.note)?.note ?? 'no value'}` }
  const n = valueBy(calls, 'domain')
  const bytes = valueBy(served(c, 'mcp_line_response_bytes'), 'domain')
  const secs = valueBy(served(c, 'mcp_line_duration_seconds'), 'domain')
  const rows = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([d, k]) => [
    d === 'unknown' ? muted('unknown', 'a session that sits no seat') : { text: d }, num(k),
    bytes.has(d) ? { text: bytesText(bytes.get(d)!) } : notMeasured('mcp_line_response_bytes has no value for it'),
    secs.has(d) ? { text: shortSeconds(secs.get(d)!) } : notMeasured('mcp_line_duration_seconds has no value for it'),
  ])
  return { ...base, rows, ...(rows.length ? {} : { empty: 'no MCP call in the window' }) }
}

function gapsBlock(c: Ctx): Block {
  return {
    id: 'services-gaps', title: 'What agents wanted and did not find', columns: ['Signal', 'Count'], cols: [{ width: '70%' }, { role: 'text' }],
    rows: [
      [{ text: 'Searched for a capability, found none' }, missesCell(c)],
      [{ text: 'Asked the station how to do something' }, notMeasured(MISSING.askedStation)],
    ],
    source: 'capability_misses (find_capability searches that found no tool and no directory row, by harness); each row not measured names the record that is missing',
  }
}

/** The searches that found nothing: the sum over harnesses, each harness on the second line. A window the reading
 *  does not cover (before the MCP posted every miss) is not measured, with the reading's own note, never 0. */
function missesCell(c: Ctx): Cell {
  const rs = served(c, 'capability_misses')
  if (!rs) return notMeasured(MISSING.notFound)
  const measured = rs.filter(r => r.value != null)
  if (!measured.length) return notMeasured(rs.find(r => r.note)?.note ?? 'no value')
  const by = sumBy(measured, 'harness')
  const total = [...by.values()].reduce((a, b) => a + b, 0)
  const sub = [...by.entries()].sort((a, b) => b[1] - a[1]).map(([h, n]) => `${h} ${Math.round(n)}`).join(' · ')
  return { ...num(total), ...(total > 0 ? { sub } : {}) }
}

/** capability_misses in its summary form (the station's Agents' misses card): the searches that found nothing in the
 *  window, by line (labels.line, largest first) and by harness. Null when the readout does not serve the reading;
 *  total null with the reading's own note when the window is not covered (never 0). no_seat counts sessions the roster
 *  seats nowhere, so it is an upper bound on misses from unseated sessions (capmisses.go). */
export function missesSummary(spec: BriefSpec, src: BriefSources): { total: number | null; byLine: [string, number][]; byHarness: [string, number][]; note?: string } | null {
  const c: Ctx = { ev: src.evaluation.ok ? src.evaluation.data : null, two: null, src, spec }
  const rs = served(c, 'capability_misses')
  if (!rs) return null
  const measured = rs.filter(r => r.value != null)
  const note = rs.find(r => r.note)?.note
  if (!measured.length) return { total: null, byLine: [], byHarness: [], ...(note ? { note } : {}) }
  const desc = (m: Map<string, number>) => [...m.entries()].map(([k, v]) => [k, Math.round(v)] as [string, number]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  const byHarness = desc(sumBy(measured, 'harness'))
  return { total: byHarness.reduce((a, [, v]) => a + v, 0), byLine: desc(sumBy(measured, 'line')), byHarness }
}

/** services-current in its summary form (the station's card): sessions with every hook and skill main gives their
 *  harness, of those that reported; the median time a new one took to reach a session; the seated sessions that lack
 *  some, with what. Null parts are not measured. */
export function currentSummary(spec: BriefSpec, src: BriefSources): {
  reached: { full: number; reported: number } | null
  arrival: { median: number; pairs: number } | null
  lacking: { session: string; seat: string | null; lacks: string[] }[]
  mcp: { current: number; behind: number; unknown: number } | null
} {
  const c: Ctx = { ev: null, two: null, src, spec }
  const l = listsOf(c)
  const seatOf = seatIndex(c)
  const a = l ? arrivalOf(l.main, l.first, l.all) : null
  const lacking = (l?.all ?? []).flatMap(m => {
    const lacks = lacksOf(l!.main, m)
    if (!lacks?.length) return []
    const seat = [m.session, m.thread, m.sidebar].map(x => (x ? seatOf?.get(x.replace(/^thread:/, '')) : undefined)).find(Boolean)
    return [{ session: m.session, seat: seat ? (seat.title ?? seat.seat) : null, lacks }]
  })
  const s = src.mcpOverview?.ok ? src.mcpOverview.data.sessions : undefined
  return {
    reached: listsReached(c),
    arrival: a && a.pairs > 0 ? { median: a.median, pairs: a.pairs } : null,
    lacking,
    mcp: s ? { current: s.current ?? 0, behind: s.behind ?? 0, unknown: s.unknown ?? 0 } : null,
  }
}

export function serviceBlock(id: ServiceBlockId, spec: BriefSpec, src: BriefSources): Block {
  const c: Ctx = { ev: src.evaluation.ok ? src.evaluation.data : null, two: src.servicesTwoWindows?.ok ? src.servicesTwoWindows.data : null, src, spec }
  const b = blockOf(id, c)
  const why = b.columns.includes('Before') ? twoNote(c, id) : undefined
  return why ? { ...b, notes: [...(b.notes ?? []), why] } : b
}

function blockOf(id: ServiceBlockId, c: Ctx): Block {
  switch (id) {
    case 'services': return overview(c)
    case 'services-tools': return tools(c)
    case 'services-skills': return skillsBlock(c)
    case 'services-hooks': return hooksBlock(c)
    case 'services-guard': return guardBlock(c)
    case 'services-can': return canBlock(c)
    case 'services-actions': return actionsBlock(c)
    case 'services-outcomes': return outcomesBlock(c)
    case 'services-users': return usersBlock(c)
    case 'services-current': return currentBlock(c)
    case 'services-reach': return reachBlock(c.src.reach, c.src.mcpOverview, c.src.sessionManifests)
    case 'services-lines': return linesBlock(c)
    case 'services-gaps': return gapsBlock(c)
  }
}

/** The services blocks (Brief spec 3b): each works its card out from its table (serviceCard). */
export const SERVICES = blockModule({ ids: SERVICE_BLOCKS, readings: SERVICE_READINGS, build: serviceBlock, card: true })
