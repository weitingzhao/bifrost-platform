/*
 * What each class says in the lobby's one frame: its number, its sentence, a word for each domain, the three slots
 * beside it, and what its own drawing needs. Each is worked out for every domain or for one; a read that is missing is
 * said, never counted as none. The page draws these and works nothing out.
 */

import type { CardSummary } from './cards/cardTypes'
import { gradeOf, movedBy, shareText } from './cards/cardTypes'
import type { BandKind } from './blockRegistry'
import { BLOCK_GOAL, CLASS_BY_ID, KIND_OF } from './blockRegistry'
import type { Evaluation, Read } from './briefCells'
import type { LedgerLines } from './linesBlocks'
import type { LineDebt } from './lineDebt'
import { LOBBY_DOMAINS, DOMAIN_BY_ID, type LobbyDomain, type Person, domainOfSeat } from './lobbyDomains'
import { span } from './Cast'

const DAY = 86_400_000

/** The telemetry rows the check-up of the nodes is drawn from. */
export type NodeRow = { metric: string; node: string; value: number }
/** One line's current round as its ledger dates it. */
export type RoundDates = { started: number | null; due: number | null }
export type LobbyData = {
  now: number
  /** Cards by the reader that read them: ci, lines, you, and health:<domain>. undefined: still reading. */
  cards: ReadonlyMap<string, { cards: CardSummary[]; why: string | null }>
  people: ReadonlyMap<string, Person>
  lines?: Read<LedgerLines>
  rounds: ReadonlyMap<string, RoundDates>
  titles: ReadonlyMap<string, string>
  debt?: Read<LineDebt>
  verdicts?: Read<Evaluation>
  nodes?: Read<NodeRow[]>
}

export type Tone = 'bad' | 'warn' | 'ok'
export type Slot = { head: 'Worst' | 'Better or worse' | 'Who moves it'; value: string; note: string; unmeasured?: boolean }
export type Widget = { id: string; name: string; value: string; href: string }
export type Run = { id: string; text: string; title?: string; station: number; seconds: number | null; state: 'moving' | 'waiting' | 'stopped'; note?: string }
export type Heard = { id: string; name: string; domain: string | null; minutes: number; state: 'live' | 'quiet' | 'stopped' }
export type HealthRow = { id: string; name: string; goal: string; href: string; value: string; share: number | null; was: number | null; met: boolean | null; say: string }
export type Vital = { id: string; name: string; normal: string | null; limit: number | null; side: 'above' | 'under'; points: { label: string; value: number | null }[]; value: string; out: boolean }
export type RoundRow = { line: string; name: string; domain: string | null; delivered: number; total: number; started: number | null; due: number | null; lateMs: number; href: string }
export type DebtRow = { id: string; domain: string | null; days: number | null; urgent: boolean; title: string }
export type Verdict = { id: string; text: string; domain: string | null; verdict: 'met' | 'partly' | 'missed' | 'unread' }
export type Body =
  | { kind: 'now'; stations: string[]; runs: Run[]; more: number; none: string; heard: Heard[] }
  | { kind: 'health'; name: string; vitals: Vital[]; rows: HealthRow[]; nodes: { node: string; cells: { text: string; share: number; out: boolean }[] }[] }
  | { kind: 'build'; rounds: RoundRow[]; none: string }
  | { kind: 'debt'; rows: DebtRow[]; undated: number }
  | { kind: 'history'; verdicts: Verdict[]; prod: { met: number; partly: number; booked: number; unchecked: number } | null }
export type ClassView = {
  kind: BandKind
  /** reading: a read it needs has not answered; why: one failed. */
  reading: boolean
  why: string | null
  /** The tab's number, the band's (with a small unit), its colour; wrong: the tab wears the red dot. */
  tab: string; big: string; unit?: string; tone?: Tone; wrong: boolean
  what: string; say: string
  words: ReadonlyMap<string, string>
  slots: Slot[]
  widgets: Widget[]
  body: Body | null
}

