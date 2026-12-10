/*
 * Four more of the map's blocks, one for each class the map has something to say in (owner_said 2cb00c78, 12-09): the
 * scan (Now), how soon a commit is on the map (Health), what no domain names (Debt), what the fixes did (History).
 * Every number is the map's own: GET /catalog/status and /catalog/capabilities.
 */
import type { DomainStatusResponse } from '@/domains/foundation/catalog/api/domainStatus'
import { CT_DAY } from './briefKit'
import { type Block, type BriefSources, type Cell, muted } from './briefCells'
import type { CapStandard } from './capabilityBlocks'
import { type CardGauge, type CardSummary, gaugeMain } from './cards/cardTypes'
import { changedRows, movedFrom } from './mapDivision'
import type { MapCard } from './mapFace'
import type { ProgressDay } from './mapProgress'

type Status = DomainStatusResponse & { progress?: (ProgressDay & { kept_up?: { seconds: number; seen: number } | null })[] }
export type MoreId = 'map-scan' | 'map-kept-up' | 'map-unclaimed' | 'map-fixes'
/** The block's head, its card from the parts that are its own, and how it says a read is missing. */
export type MoreBase = {
  head: Pick<Block, 'id' | 'title'>
  href: string
  card: (rest: Pick<CardSummary, 'say' | 'exceptions'> & Partial<MapCard>) => MapCard
  unread: (b: Block, unit: string, reason: string) => Block
}
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const ageOf = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : s < 86_400 ? plural(Math.round(s / 3600), 'hour') : plural(Math.round(s / 86_400), 'day'))
const gauged = (gauge: CardGauge) => ({ gauge, main: gaugeMain(gauge) })
const reasonOf = (src: BriefSources) => { const s = src.mapStatus; return !s ? 'domain status not read' : s.ok ? '' : `domain status: ${s.reason}` }

