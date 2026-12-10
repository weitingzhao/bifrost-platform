/*
 * Foundation's own blocks (#brief?preset=foundation&line=0-foundation-decouple; SDK visibility plan 2026-12-07 §2.2,
 * for Base · Foundation): does anything of the line's domains hurt, and do its walls hold. The map's status
 * (GET /api/v1/catalog/status: lights, uses between domains, coverage) and the newest decoupling acceptance
 * (GET /api/v1/bus/acceptance). The line's API and MCP tools are drawn by
 * one template block for every line (line-capabilities, SDK capability alignment 2026-12-08 §三); the conclusion
 * carries only its Interface line (conclusion format v1, ADDING-A-BLOCK.md). The round and the waits stay the plan
 * blocks'. A read that failed or says it did not measure is
 * unknown, never 0 (LAW-8); what no read serves yet is listed as not measured, so it is not taken for fine.
 */

import { addressOf } from './engineReads'
import type { DomainReference, DomainStatusResponse, DomainStatusRow } from '@/domains/foundation/catalog/api/domainStatus'
import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, READ_MISS_TEXT, failKind, missCell, muted, notMeasured } from './briefCells'
import { interfaceLine } from './capabilityBlocks'
import type { CardException, CardSummary, ChartPart, Mark } from './cards/cardTypes'
import { blockModule } from './blockModule'

export const FOUNDATION_BLOCKS = defineBlocks('foundation-conclusion', 'foundation-walls')
export type FoundationBlockId = (typeof FOUNDATION_BLOCKS)[number]

/** The line and the domains its seat sits: the registry's. */
const ENTRY = UI_BLOCKS.find(b => b.id === 'foundation-conclusion')
export const FOUNDATION_LINE = ENTRY?.line ?? ''
export const FOUNDATION_DOMAINS = String(ENTRY?.params?.domains ?? '').split(',').filter(x => x)
const REPO = String(ENTRY?.params?.repo ?? '')

export const FOUNDATION_STATUS_PARTS = 'domains,references,references_to_base,inventory,off_map_by_domain'
export const foundationStatusPath = () => addressOf({ group: 'catalog', name: 'status', params: { parts: FOUNDATION_STATUS_PARTS } })

type Status = Omit<DomainStatusResponse, 'references'> & { references?: DomainReference[] | null }

export function foundationStatusOf(body: unknown): DomainStatusResponse {
  if (body == null || typeof body !== 'object' || !Array.isArray((body as DomainStatusResponse).domains)) throw new Error('domain status: incomplete answer')
  return body as DomainStatusResponse
}