const NM = 'Not measured'
const slot = (head: Slot['head'], value: string | null, note: string): Slot => (value == null ? { head, value: NM, note, unmeasured: true } : { head, value, note })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const within = (dom: string | null) => (x: { domain: string | null }) => dom == null || x.domain === dom
const nameOf = (id: string | null) => (id ? DOMAIN_BY_ID.get(id)?.name ?? id : '')
const ago = (s: number) => { const t = span(s); return t.endsWith(' d') ? plural(parseInt(t), 'day') : t.endsWith('h') ? plural(parseInt(t), 'hour') : `${parseInt(t)} min` }
const widgetOf = (c: CardSummary): Widget => ({ id: c.id, name: c.tab ?? c.name, value: c.state === 'unmeasured' ? 'not read' : `${c.main.value}${c.main.unit && c.main.unit.length < 12 ? ` ${c.main.unit}` : ''}`, href: c.href })
const perDomain = <T extends { domain: string | null }>(rows: readonly T[], word: (rows: T[], d: LobbyDomain) => string | null): Map<string, string> =>
  new Map(LOBBY_DOMAINS.flatMap(d => { const own = rows.filter(r => r.domain === d.id); const w = own.length ? word(own, d) : null; return w ? [[d.id, w] as const] : [] }))
const empty = (kind: BandKind, over: Partial<ClassView>): ClassView => ({ kind, reading: false, why: null, tab: '–', big: '–', wrong: false, what: '', say: '', words: new Map(), slots: [slot('Worst', null, ''), slot('Better or worse', null, ''), slot('Who moves it', null, '')], widgets: [], body: null, ...over })
/** Not answered yet, or not read: the frame stands with the reason in it. */
const missing = (kind: BandKind, reads: (Read<unknown> | undefined)[]): ClassView | null => {
  if (reads.some(r => r === undefined)) return empty(kind, { reading: true, what: 'Reading the system' })
  const bad = reads.find(r => r && !r.ok) as { ok: false; reason: string } | undefined
  return bad ? empty(kind, { why: bad.reason, what: 'not read', say: bad.reason }) : null
}

type Board = { stations: string[]; runs: Run[] }
const boardOf = (cards: readonly CardSummary[]): Board => {
  const faces = cards.flatMap(c => (c.face?.kind === 'stations' ? [c.face] : []))
  return { stations: faces[0]?.stations ?? [], runs: faces.flatMap(f => f.runs) as Run[] }
}
const bare = (id: string) => id.replace(/^(?:mail-)?(?:thread:)?/, '')