/** The scan: every place the map reads, and how long reading it took. */
export function scanBlock(base: MoreBase, src: BriefSources, now: number): Block {
  const b0: Block = { ...base.head, columns: ['Place', 'Last scan', 'Took'], rows: [], source: 'the map\'s last scan round (GET /api/v1/catalog/status, round)', lead: 'Every place the map reads, and how long its last reading took.' }
  const s = src.mapStatus, round = s?.ok ? s.data.round : undefined
  if (!s?.ok || !round) { const why = reasonOf(src) || 'the status names no scan round'; return base.unread({ ...b0, empty: why }, 'places read', why) }
  const at = Date.parse(s.data.at ?? round.started), age = Math.max(0, (now - at) / 1000)
  const places = Object.entries(round.repos).sort((a, b) => b[1] - a[1]), failed = round.failed ?? []
  const names = [...new Set([...failed, ...places.map(([p]) => p)])], late = age > (s.data.fresh_within_seconds ?? 1800)
  const good = late ? 0 : names.length - failed.length, secs = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} s`
  const top = Math.max(...places.map(([, n]) => n), 0.001), slow = places.filter(([p]) => !failed.includes(p)).slice(0, 4)
  const stops = late ? [{ text: 'The scan', say: `the map has not been read for ${ageOf(age)}`, seconds: age, who: 'Map', note: 'no scan has finished' }]
    : failed.map(p => ({ text: p, say: `${p} could not be read`, seconds: age, who: 'Map', note: 'its last scan failed' }))
  const word = (p: string) => (failed.includes(p) ? 'failed' : late ? 'out of date' : 'read')
  return {
    ...b0, rows: names.map((p): Cell[] => [{ text: p }, { text: word(p), ...(word(p) === 'read' ? {} : { tone: 'down' as const }) }, round.repos[p] == null ? muted('–') : { text: secs(round.repos[p]) }]),
    card: base.card({
      ...gauged({ good, of: names.length, what: 'places read', was: null }),
      say: late ? `No scan has finished for ${ageOf(age)}.` : `${failed.length ? `${failed.join(', ')} could not be read` : 'Every place was read'} ${ageOf(age)} ago, in ${secs(round.seconds)}.`,
      exceptions: stops.slice(0, 3).map(x => ({ key: 'idle' as const, text: x.text, aside: x.note, href: base.href })), stops,
      mapFace: {
        rows: [...failed.map(p => ({ text: p, note: 'its last scan failed', bad: true })), ...slow.map(([p, n]) => ({ text: p, share: n / top, aside: secs(n) }))],
        rest: { label: 'Faster', names: places.filter(([p]) => !failed.includes(p)).slice(4).map(([p]) => p) },
      },
    }),
  }
}

/** A commit is on the map within this many seconds: two scan rounds of ten minutes. */
const KEPT_UP = 1200
/** The map's first whole day of it (UTC, as it cuts days): the day it shipped also counts commits from before. */
const KEPT_UP_FROM = '2026-12-11'
/** How soon a new commit on main is on the map: the day's longest wait, each day. A day with no commit has none. */
export function keptUpBlock(base: MoreBase, src: BriefSources): Block {
  const b0: Block = { ...base.head, columns: ['Day', 'Longest wait', 'Commits'], rows: [], source: 'each day\'s longest wait from landing on main to the map (GET /api/v1/catalog/status, progress kept_up)', lead: 'How long the slowest commit of each day waited, from landing on main until the map had read it.' }
  const s = src.mapStatus
  if (!s?.ok) return base.unread({ ...b0, empty: reasonOf(src) }, 'days kept up', reasonOf(src))
  const days = ((s.data as Status).progress ?? []).flatMap(d => (d.kept_up?.seen && d.date >= KEPT_UP_FROM ? [{ date: d.date, ...d.kept_up }] : []))
  if (!days.length) { const why = 'the map keeps no day of it yet'; return base.unread({ ...b0, empty: `not measured: ${why}` }, 'days kept up', why) }
  const min = (n: number) => Math.round(n / 60), bad = days.filter(d => d.seconds > KEPT_UP), last = days.at(-1)!
  const day = (d: string) => CT_DAY.format(new Date(`${d}T18:00:00Z`)), gauge = { good: days.length - bad.length, of: days.length, what: 'days kept up', was: null }
  return {
    ...b0, rows: [...days].reverse().map((d): Cell[] => [{ text: day(d.date) }, { text: `${min(d.seconds)} min`, ...(d.seconds > KEPT_UP ? { tone: 'down' as const } : {}) }, { text: String(d.seen) }]),
    card: base.card({
      ...gauged(gauge), say: `The slowest commit on ${day(last.date)} took ${min(last.seconds)} min to reach the map.`,
      exceptions: [...bad].reverse().slice(0, 3).map(d => ({ key: 'waiting' as const, text: day(d.date), aside: `${min(d.seconds)} min`, href: base.href })),
      face: { kind: 'vitals', rows: [{ id: 'wait', name: 'Longest wait', normal: `under ${min(KEPT_UP)} min`, limit: min(KEPT_UP), side: 'under', points: days.map(d => ({ label: day(d.date), value: min(d.seconds) })), value: `${min(last.seconds)} min`, out: last.seconds > KEPT_UP }] },
    }),
  }
}

/** The standard that counts the routes no domain names. */
const ROUTES = 'S20'
type Loose = { live: number; none: number; loose: string[] }
/** Every MCP tool and route no domain's contract names: each has to be written into one. */
export function unclaimedBlock(base: MoreBase, src: BriefSources, tools: Loose | null): Block {
  const b0: Block = { ...base.head, columns: ['What', 'How many', 'Who writes it'], rows: [], source: 'the MCP tools no contract names (GET /api/v1/catalog/status, agent_services and checks) · the routes (GET /api/v1/catalog/capabilities, standard S20)', lead: 'Every MCP tool and every route belongs to a domain\'s contract. These are in none, so nobody answers for them.' }
  const c = src.capabilities, s20: (CapStandard & { by_domain?: Record<string, number> }) | undefined = c?.ok ? c.data.standard?.find(x => x.id === ROUTES) : undefined
  const missing = [...(tools ? [] : [reasonOf(src) || 'MCP tools not measured']), ...(s20?.measured && s20.value != null ? [] : [c?.ok ? 'routes not measured' : c ? `capabilities: ${c.reason}` : 'capabilities not read'])]
  if (!tools || s20?.value == null || missing.length) return base.unread({ ...b0, empty: missing.join('; ') }, 'owed', missing.join('; '))
  const by = Object.entries(s20.by_domain ?? {}).sort((a, b) => b[1] - a[1]), rest = s20.value - by.reduce((n, [, x]) => n + x, 0)
  const groups = [
    ...(tools.none ? [{ text: 'MCP tools', n: tools.none, who: 'no domain yet', title: tools.loose.join(', ') }] : []),
    ...by.map(([d, n]) => ({ text: `Routes, ${d}`, n, who: d, title: '' })),
    ...(rest > 0 ? [{ text: by.length ? 'Routes, other' : 'Routes', n: rest, who: 'no domain yet', title: s20.why ?? '' }] : []),
  ].sort((a, b) => b.n - a.n)
  const owing = tools.none + s20.value, of = s20.of == null ? null : tools.live + s20.of
  return {
    ...b0, rows: [...groups.map((g): Cell[] => [{ text: g.text }, { text: String(g.n) }, muted(g.who)]), ...(tools.loose.length ? [[{ text: 'The MCP tools by name', head: true }] as Cell[], ...tools.loose.map((t): Cell[] => [{ text: t }, muted('–'), muted('no domain yet')])] : [])],
    card: base.card({
      ...(of == null ? { main: { value: String(owing), unit: 'owed' } } : gauged({ good: of - owing, of, what: 'MCP tools and routes in a domain', was: null })),
      say: owing ? `${plural(tools.none, 'MCP tool')} and ${plural(s20.value, 'route')} are in no domain.` : 'Every MCP tool and route is in a domain.', owing,
      exceptions: groups.slice(0, 3).map(g => ({ key: 'waiting' as const, text: g.text, aside: String(g.n), href: base.href, ...(g.title ? { title: g.title } : {}) })),
      mapFace: { rows: groups.map(g => ({ text: g.text, bricks: g.n, aside: String(g.n), ...(g.title ? { title: g.title } : {}) })) }, zero: owing === 0,
    }),
  }
}

/** How many days back a fix is looked at: the week History counts. */
const FIX_DAYS = 7
/** What the fixes did: each standard that was short of its aim and moved this week, and how far it got. */
export function fixesBlock(base: MoreBase, src: BriefSources, now: number): Block {
  const b0: Block = { ...base.head, columns: ['What', 'Now', 'Before', 'Aim', 'Handed out', 'Gap'], rows: [], wide: true, source: 'the map\'s standards and each domain\'s size, with the changes it keeps (GET /api/v1/catalog/capabilities, /catalog/status)', lead: 'Every number of the map that was short of its aim and moved this week: what it was, what it is, and whether it got there.' }
  const c = src.capabilities
  if (!c?.ok || !c.data.standard?.length) { const why = !c ? 'capabilities not read' : c.ok ? 'the map serves no standards yet' : `capabilities: ${c.reason}`; return base.unread({ ...b0, empty: why }, 'came true', why) }
  // Every standard counts what is wrong, so lower is better. One that began the week at its aim had nothing to fix.
  const fixes = c.data.standard.flatMap(x => {
    const first = movedFrom(x.steps, now, FIX_DAYS)
    if (!first || x.value == null || first.from <= x.target) return []
    return [{ x, from: first.from, to: x.value, verdict: x.value <= x.target ? 'met' as const : x.value < first.from ? 'partly' as const : 'missed' as const }]
  })
  const met = fixes.filter(f => f.verdict === 'met').length, short = fixes.filter(f => f.verdict !== 'met')
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  const text = (f: (typeof fixes)[number]) => `${cap(f.x.title)}: ${f.from} to ${f.to}${f.verdict === 'met' ? '' : `, aim ${f.x.target}`}`
  return {
    ...b0, rows: changedRows(src, now, FIX_DAYS),
    card: base.card({
      ...(fixes.length ? gauged({ good: met, of: fixes.length, what: 'fixes came true', was: null }) : { main: { value: '–', unit: 'no fix this week' } }),
      say: !fixes.length ? 'Nothing that was short of its aim moved this week.' : short.length ? `${short.map(f => `${cap(f.x.title)} went from ${f.from} to ${f.to}`).join(' · ')}.` : 'Every one reached its aim.',
      exceptions: short.slice(0, 3).map(f => ({ key: 'waiting' as const, text: f.x.title, aside: `${f.from} to ${f.to}`, href: base.href })),
      verdicts: fixes.map(f => ({ id: f.x.id, text: text(f), domain: 'map', verdict: f.verdict })),
    }),
  }
}