const LIGHTS = ['alive', 'interfaces', 'boundary', 'fresh'] as const
const MARK: Record<string, Mark> = { good: 'done', problem: 'waiting', bad: 'idle' }
const href = (id: string) => `#brief?b=${id}&line=${FOUNDATION_LINE}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The evaluation reading the conclusion shows (0-foundation-decouple's charter §6; evalreadings/serverbypass.go). */
export const FOUNDATION_READINGS = ['server_assembly_bypass']
/** What Foundation is asked about that no read serves yet; each is asked of the line, not worked out here. */
export const FOUNDATION_NOT_SERVED: { what: string; why: string }[] = []

/** The newest foundation.acceptance.measured however old (GET /bus/acceptance; bus/acceptance/acceptance.go). */
export const FOUNDATION_ACCEPTANCE_PATH = addressOf({ group: 'bus', name: 'acceptance', params: {} })
export type AcceptanceReading = { recorded_at?: string; by?: string; ruler?: number; score?: string; items?: string[] | string; platform_commit?: string; read_at?: string }
/** reading is null before the first measurement. */
export type FoundationAcceptance = { reading: AcceptanceReading | null }

export function foundationAcceptanceOf(body: unknown): FoundationAcceptance {
  if (body == null || typeof body !== 'object' || !('reading' in body)) throw new Error('decoupling acceptance: incomplete answer')
  const r = (body as { reading: unknown }).reading
  if (r != null && typeof r !== 'object') throw new Error('decoupling acceptance: incomplete answer')
  return { reading: (r as AcceptanceReading | null) ?? null }
}

/** The ten items' states, whether the reading lists them or joins them with commas. */
const itemsOf = (x: AcceptanceReading['items']): string[] => (Array.isArray(x) ? x : typeof x === 'string' ? x.split(',') : []).map(i => String(i).trim()).filter(i => i)

/**
 * The score shows with its ruler: the ruler is Foundation's acceptance script, and scores of two versions do not
 * compare (acceptance.go). Unread or never measured is not measured, never 0. A measurement older than
 * ACCEPTANCE_FRESH_DAYS is out of date: the last score stays as a record, muted and without its items, and is not
 * the state now.
 */
export const ACCEPTANCE_FRESH_DAYS = 7
function acceptanceCell(r: Read<FoundationAcceptance> | undefined, now: number): Cell {
  if (!r || !r.ok) return missCell(r ? failKind(r.reason) : 'read-failed', r ? `decoupling acceptance: ${r.reason}` : 'decoupling acceptance not read')
  const a = r.data.reading
  if (!a || !a.score) return notMeasured('no acceptance measured yet')
  const items = itemsOf(a.items)
  const fail = items.map((x, i) => [x, i + 1] as const).filter(([x]) => x !== 'pass')
  const at = a.read_at || a.recorded_at || ''
  const when = at.slice(0, 10)
  const score = `${a.score}${a.ruler != null ? ` (ruler ${a.ruler})` : ''}`
  const days = Math.floor((now - Date.parse(at)) / 86_400_000)
  if (days >= ACCEPTANCE_FRESH_DAYS) return { ...muted(`out of date: measured ${plural(days, 'day')} ago · last ${score}`), sub: `measured ${when}` }
  return {
    // The items go in the text: the text face drops a long sub line.
    text: [score, fail.length ? `not passing: ${fail.map(([x, i]) => `#${i} ${x}`).join(', ')}` : items.length ? 'all items pass' : ''].filter(x => x).join(' · '),
    ...(when ? { sub: `measured ${when}` } : {}),
    ...(fail.length ? { tone: 'down' as const } : {}),
  }
}

type Miss = { kind: ReadMiss; why: string }
const missOf = (r: Read<unknown> | undefined, what: string): Miss =>
  !r ? { kind: 'read-failed', why: `${what} not read` } : r.ok ? { kind: 'not-measured', why: `${what} not measured` } : { kind: failKind(r.reason), why: `${what}: ${r.reason}` }

/** A pair that touches one of the line's domains; broken: a production import no contract registers, or one up the tiers. */
const touches = (r: DomainReference) => FOUNDATION_DOMAINS.includes(r.from) || FOUNDATION_DOMAINS.includes(r.to)
const broken = (r: DomainReference) => r.unregistered > 0 || r.wrong_way

type Bypass = { total: number | null; note?: string; byDomain: { domain: string; n: number }[] } | null
/** server_assembly_bypass as the readout serves it: the row without labels is the total, one row per domain. */
function bypassOf(src: BriefSources): Bypass {
  if (!src.evaluation?.ok) return null
  const rows = (src.evaluation.data.readings ?? []).filter(r => r.name === 'server_assembly_bypass')
  if (!rows.length) return null
  const total = rows.find(r => !r.labels || !Object.keys(r.labels).length)
  return {
    total: total?.value ?? null, ...(total?.note ? { note: total.note } : {}),
    byDomain: rows.filter(r => r.labels?.domain && r.value).map(r => ({ domain: r.labels!.domain!, n: r.value! })).sort((a, b) => b.n - a.n),
  }
}

type View = {
  status: Status | null; statusMiss: Miss
  rows: DomainStatusRow[]
  pairs: DomainReference[] | null; pairsMiss: Miss
}

function viewOf(src: BriefSources): View {
  const s = src.foundationStatus
  const status = s?.ok ? (s.data as Status) : null
  const refs = status?.references
  return {
    status, statusMiss: missOf(s, 'domain status'),
    rows: status ? status.domains.filter(d => FOUNDATION_DOMAINS.includes(d.id)) : [],
    pairs: Array.isArray(refs) ? refs.filter(touches) : null,
    pairsMiss: status ? { kind: 'not-measured', why: 'the domain graph was not measured' } : missOf(s, 'domain status'),
  }
}

/** How much this page cannot see: nothing wrong here is not nothing wrong. */
function offMapOf(v: View): string {
  const repo = v.status?.inventory?.find(x => x.repo === REPO && x.measured)
  const unclaimed = v.status?.off_map_by_domain ? v.status.off_map_by_domain.unclaimed ?? 0 : null
  return [
    repo ? `${plural(repo.off_map, 'file')} of ${REPO} on no row` : `files of ${REPO} on no row: not measured`,
    unclaimed == null ? 'off-map entries nobody claimed: not measured' : `${plural(unclaimed, 'off-map entry', 'off-map entries')} nobody claimed`,
  ].join(' · ')
}

const lightCell = (l: { value: string; why: string }): Cell => ({ text: l.value, sub: l.why, ...(l.value === 'good' ? {} : { tone: 'down' as const }) })

/** The server package's production imports that skip the domains' assembly entries: the charter's own aim is 0. */
function bypassCell(b: Bypass, src: BriefSources): Cell {
  if (!b) return src.evaluation?.ok ? notMeasured('the readout serves no server_assembly_bypass') : missCell(src.evaluation ? failKind(src.evaluation.ok ? '' : src.evaluation.reason) : 'read-failed', 'evaluation readings not read')
  if (b.total == null) return notMeasured(b.note ?? 'no point in the window')
  return { text: `${b.total} server imports past */assembly (aim 0)`, ...(b.byDomain.length ? { sub: b.byDomain.map(d => `${d.domain} ${d.n}`).join(' · ') } : {}), ...(b.total ? { tone: 'down' as const } : {}) }
}

function conclusionBlock(src: BriefSources, now: number): Block {
  const id = 'foundation-conclusion'
  const v = viewOf(src)
  const notGood = v.rows.flatMap(d => LIGHTS.filter(k => d[k].value !== 'good').map(k => ({ domain: d.id, k, light: d[k] })))
  const bad = v.pairs?.filter(broken) ?? []
  const lightsRead = v.rows.length > 0
  const acceptance = acceptanceCell(src.foundationAcceptance, now)

  const rows: Cell[][] = [
    ...(lightsRead
      ? v.rows.flatMap(d => LIGHTS.map((k): Cell[] => [{ text: `${d.id} ${k}` }, lightCell(d[k])]))
      : [[{ text: 'Lights' }, missCell(v.statusMiss.kind, v.statusMiss.why)]]),
    [{ text: 'Walls' }, v.pairs
      ? { text: bad.length ? `${plural(bad.length, 'pair')} broken of ${v.pairs.length}` : `all ${v.pairs.length} pairs hold`, ...(bad.length ? { tone: 'down' as const, sub: bad.map(r => `${r.from} → ${r.to}`).join(', ') } : {}) }
      : missCell(v.pairsMiss.kind, v.pairsMiss.why)],
    [{ text: 'Assembly bypass' }, bypassCell(bypassOf(src), src)],
    [{ text: 'Decoupling acceptance' }, acceptance],
    [{ text: 'Off the map' }, { text: offMapOf(v) }],
    ...FOUNDATION_NOT_SERVED.map((x): Cell[] => [{ text: x.what }, notMeasured(x.why)]),
  ]

  const wrong = notGood.length + bad.length
  const lead = [
    lightsRead ? (notGood.length ? notGood.map(x => `${x.domain} ${x.k} ${x.light.value}: ${x.light.why}`).join('; ') : `${v.rows.map(d => d.id).join(' and ')} good`) : `lights unknown (${READ_MISS_TEXT[v.statusMiss.kind]})`,
    v.pairs ? (bad.length ? `${plural(bad.length, 'wall pair')} broken` : 'walls hold') : `walls unknown (${READ_MISS_TEXT[v.pairsMiss.kind]})`,
  ].join(' · ')

  const unread = [...(lightsRead ? [] : [v.statusMiss.why]), ...(v.pairs ? [] : [v.pairsMiss.why])]
  const legend: ChartPart[] = [
    ...v.rows.flatMap(d => LIGHTS.map((k): ChartPart => ({ key: MARK[d[k].value] ?? 'none', label: `${d.id} ${k}`, value: 0, shown: d[k].value, title: d[k].why, href: href(id) }))),
  ]
  const exceptions: CardException[] = [
    ...bad.map(r => ({ key: 'idle' as const, text: `${r.from} → ${r.to}`, aside: r.wrong_way ? 'up the tiers' : `${r.unregistered} unregistered`, href: href('foundation-walls') })),
    ...notGood.map(x => ({ key: MARK[x.light.value] ?? ('todo' as const), text: `${x.domain} ${x.k}: ${x.light.value}`, aside: x.light.why, href: href(id) })),
  ].slice(0, 3)
  const known = lightsRead && v.pairs != null
  const card: CardSummary = {
    id, name: BLOCK_NAME.get(id) ?? id, scope: FOUNDATION_DOMAINS.join(' + '), at: new Date(now).toISOString(), every: '60 s', chart: null, href: href(id), source: 'system', size: 'hero', fit: true, legendTone: true,
    main: known ? { value: String(wrong), unit: 'not good', tone: wrong ? 'waiting' : 'done' } : { value: 'unknown', unit: 'not good' },
    say: known ? (wrong ? `${plural(notGood.length, 'light')} not good, ${plural(bad.length, 'wall pair')} broken.` : 'Lights good and walls hold.') : `${READ_MISS_TEXT[(lightsRead ? v.pairsMiss : v.statusMiss).kind]}.`,
    state: !known ? 'unmeasured' : wrong ? 'watch' : 'clear',
    exceptions, legend,
    side: [interfaceLine(src.capabilities, FOUNDATION_LINE), `Acceptance: ${acceptance.text}${acceptance.sub ? ` · ${acceptance.sub}` : ''}.`, `Off the map: ${offMapOf(v)}.`],
    ...(FOUNDATION_NOT_SERVED.length ? { owed: FOUNDATION_NOT_SERVED.map(x => x.what) } : {}),
    ...(unread.length ? { notMeasured: unread } : {}),
  }
  return {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['What', 'Reading'], cols: [{ width: '28%', wrap: 'word' }, { role: 'text', wrap: 'word' }], rows, lead,
    source: `the map: lights and uses between domains (GET ${foundationStatusPath()}); the decoupling acceptance (GET ${FOUNDATION_ACCEPTANCE_PATH})`,
    notes: [`Off the map: ${offMapOf(v)}. What is off the map is not seen here.`, ...(v.status?.stale ? ['The domain lights are older than three scan rounds.'] : [])],
    card,
  }
}

function wallsBlock(src: BriefSources, now: number): Block {
  const id = 'foundation-walls'
  const v = viewOf(src)
  const columns = ['From → to', 'Kind', 'Prod imports', 'Unregistered', 'Wrong way', 'Test imports', 'Events']
  const source = `uses between domains (GET ${foundationStatusPath()}, references)`
  const base = { id, name: BLOCK_NAME.get(id) ?? id, scope: FOUNDATION_DOMAINS.join(' + '), at: new Date(now).toISOString(), every: '60 s', chart: null, href: href(id), source: 'system' as const, size: 'm' as const, fit: true }
  if (!v.pairs) {
    const { kind, why } = v.pairsMiss
    return { id, title: BLOCK_NAME.get(id) ?? id, columns, rows: [], empty: `${READ_MISS_TEXT[kind]}: ${why}`, source, card: { ...base, main: { value: 'unknown', unit: 'broken' }, say: `${READ_MISS_TEXT[kind]}.`, state: 'unmeasured', exceptions: [], notMeasured: [why] } }
  }
  const pairs = [...v.pairs].sort((a, b) => Number(broken(b)) - Number(broken(a)) || (b.prod_imports ?? b.imports) - (a.prod_imports ?? a.imports) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
  const bad = pairs.filter(broken)
  const toBase = v.status?.references_to_base
  const rows: Cell[][] = pairs.map(r => [
    { text: `${r.from} → ${r.to}` }, { text: r.kind ?? 'import' }, { text: String(r.prod_imports ?? r.imports) },
    r.unregistered ? { text: String(r.unregistered), tone: 'down' as const } : { text: '0' },
    r.wrong_way ? { text: 'yes', tone: 'down' as const } : muted('no'),
    { text: String(r.test_imports ?? 0) }, { text: String(r.events ?? 0) },
  ])
  const baseNote = `Imports of a base domain ask no contract${typeof toBase === 'number' ? ` (${toBase} production imports of every base domain together)` : ''}, so who imports Foundation is not listed here; for one package ask get_package_users.`
  return {
    id, title: BLOCK_NAME.get(id) ?? id, columns, rows, source,
    lead: `${bad.length} broken of ${plural(pairs.length, 'pair')} touching ${FOUNDATION_DOMAINS.join(' or ')}`,
    ...(rows.length ? {} : { empty: `no use between domains touches ${FOUNDATION_DOMAINS.join(' or ')}` }),
    notes: [
      'Broken: a production import the imported domain\'s contract does not register, or one against the tiers.',
      'The walls that refuse are codeguard and repoguard in CI: a commit that breaks one does not reach main, so this reads 0 for long. A pair that is not 0 most often means a package the map has not registered (unregistered), not a broken wall.',
      baseNote,
      'Who owns a package, and whether one may import it: get_owner (repo, path) and get_package_users, or GET /api/v1/catalog/owner?repo=&path=.',
    ],
    card: {
      ...base,
      main: { value: String(bad.length), unit: `of ${pairs.length} pairs broken`, tone: bad.length ? 'idle' : 'done' }, met: { good: pairs.length - bad.length, of: pairs.length },
      say: bad.length ? 'An import no contract registers, or one up the tiers.' : 'Every use between domains is registered and goes down the tiers.',
      state: bad.length ? 'watch' : 'clear',
      exceptions: bad.slice(0, 3).map(r => ({ key: 'idle' as const, text: `${r.from} → ${r.to}`, aside: r.wrong_way ? 'up the tiers' : `${r.unregistered} unregistered`, href: href(id) })),
      zero: bad.length === 0,
    },
  }
}

export function foundationBlock(id: FoundationBlockId, src: BriefSources, now = Date.now()): Block {
  return id === 'foundation-walls' ? wallsBlock(src, now) : conclusionBlock(src, now)
}

/** The foundation blocks (Brief spec 3b): the conclusion reads the assembly-bypass scan. */
export const FOUNDATION = blockModule({ ids: FOUNDATION_BLOCKS, readings: { 'foundation-conclusion': FOUNDATION_READINGS, 'foundation-walls': [] }, build: (id, _spec, src) => foundationBlock(id, src), card: true })