/* ---------- Now ---------- */
function nowView(d: LobbyData, dom: string | null): ClassView {
  const ci = d.cards.get('ci'), lines = d.cards.get('lines'), you = d.cards.get('you')
  if (!ci || !lines || !you) return empty('now', { reading: true, what: 'Reading the system' })
  const way = boardOf(ci.cards), team = boardOf(lines.cards), asks = boardOf(you.cards)
  const all = [...way.runs.map(r => ({ ...r, domain: 'ci' as string | null, at: way.stations[r.station] ?? '', mail: false })), ...team.runs.map(r => ({ ...r, domain: d.people.get(bare(r.id))?.domain ?? null, at: team.stations[r.station] ?? '', mail: true }))]
  const here = all.filter(within(dom))
  const stopped = here.filter(r => r.state === 'stopped').sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0))
  const moving = here.filter(r => r.state === 'moving').length
  const wants = dom == null ? asks.runs : []
  const said = (r: (typeof all)[number]) => (r.mail ? `${r.text} has not answered for ${ago(r.seconds ?? 0)}` : `${r.text} has been stuck at ${r.at} for ${ago(r.seconds ?? 0)}`)
  const words = perDomain(all.filter(r => r.state !== 'waiting'), own => { const s = own.filter(r => r.state === 'stopped').length; return s ? `${s} stopped` : `${own.length} moving` })
  const prod = [...d.cards.values()].flatMap(x => x.cards).flatMap(c => (c.face?.kind === 'vitals' ? c.face.rows : [])).find(r => r.id === 'main-to-prod')
  const days = (prod?.points ?? []).filter(p => p.value != null)
  const [before, last] = days.slice(-2)
  const faster = before && last ? last.value! < before.value! : null
  const board = dom == null || dom === 'ci' ? { stations: way.stations, runs: way.runs, none: 'Nothing is on the way to PROD' } : { stations: team.stations, runs: team.runs.filter(r => d.people.get(bare(r.id))?.domain === dom), none: `No ${nameOf(dom)} session is working or waiting` }
  const RANK = { stopped: 0, moving: 1, waiting: 2 }
  const runs = [...board.runs].sort((a, b) => RANK[a.state] - RANK[b.state] || (b.seconds ?? 0) - (a.seconds ?? 0))
  const down = new Set(team.runs.filter(r => r.state === 'stopped').map(r => bare(r.id))), live = new Set(team.runs.filter(r => r.state === 'moving').map(r => bare(r.id)))
  const heard: Heard[] = [...d.people.values()].flatMap(p => {
    if (!p.heard && !live.has(p.thread)) return []
    const minutes = live.has(p.thread) ? 0 : Math.max(0, (d.now - Date.parse(p.heard!)) / 60_000)
    return minutes > 1440 && !down.has(p.thread) ? [] : [{ id: p.thread, name: p.name, domain: p.domain, minutes, state: live.has(p.thread) ? 'live' as const : down.has(p.thread) ? 'stopped' as const : 'quiet' as const }]
  })
  const n = stopped.length
  return empty('now', {
    tab: n ? String(n) : String(moving), big: n ? String(n) : String(moving), wrong: n > 0, ...(n ? { tone: 'bad' as const } : {}),
    what: n ? 'stopped' : 'moving',
    say: n ? `${stopped.slice(0, 2).map(said).join(', and ')}.` : `Nothing${dom ? ` in ${nameOf(dom)}` : ''} is stopped.`,
    words,
    slots: [
      n ? slot('Worst', `${stopped[0]!.text}, ${ago(stopped[0]!.seconds ?? 0)}`, stopped[0]!.mail ? 'letters unread, no sign of life' : `stuck at ${stopped[0]!.at}`) : slot('Worst', 'Nothing stopped', `${plural(moving, 'thing')} moving`),
      dom != null && dom !== 'ci' ? slot('Better or worse', null, 'no earlier count of its stops is kept') : slot('Better or worse', faster == null ? null : `Release is ${faster ? 'faster' : 'slower'}`, faster == null ? 'too few releases to compare' : `main to PROD ${ago(last!.value!)} on ${last!.label}, ${ago(before!.value!)} on ${before!.label}`),
      wants.length ? slot('Who moves it', 'You', `${plural(wants.length, 'card')} ${wants.length === 1 ? 'waits' : 'wait'} on you, the oldest ${ago(Math.max(...wants.map(r => r.seconds ?? 0)))}`) : n ? slot('Who moves it', stopped[0]!.mail ? stopped[0]!.text : nameOf(stopped[0]!.domain), you.cards.some(c => c.state === 'unmeasured') ? 'what waits on you was not read' : 'no card waits on you') : slot('Who moves it', 'Nobody has to', 'no card waits on you'),
    ],
    widgets: (dom == null ? [...ci.cards, ...lines.cards, ...you.cards] : dom === 'ci' ? ci.cards : lines.cards).map(widgetOf),
    body: { kind: 'now', stations: board.stations, runs: runs.slice(0, 5), more: Math.max(0, runs.length - 5), none: board.none, heard },
  })
}

