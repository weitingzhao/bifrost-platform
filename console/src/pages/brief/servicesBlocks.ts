import {
  type Block, type BriefSources, type Cell, type Evaluation, type HookSet, type Reading,
  NOT_READ_HERE_WHY, muted, notMeasured, notReadHere, rowsOf, sumOf, valueText,
} from './briefCells'
import type { BlockId, BriefSpec } from './briefSpec'

/*
 * The services the system gives agents, as blocks: what there is (catalogs), whether it is used and by whom (MCP
 * calls by tool and harness, skill runs, action records, boundary refusals), what it costs (failure ratios), and what
 * is not recorded at all. Each "not measured" names the record that is missing, so the blocks are also the list of
 * records still owed.
 */

export const SERVICE_BLOCKS = ['services', 'services-tools', 'services-skills', 'services-hooks', 'services-guard', 'services-can', 'services-actions', 'services-outcomes', 'services-users', 'services-current', 'services-gaps'] as const
export type ServiceBlockId = (typeof SERVICE_BLOCKS)[number]

export const SERVICE_READINGS: Record<ServiceBlockId, string[]> = {
  services: ['mcp_tool_calls', 'agent_actions', 'agent_actions_by_action', 'skill_calls', 'guard_blocks'],
  'services-tools': ['mcp_tool_calls', 'mcp_tool_failure_ratio', 'mcp_tool_last_called'],
  'services-skills': ['skill_calls'],
  'services-hooks': [],
  'services-guard': ['guard_blocks'],
  'services-can': [],
  'services-actions': ['agent_actions_by_action'],
  'services-outcomes': ['agent_actions'],
  'services-users': ['mcp_tool_calls'],
  'services-current': [],
  'services-gaps': [],
}

/** The counts whose window before is the two-window read less this one. */
export const TWO_WINDOW_READINGS = ['mcp_tool_calls', 'agent_actions', 'skill_calls', 'guard_blocks']

export const isServiceBlock = (id: BlockId): id is ServiceBlockId => (SERVICE_BLOCKS as readonly string[]).includes(id)

/** Records this platform does not keep unless it is PROD. */
const PROD_ONLY = new Set(['agent_actions', 'agent_actions_by_action', 'guard_blocks'])

// Records that do not exist yet: what each missing one would answer. Stated once here; the blocks cite them.
export const MISSING = {
  lastCall: 'mcp_tool_last_called is not served on this platform yet',
  answerSize: 'no record of each answer\'s size, which is what an agent pays to read it',
  callTime: 'no record of how long each MCP call takes',
  line: 'MCP calls record the harness, not the seat or line that called',
  perAction: 'agent_actions_by_action is not served on this platform yet',
  hookRuns: 'no record of each hook run: hosts report which hooks are set, and hooks send events only when they act',
  rightRefusal: 'no record says whether a refusal was right',
  notFound: 'find_capability does not record a search that found nothing',
  skillsCurrent: 'hosts report their skill and hook lists, but no reading compares them with main\'s',
  sessionLine: 'the engine serves no seat roster read, so a session is not named by its line',
  askedStation: 'letters to the station (roster:11-station) are not counted by any reading',
} as const

type Ctx = { ev: Evaluation | null; two: Evaluation | null; src: BriefSources; spec: BriefSpec }

const failed = (r: { ok: boolean; reason?: string } | undefined) => (r == null ? 'not read' : r.ok ? undefined : r.reason)
const notHere = (c: Ctx, name: string) => c.src.prodRecords === false && PROD_ONLY.has(name)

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