/* ---------- Health ---------- */
const metOf = (c: CardSummary): boolean | null => (c.reading || c.state === 'unmeasured' ? null : c.gauge ? c.gauge.of > 0 && c.gauge.good >= c.gauge.of : c.state === 'clear')
const shareOf = (c: CardSummary): number | null => (c.gauge && c.gauge.of ? c.gauge.good / c.gauge.of : null)
export const healthCards = (cards: readonly CardSummary[]) => cards.filter(c => KIND_OF.get(c.id) === 'health' && !c.id.endsWith('-conclusion'))
const NODE_COLUMNS: { metric: string; limit: number | null; text: (v: number) => string }[] = [
  { metric: 'compute_load_per_cpu_p99', limit: 1.5, text: v => `${v.toFixed(2)}×` },
  { metric: 'compute_oom_kills', limit: 0, text: v => String(Math.round(v)) },
  { metric: 'compute_cpu_pressure_p99', limit: null, text: v => `${(v * 100).toFixed(1)}%` },
  { metric: 'compute_memory_pressure_max', limit: null, text: v => `${(v * 100).toFixed(1)}%` },
]
export const NODE_HEADS = ['Load per CPU', 'Out-of-memory kills', 'CPU pressure', 'Memory pressure']
function nodesOf(rows: readonly NodeRow[]): Extract<Body, { kind: 'health' }>['nodes'] {
  const names = [...new Set(rows.filter(r => r.metric === 'compute_cpu_pressure_p99').map(r => r.node))].sort()
  const of = (m: string) => new Map(rows.filter(r => r.metric === m).map(r => [r.node, r.value]))
  return names.map(node => ({
    node: node.replace(/^ubt-/, ''),
    cells: NODE_COLUMNS.map(c => { const all = of(c.metric), v = all.get(node); const max = Math.max(...all.values(), 1e-9); return v == null ? { text: '–', share: 0, out: false } : { text: c.text(v), share: v / max, out: c.limit != null && Math.round(v * 1000) / 1000 > c.limit } }),
  }))
}
function healthView(d: LobbyData, dom: string | null): ClassView {
  const read = LOBBY_DOMAINS.filter(x => x.preset && d.cards.has(`health:${x.id}`)).map(x => ({ d: x, cards: healthCards(d.cards.get(`health:${x.id}`)!.cards), why: d.cards.get(`health:${x.id}`)!.why }))
  const scored = read.map(x => ({ ...x, of: x.cards.filter(c => metOf(c) != null).length, at: x.cards.filter(c => metOf(c) === true).length }))
  const waiting = HEALTH_DOMAINS.filter(x => !d.cards.has(`health:${x.id}`))
  const words = new Map(scored.flatMap(x => (x.of ? [[x.d.id, shareText({ good: x.at, of: x.of })] as const] : [])))
  if (!scored.some(x => x.of) && waiting.length) return empty('health', { reading: true, what: 'Reading the system', words })
  if (dom != null && !scored.some(x => x.d.id === dom && x.of)) {
    const r = scored.find(x => x.d.id === dom)
    const why = waiting.some(x => x.id === dom) ? 'Still reading.' : r?.why ?? `${nameOf(dom)} has no health widget that could be read.`
    return empty('health', { words, what: 'not measured', say: why, tab: shareText({ good: 0, of: 1 }) })
  }
  const here = scored.filter(x => x.of && (dom == null || x.d.id === dom))
  const of = here.reduce((n, x) => n + x.of, 0), at = here.reduce((n, x) => n + x.at, 0)
  const worst = [...here].sort((a, b) => a.at / a.of - b.at / b.of || b.of - b.at - (a.of - a.at))[0]!
  const off = worst.cards.filter(c => metOf(c) === false).sort((a, b) => (shareOf(a) ?? 2) - (shareOf(b) ?? 2))
  const first = off[0]
  const moved = here.flatMap(x => x.cards).flatMap(c => { const m = c.gauge ? movedBy(c.gauge) : null; return m && m.dir !== 'none' ? [{ c, m }] : [] })
  const down = moved.find(x => x.m.dir === 'down') ?? moved[0]
  const grade = gradeOf({ good: at, of })
  const dark = here.reduce((n, x) => n + x.cards.filter(c => metOf(c) == null).length, 0)
  const vitals = worst.cards.flatMap(c => (c.face?.kind === 'vitals' ? c.face.rows.map(r => ({ id: `${c.id}-${r.id}`, name: r.name, normal: r.normal, limit: r.limit, side: r.side, points: r.points, value: r.value, out: r.out })) : []))
  const trended = new Set(worst.cards.filter(c => c.face?.kind === 'vitals').map(c => c.id))
  const rows: HealthRow[] = worst.cards.filter(c => !trended.has(c.id)).sort((a, b) => Number(metOf(a) ?? 0.5) - Number(metOf(b) ?? 0.5)).map(c => ({ id: c.id, name: c.tab ?? c.name, goal: BLOCK_GOAL.get(c.id) ?? '', href: c.href, value: metOf(c) == null ? 'not read' : `${c.main.value}${c.main.unit && !c.gauge ? ` ${c.main.unit}` : ''}`, share: shareOf(c), was: c.gauge?.was && c.gauge.was.of ? c.gauge.was.good / c.gauge.was.of : null, met: metOf(c), say: c.say }))
  const v = Math.min(99, Math.round((at / of) * 100))
  return empty('health', {
    tab: shareText({ good: at, of }), big: at === of ? '100' : String(v), unit: '%', wrong: at < of, tone: grade.key === 'done' ? 'ok' : grade.key === 'idle' ? 'warn' : 'bad',
    what: `${at} of ${of} widgets at their goal${dark ? `, ${dark} not read` : ''}`,
    say: first ? `${dom == null ? `${worst.d.name} is the furthest off: ` : `${first.tab ?? first.name}: `}${first.say.split(/[;·]/)[0]!.trim()}.`.replace(/\.\.$/, '.') : 'Everything measured is at its goal.',
    words,
    slots: [
      first ? slot('Worst', first.exceptions[0] ? `${first.exceptions[0].text}` : `${first.tab ?? first.name}, ${first.main.value}`, first.exceptions[0]?.aside || `${worst.d.name}, ${first.tab ?? first.name}`) : slot('Worst', 'Nothing is off', `${at} of ${of} at goal`),
      down ? slot('Better or worse', `${down.c.tab ?? down.c.name} is ${down.m.dir === 'up' ? 'better' : 'worse'}`, down.m.title) : slot('Better or worse', null, 'no earlier value is kept'),
      first ? slot('Who moves it', `${worst.d.name} line`, 'no record says whether it is being fixed') : slot('Who moves it', 'Nobody has to', 'nothing is off its goal'),
    ],
    widgets: here.flatMap(x => [...x.cards].sort((a, b) => Number(metOf(a) ?? 1) - Number(metOf(b) ?? 1))).slice(0, 12).map(widgetOf),
    body: { kind: 'health', name: worst.d.name, vitals, rows, nodes: worst.d.id === 'compute' && d.nodes?.ok ? nodesOf(d.nodes.data) : [] },
  })
}
/** The domains whose page has a health widget. */
export const HEALTH_DOMAINS = LOBBY_DOMAINS.filter(d => d.preset && ['ci', 'compute', 'map', 'sdk', 'station', 'bus', 'foundation', 'law'].includes(d.id))

/* ---------- Build ---------- */
function buildView(d: LobbyData, dom: string | null): ClassView {
  const gone = missing('build', [d.lines])
  if (gone) return gone
  const lines = (d.lines as { ok: true; data: LedgerLines }).data.lines
  const all: RoundRow[] = lines.flatMap(l => {
    const r = l.current_round
    if (!r?.items_total) return []
    const at = d.rounds.get(l.id)
    const left = r.items_total - (r.items_delivered ?? 0)
    const due = at?.due ?? null
    const domain = domainOfSeat(l.id)
    const base = nameOf(domain) || l.id
    return [{ line: l.id, name: base, domain, delivered: r.items_delivered ?? 0, total: r.items_total, started: at?.started ?? null, due, lateMs: due != null && left > 0 && due < d.now ? d.now - due : 0, href: `#brief?preset=plan&line=${encodeURIComponent(l.id)}` }]
  })
  // Two rounds of one domain: the second takes its line's short name.
  const seen = new Map<string, number>()
  for (const r of all) { const k = seen.get(r.name) ?? 0; seen.set(r.name, k + 1); if (k) r.name = r.line.replace(/^[\d-]+/, '').replace(/-(brief|ui)$/, ' agent').replace(/^(\w)/, x => x.toUpperCase()) }
  const words = perDomain(all, own => `${own.reduce((n, r) => n + r.delivered, 0)} / ${own.reduce((n, r) => n + r.total, 0)}`)
  const here = all.filter(within(dom))
  const tabOf = (rs: RoundRow[]) => { const t = rs.reduce((n, r) => n + r.total, 0); return t ? `${Math.min(99.4, (rs.reduce((n, r) => n + r.delivered, 0) / t) * 100).toFixed(0)}` : null }
  const daily = (d.lines as { ok: true; data: LedgerLines }).data.daily as { day: string; items_done?: number }[] | undefined
  const [prev, last] = (daily ?? []).filter(x => x.items_done != null).slice(-3, -1)
  const day = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const noRound = lines.filter(l => !l.current_round && (dom == null || domainOfSeat(l.id) === dom))
  if (!here.length) return empty('build', { words, tab: tabOf(all) ? `${tabOf(all)}%` : '–', what: 'no round open', say: `${dom ? nameOf(dom) : 'Nobody'} has no round under way${noRound.length ? `; ${plural(noRound.length, 'line')} could open one` : ''}.`, slots: [slot('Worst', 'Nothing late', 'no round is open'), slot('Better or worse', null, 'no daily count of its own is kept'), slot('Who moves it', dom ? `${nameOf(dom)} line` : 'Every line', 'a round starts when it opens one')], body: { kind: 'build', rounds: [], none: `${dom ? nameOf(dom) : 'No line'} has no round under way` } })
  const done = here.reduce((n, r) => n + r.delivered, 0), total = here.reduce((n, r) => n + r.total, 0)
  const late = here.filter(r => r.lateMs > 0).sort((a, b) => b.lateMs - a.lateMs)
  const dated = here.every(r => d.rounds.has(r.line))
  const open = here.filter(r => dated && r.due == null)
  const over = here.filter(r => r.delivered >= r.total)
  const worst = late[0] ?? open.filter(r => r.delivered < r.total).sort((a, b) => a.delivered / a.total - b.delivered / b.total)[0]
  const pct = tabOf(here)!
  return empty('build', {
    tab: `${tabOf(all)}%`, big: done === total ? '100' : pct, unit: '%', wrong: all.some(r => r.lateMs > 0),
    what: `${done} of ${total} delivered in ${here.length === 1 ? 'the open round' : `${here.length} open rounds`}`,
    say: [late[0] ? `${late[0].name} is ${ago(late[0].lateMs / 1000)} past its date with ${late[0].total - late[0].delivered} left.` : dated ? 'Nothing is past its date.' : '', open.length ? `${plural(open.length, 'round')} ${open.length === 1 ? 'has' : 'have'} no date.` : ''].filter(Boolean).join(' '),
    words,
    slots: [
      worst ? slot('Worst', worst.lateMs ? `${worst.name}, ${ago(worst.lateMs / 1000)} late` : `${worst.name}, no date`, `${worst.delivered} of ${worst.total} delivered`) : slot('Worst', 'Nothing late', dated ? 'every round has a date ahead' : 'the rounds\' dates are still being read'),
      dom == null && prev && last ? slot('Better or worse', last.items_done! === prev.items_done! ? 'As fast' : last.items_done! > prev.items_done! ? 'Faster' : 'Slower', `${last.items_done} done on ${day(last.day)}, ${prev.items_done} the day before`) : slot('Better or worse', null, 'no daily count of its own is kept'),
      over.length ? slot('Who moves it', `${over[0]!.name} line`, 'its round is done and still open') : dom == null && noRound.length ? slot('Who moves it', plural(noRound.length, 'line'), 'have no round, so nothing there has a date') : slot('Who moves it', `${(worst ?? here[0]!).name} line`, 'the round is its own to close'),
    ],
    widgets: [{ id: 'lines-plan', name: 'All lines', value: String(lines.length), href: '#brief?b=lines-plan' }, ...here.slice(0, 8).map(r => ({ id: r.line, name: r.name, value: `${r.delivered} / ${r.total}`, href: r.href }))],
    body: { kind: 'build', rounds: [...here].sort((a, b) => b.lateMs - a.lateMs || (a.due ?? Infinity) - (b.due ?? Infinity)), none: '' },
  })
}