function overview(c: Ctx): Block {
  const cols = ['Service', 'Listed', 'In use', 'Uses', 'Before']
  const twoSum = (name: string): number | null => (c.two ? sumOf(rowsOf(c.two, name)) : null)
  const usesAndBefore = (name: string, what: string): [Cell, Cell] => {
    const rs = rows(c, name)
    if (!Array.isArray(rs)) return [rs, muted('–')]
    const now = sumOf(rs)
    if (now == null) return [notMeasured(rs[0]?.note), muted('–')]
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

  return {
    id: 'services', title: 'Services for agents', columns: cols, rows: out,
    source: 'Uses: MCP calls, skill runs, boundary refusals, action records · before: two windows less this one · each kind has its own block',
  }
}

function tools(c: Ctx): Block {
  const base = { id: 'services-tools' as const, title: 'MCP tools, most used first', columns: ['Tool', 'Calls', 'Before', 'Failed'], source: 'MCP tool catalog · mcp_tool_calls (by tool and harness) and mcp_tool_failure_ratio · before: two windows less this one · under each name: who called it, what it is for' }
  const rs = rows(c, 'mcp_tool_calls')
  const catalog = c.src.mcpTools?.ok ? c.src.mcpTools.data.tools : null
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: `calls not read: ${rs.title ?? rs.text}` }
  const calls = sumBy(rs, 'tool')
  const both = c.two ? sumBy(rowsOf(c.two, 'mcp_tool_calls'), 'tool') : null
  const fail = new Map((c.ev ? rowsOf(c.ev, 'mcp_tool_failure_ratio') : []).map(r => [r.labels?.tool ?? '?', r]))
  const byHarness = new Map<string, Map<string, number>>()
  for (const r of rs) {
    if (r.value == null || !r.labels?.tool) continue
    const m = byHarness.get(r.labels.tool) ?? new Map<string, number>()
    m.set(r.labels.harness ?? '?', (m.get(r.labels.harness ?? '?') ?? 0) + r.value)
    byHarness.set(r.labels.tool, m)
  }
  const lastRows = served(c, 'mcp_tool_last_called')
  const last = new Map((lastRows ?? []).filter(r => r.value != null && r.labels?.tool).map(r => [r.labels!.tool, r.value!]))
  const desc = new Map((catalog ?? []).map(t => [t.name, t.description]))
  const names = new Set([...(catalog ?? []).map(t => t.name), ...calls.keys()])
  const order = [...names].sort((a, b) => (calls.get(b) ?? 0) - (calls.get(a) ?? 0) || a.localeCompare(b))
  const unused = order.filter(n => (calls.get(n) ?? 0) === 0).length
  const out = order.map(n => {
    const k = calls.get(n) ?? 0
    const by = [...(byHarness.get(n) ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h).join(', ')
    // Under the name: when it was last called and by whom, then what it is for.
    const at = last.get(n)
    const sub = [at != null ? `last ${CT_TIME.format(new Date(at * 1000))}` : '', by, gist(desc.get(n))].filter(Boolean).join(' · ')
    return [
      { text: n, ...(sub ? { sub } : {}), ...(desc.get(n) ? { title: desc.get(n) } : {}) },
      num(k), beforeOf(k, both, n),
      k === 0 ? muted('–') : valueText(fail.get(n)),
    ] as Cell[]
  })
  const notes = [
    `${unused} of ${names.size} tools were not called in the window; they are listed last.`,
    lastRows ? 'Last call: to the minute, Chicago time (mcp_tool_last_called).' : `Last call: ${NOT_MEASURED_TEXT} — ${MISSING.lastCall}.`,
    `Size of each answer: ${NOT_MEASURED_TEXT} — ${MISSING.answerSize}.`,
    `Time per call: ${NOT_MEASURED_TEXT} — ${MISSING.callTime}.`,
  ]
  if (!catalog) notes.unshift(`Catalog not read (${failed(c.src.mcpTools) ?? 'not read'}): only called tools are listed.`)
  if (c.spec.domain) notes.unshift('Tools carry no domain in the catalog; every tool is listed.')
  return { ...base, rows: out, notes, ...(out.length ? {} : { empty: 'no tool in the catalog and none called' }) }
}

const NOT_MEASURED_TEXT = 'not measured'

function skillsBlock(c: Ctx): Block {
  const base = { id: 'services-skills' as const, title: 'Skills', columns: ['Skill', 'Runs', 'Before', 'Hosts'], source: 'skills the hosts report · skill_calls by skill · before: two windows less this one' }
  const rep = reported(c, h => h.skills)
  const rs = rows(c, 'skill_calls')
  const runs = Array.isArray(rs) ? sumBy(rs, 'skill') : null
  const measured = Array.isArray(rs) && rs.some(r => r.value != null)
  const both = c.two ? sumBy(rowsOf(c.two, 'skill_calls'), 'skill') : null
  const names = new Set([...(rep instanceof Map ? rep.keys() : []), ...(runs ? [...runs.keys()].filter(k => k !== '?') : [])])
  const order = [...names].sort((a, b) => (runs?.get(b) ?? 0) - (runs?.get(a) ?? 0) || a.localeCompare(b))
  const out = order.map(n => {
    const k = runs?.get(n) ?? 0
    return [
      { text: n },
      !Array.isArray(rs) ? rs : measured ? num(k) : notMeasured(rs[0]?.note),
      measured ? beforeOf(k, both, n) : muted('–'),
      rep instanceof Map ? (rep.has(n) ? { text: String(rep.get(n)) } : muted('0', 'no host reports it now')) : rep,
    ] as Cell[]
  })
  return {
    ...base, rows: out,
    notes: ['Runs are counted from the hosts\' heartbeats since 2026-12-04; a window before that reads 0.'],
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
  const base = { id: 'services-guard' as const, title: 'Boundary hook refusals', columns: ['Rule', 'Refused', 'Before'], source: 'guard_blocks by rule · before: two windows less this one' }
  const rs = rows(c, 'guard_blocks')
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: rs.text === 'not read here' ? `not read here: ${rs.title}` : `refusals not read: ${rs.title ?? rs.text}` }
  if (rs.length > 0 && rs.every(r => r.value == null)) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: ${rs[0]?.note ?? 'no value'}` }
  const now = byRule(rs)
  const both = c.two ? byRule(rowsOf(c.two, 'guard_blocks')) : null
  const names = new Set([...now.keys(), ...(both?.keys() ?? [])])
  const out = [...names].sort((a, b) => (now.get(b) ?? 0) - (now.get(a) ?? 0) || a.localeCompare(b)).map(n => [{ text: n }, num(now.get(n) ?? 0), beforeOf(now.get(n) ?? 0, both, n)])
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
  return { ...base, ...(uses ? { columns: [...base.columns, 'Uses'] } : {}), title: known ? `Platform actions · ${c.spec.domain}` : base.title, rows: out, notes, ...(out.length ? {} : { empty: 'the catalog lists no action' }) }
}

/** How an action is done at its catalog tier: B runs at once, C becomes a card, D a card only the Owner approves. */
export function howOf(tier: string): Cell {
  if (tier === 'B') return { text: 'direct', title: 'tier B: runs at once' }
  if (tier === 'C') return { text: 'card', title: 'tier C: becomes an approval card' }
  if (tier === 'D') return { text: 'Owner card', title: 'tier D: a card only the Owner approves' }
  return muted(tier || '?', 'a tier the page does not know')
}

function canBlock(c: Ctx): Block {
  const base = { id: 'services-can' as const, columns: ['Action', 'How', 'Owner'], source: 'action catalog (GET /api/v1/actions): resting tier and owning domain' }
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
  const both = c.two ? sumBy(rowsOf(c.two, 'agent_actions'), 'law') : null
  const of = (law: string, outcome: string) => measured.filter(r => r.labels!.law === law && r.labels!.outcome === outcome).reduce((s, r) => s + (r.value ?? 0), 0)
  const out = laws.map(l => {
    const total = measured.filter(r => r.labels!.law === l).reduce((s, r) => s + (r.value ?? 0), 0)
    const f = of(l, 'failed')
    return [{ text: l.replace(/^action catalog: /, ''), title: l }, num(of(l, 'done')), f > 0 ? { text: String(f), tone: 'down' as const } : num(0), num(of(l, 'refused')), beforeOf(total, both, l)]
  })
  return { ...base, rows: out }
}

function usersBlock(c: Ctx): Block {
  const base = { id: 'services-users' as const, title: 'Who calls the MCP tools', columns: ['Harness', 'Tools used', 'Calls', 'Before'], source: 'mcp_tool_calls by harness · before: two windows less this one' }
  const rs = rows(c, 'mcp_tool_calls')
  if (!Array.isArray(rs)) return { ...base, rows: [], empty: `calls not read: ${rs.title ?? rs.text}` }
  const calls = sumBy(rs, 'harness')
  const both = c.two ? sumBy(rowsOf(c.two, 'mcp_tool_calls'), 'harness') : null
  const tools = new Map<string, Set<string>>()
  for (const r of rs) if (r.value && r.labels?.tool) tools.set(r.labels.harness ?? '?', (tools.get(r.labels.harness ?? '?') ?? new Set()).add(r.labels.tool))
  const names = new Set([...calls.keys(), ...(both?.keys() ?? [])])
  const out = [...names].sort((a, b) => (calls.get(b) ?? 0) - (calls.get(a) ?? 0)).map(h => [{ text: h }, num(tools.get(h)?.size ?? 0), num(calls.get(h) ?? 0), beforeOf(calls.get(h) ?? 0, both, h)])
  return { ...base, rows: out, notes: [`Which lines: ${NOT_MEASURED_TEXT} — ${MISSING.line}.`], ...(out.length ? {} : { empty: 'no MCP call in either window' }) }
}

const CT_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** A session id as people can tell them apart: local_ and the first eight hex, or a harness id's first eight. */
export function shortSession(id: string): string {
  const m = /^(local_)?([0-9a-f]{8})/.exec(id)
  return m ? `${m[1] ?? ''}${m[2]}` : id.slice(0, 14)
}

function currentBlock(c: Ctx): Block {
  const base = { id: 'services-current' as const, title: 'Is each session\'s MCP current', columns: ['Session', 'Harness', 'Behind', 'Calls'], source: 'MCP overview (GET /api/v1/mcp/overview): each session\'s server code against main' }
  const o = c.src.mcpOverview
  if (!o?.ok) return { ...base, rows: [], empty: `not read: ${failed(o) ?? 'not read'}` }
  const s = o.data.sessions
  if (!s) return { ...base, rows: [], empty: `${NOT_MEASURED_TEXT}: the overview names no sessions` }
  const items = (s.items ?? []).slice().sort((a, b) => (b.behind ?? -1) - (a.behind ?? -1) || (b.calls ?? 0) - (a.calls ?? 0))
  const rows = items.map(i => [
    { text: shortSession(i.session), title: `${i.session}${i.last_seen ? ` · last seen ${CT_TIME.format(new Date(i.last_seen))} CT` : ''}` },
    i.harness ? { text: i.harness } : muted('–'),
    i.behind == null ? muted('unknown', 'its checkout\'s main is not known') : i.behind > 0 ? { text: String(i.behind), tone: 'down' as const, title: 'commits to mcp/platform/src it does not have' } : muted('0'),
    num(i.calls ?? 0),
  ])
  const since = s.since ? CT_TIME.format(new Date(s.since)) : null
  return {
    ...base, rows,
    lead: `${s.current ?? 0} current, ${s.behind ?? 0} behind, ${s.unknown ?? 0} unknown${since ? ` · calls since ${since} CT` : ''}`,
    notes: [
      ...(s.rule ? [`${s.rule[0].toUpperCase()}${s.rule.slice(1)}.`] : []),
      `Skills and hooks current: ${NOT_MEASURED_TEXT} — ${MISSING.skillsCurrent}.`,
      `Which line: ${NOT_MEASURED_TEXT} — ${MISSING.sessionLine}.`,
    ],
    ...(rows.length ? {} : { empty: 'no session has called since the platform started' }),
  }
}

function gapsBlock(): Block {
  return {
    id: 'services-gaps', title: 'What agents wanted and did not find', columns: ['Signal', 'Count'],
    rows: [
      [{ text: 'Searched for a capability, found none' }, notMeasured(MISSING.notFound)],
      [{ text: 'Asked the station how to do something' }, notMeasured(MISSING.askedStation)],
    ],
    source: 'no reading yet: each row names the record that is missing',
  }
}

export function serviceBlock(id: ServiceBlockId, spec: BriefSpec, src: BriefSources): Block {
  const c: Ctx = { ev: src.evaluation.ok ? src.evaluation.data : null, two: src.servicesTwoWindows?.ok ? src.servicesTwoWindows.data : null, src, spec }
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
    case 'services-gaps': return gapsBlock()
  }
}