/* ---------- Debt ---------- */
function debtView(d: LobbyData, dom: string | null): ClassView {
  const gone = missing('debt', [d.debt])
  if (gone) return gone
  const x = (d.debt as { ok: true; data: LineDebt }).data
  if (!x.measured) return empty('debt', { why: x.why ?? 'not measured', what: 'not measured', say: x.why ?? '' })
  const domainOf = (map: string | undefined, line: string | undefined) => LOBBY_DOMAINS.find(k => map != null && k.map?.includes(map))?.id ?? (line ? domainOfSeat(line) : null)
  const entries = x.entries ?? []
  // The counts alone, with no entry beside them, are not an empty list.
  if (!entries.length && x.count) return empty('debt', { why: 'the debts were counted and not listed', tab: String(x.count), big: String(x.count), what: 'debts open', say: 'Which they are was not read.' })
  const all = entries.map(e => { const at = Date.parse(e.first_seen?.at ?? ''); return { id: e.id, domain: domainOf(e.domain, (e as { line?: string }).line), days: Number.isNaN(at) ? null : Math.floor((d.now - at) / DAY), urgent: e.priority === 'P1', title: e.title, state: e.state ?? '' } })
  const words = perDomain(all, own => String(own.length))
  const here = all.filter(within(dom))
  const n = here.length
  const tab = String(entries.length)
  if (!n) return empty('debt', { words, tab, big: '0', tone: 'ok', what: 'debts open', say: `${dom ? nameOf(dom) : 'Nobody'} owes nothing.`, slots: [slot('Worst', 'Nothing owed', ''), slot('Better or worse', null, 'what was paid is not counted'), slot('Who moves it', 'Nobody has to', 'nothing is owed')], body: { kind: 'debt', rows: [], undated: 0 } })
  const old = here.filter(r => (r.days ?? 0) > 30).length, fresh = here.filter(r => r.days != null && r.days < 7).length
  const oldest = [...here].sort((a, b) => (b.days ?? -1) - (a.days ?? -1))[0]!
  const top = LOBBY_DOMAINS.map(k => ({ k, rows: all.filter(r => r.domain === k.id) })).sort((a, b) => b.rows.length - a.rows.length)[0]!
  const paying = here.filter(r => r.state === '在做').length, sign = here.filter(r => r.state === '待你签收').length, idle = here.filter(r => r.state === '未开始').length
  return empty('debt', {
    tab, big: String(n), what: n === 1 ? 'debt open' : 'debts open', wrong: false, words,
    say: dom == null ? `${old} have waited more than a month, and ${top.k.name} owes ${top.rows.length} of all.` : old ? `${old === n ? 'All' : old} of them ${old === 1 ? 'has' : 'have'} waited more than a month; the oldest ${oldest.days} days.` : `None has waited more than a month; the oldest ${oldest.days ?? '–'} days.`,
    slots: [
      dom == null ? slot('Worst', `${top.k.name} owes ${top.rows.length}`, `${top.rows.filter(r => (r.days ?? 0) > 30).length} of them older than a month`) : slot('Worst', `${oldest.id}, ${oldest.days ?? '–'} days`, oldest.title.split(' · ').pop()!.slice(0, 70)),
      slot('Better or worse', `${fresh} new this week`, 'how many were paid is not counted'),
      paying ? slot('Who moves it', `${paying} ${paying === 1 ? 'is' : 'are'} being paid`, sign ? `${sign} more ${sign === 1 ? 'waits' : 'wait'} for you to sign off` : `${idle} not started`) : sign ? slot('Who moves it', 'You', `${sign} ${sign === 1 ? 'waits' : 'wait'} for you to sign off`) : slot('Who moves it', dom ? `${nameOf(dom)} line` : 'Nobody yet', `${idle} not started`),
    ],
    widgets: [{ id: 'owed', name: 'Everything owed', value: String(n), href: '#brief?preset=owed' }, { id: 'urgent', name: 'Most urgent', value: String(here.filter(r => r.urgent).length), href: '#brief?preset=owed' }, { id: 'old', name: 'Over a month', value: String(old), href: '#brief?preset=owed' }],
    body: { kind: 'debt', rows: here, undated: here.filter(r => r.days == null).length },
  })
}

/* ---------- History ---------- */
const VERDICT: Record<string, Verdict['verdict']> = { 达到: 'met', 部分: 'partly', 没达到: 'missed' }
/** "LAW-6/s1" read aloud; a ledger id by its title when one was read. */
const subject = (id: string, titles: ReadonlyMap<string, string>) => { const law = /^LAW-(\d+)\/s?-?(.+)$/.exec(id); return law ? `Law ${law[1]}, standard ${law[2]}` : titles.get(id) ?? id.replace(/^([^/]+)\//, (_, l: string) => `${nameOf(domainOfSeat(l)) || l} `) }
function historyView(d: LobbyData, dom: string | null): ClassView {
  const gone = missing('history', [d.verdicts, d.lines])
  if (gone) return gone
  const rows = ((d.verdicts as { ok: true; data: Evaluation }).data.readings ?? []).filter(r => r.name === 'audit_conclusions')
  const all: Verdict[] = rows.flatMap(r => {
    const said = (r.note ?? '').split(',').map(x => x.trim()).filter(Boolean)
    return Array.from({ length: Math.round(r.value ?? 0) }, (_, i) => { const id = said[i] ?? `${r.labels?.line ?? ''} ${i + 1}`; return { id, text: subject(id, d.titles), domain: domainOfSeat(r.labels?.line ?? ''), verdict: VERDICT[r.labels?.verdict ?? ''] ?? 'unread' } })
  })
  const lines = (d.lines as { ok: true; data: LedgerLines }).data.lines.filter(l => dom == null || domainOfSeat(l.id) === dom)
  const acc = (k: 'accepted' | 'partly_unfixed' | 'shipped_verifying' | 'verify_overdue' | 'shipped_unrequested') => lines.reduce((n, l) => n + ((l.acceptance as Record<string, number> | undefined)?.[k] ?? 0), 0)
  const prod = { met: acc('accepted'), partly: acc('partly_unfixed'), booked: acc('shipped_verifying') + acc('verify_overdue'), unchecked: acc('shipped_unrequested') }
  const onProd = prod.met + prod.partly + prod.booked + prod.unchecked
  const judgedOf = (vs: Verdict[]) => vs.filter(v => v.verdict !== 'unread')
  const words = perDomain(all, own => { const m = own.filter(v => v.verdict === 'missed').length; const p = own.filter(v => v.verdict === 'partly').length; return m ? `${m} missed` : p ? `${p} partly` : judgedOf(own).length ? 'all held' : null })
  const here = all.filter(within(dom)), judged = judgedOf(here)
  const met = judged.filter(v => v.verdict === 'met').length, missed = judged.filter(v => v.verdict === 'missed')
  const pctOf = (vs: Verdict[]) => { const j = judgedOf(vs); return j.length ? Math.round((j.filter(v => v.verdict === 'met').length / j.length) * 100) : null }
  const p = pctOf(here), tab = pctOf(all) == null ? '–' : `${pctOf(all)}%`
  const next = lines.map(l => (l.acceptance as { next_verify_due?: string | null } | undefined)?.next_verify_due).filter((x): x is string => !!x).sort()[0]
  const who = acc('verify_overdue')
  return empty('history', {
    tab, big: p == null ? '–' : String(p), ...(p == null ? {} : { unit: '%', tone: p >= 100 ? 'ok' as const : p >= 80 ? 'warn' as const : 'bad' as const }), wrong: all.some(v => v.verdict === 'missed'),
    what: judged.length ? `${met} of ${judged.length} judged this week came true` : 'nothing judged this week',
    say: prod.unchecked ? `${judged.length ? 'The bigger hole: ' : ''}${prod.unchecked} ${prod.unchecked === 1 ? 'thing' : 'things'} reached PROD and nobody ever checked ${prod.unchecked === 1 ? 'it' : 'them'}.` : onProd ? 'Everything that reached PROD has been checked or is booked.' : 'Nothing of its own has reached PROD.',
    words,
    slots: [
      prod.unchecked ? slot('Worst', `${prod.unchecked} never checked`, `of ${onProd} on PROD`) : missed[0] ? slot('Worst', missed[0].text, 'did not come true') : slot('Worst', 'Nothing missed', `${onProd} on PROD`),
      slot('Better or worse', null, 'weeks are not set side by side yet'),
      who ? slot('Who moves it', 'Audit', `${plural(who, 'check')} overdue${next ? `, the next due ${new Date(next).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })}` : ''}`) : slot('Who moves it', 'Audit', next ? `next check due ${new Date(next).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })}` : 'no check is booked'),
    ],
    widgets: [{ id: 'audit-verdicts', name: 'Verdicts', value: String(judged.length), href: '#brief?b=audit-verdicts' }, { id: 'audit-unasked', name: 'Never checked', value: String(prod.unchecked), href: '#brief?b=audit-unasked' }, { id: 'audit-overdue', name: 'Overdue', value: String(who), href: '#brief?b=audit-overdue' }],
    body: { kind: 'history', verdicts: here, prod: onProd ? prod : null },
  })
}

/** A class the registry gained and no view draws yet: its tab stands in the frame and says so. */
const VIEWS: Partial<Record<BandKind, (d: LobbyData, dom: string | null) => ClassView>> = { now: nowView, health: healthView, build: buildView, debt: debtView, history: historyView }
export const classView = (kind: BandKind, d: LobbyData, dom: string | null): ClassView => VIEWS[kind]?.(d, dom) ?? empty(kind, { what: 'not drawn yet', say: `${CLASS_BY_ID[kind].name} has no drawing of its own yet.` })
