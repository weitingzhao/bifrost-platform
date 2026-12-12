/*
 * The SDK's orders (#brief?b=plugin-orders; line sdk-widget-shell): what the SDK found off the standard goes to the line
 * that keeps the block, and this says to whom, since when, where it stands and what that line's blocks still miss
 * (sdk-widget-shell/I40: read the page, order, check by the next scan, order again). Asked 「派给谁了，改了没有」.
 *
 * Two reads of its own, declared here (blockSource.ts, Brief spec 3b): the task letters of the SDK's seat (GET
 * /api/v1/agentrt/tasks, engine agents · tasks) and the roster, which names the line a thread sits (catalog · seats).
 * Every state is the platform's, read from the letters (queued, claimed, delivered, accepted...). What a line still
 * misses is the daily scan's (alignmentPlaces), without ask-said: only someone's own words mend that, so no order asks
 * it. A delivered order is not done here until the SDK has judged it. The summaries are the letters' own words.
 */

import { addressOfRead } from './engineReads'
import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, READ_MISS_TEXT, type SeatEntry, failKind, muted, plainReason, seatByThread, seatsOf, secondsText } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { blockModule, noReadings } from './blockModule'
import { blockSource } from './blockSource'
import { missOf } from './alignmentBlocks'
import { type HandedTask, type TaskList, tasksOf } from './handedOut'

export const SDK_ORDERS_BLOCKS = defineBlocks('plugin-orders')
export type SdkOrdersId = (typeof SDK_ORDERS_BLOCKS)[number]

/** The seat whose orders these are: the one the registry says keeps this block. */
const SELF = UI_BLOCKS.find(b => b.id === 'plugin-orders')
const SEAT = SELF?.line ?? ''

export const SDK_ORDERS_SOURCE = blockSource<TaskList>({
  name: 'plugin-orders', label: 'orders', engine: { group: 'agents', name: 'tasks', params: { for: `roster:${SEAT}`, state: 'all' } },
  parse: tasksOf, page: { staleTime: 60_000, retry: false },
})
export const SDK_ORDER_SEATS = blockSource<SeatEntry[]>({
  name: 'sdk-order-seats', label: 'seats', engine: { group: 'catalog', name: 'seats', params: {} },
  parse: seatsOf, page: { staleTime: 300_000, retry: false },
})

const HREF = '#brief?b=plugin-orders'
const bare = (t: string) => t.replace(/^thread:/, '')

export type Order = { line: string; what: string; state: 'past due' | 'to check' | 'with the line' | 'not read yet'; at: number; due: number | null; delivered: number | null; id: string }
const RANK: Record<Order['state'], number> = { 'past due': 0, 'to check': 1, 'not read yet': 2, 'with the line': 3 }

/** The open orders, the past due first, then the ones handed back for the plugin to check; oldest first within. */
export function ordersOf(list: TaskList, seats: readonly SeatEntry[]): { open: Order[]; accepted: number } {
  const seatOf = seatByThread(seats)
  const me = bare(list.for)
  const mine = list.tasks.filter(t => (seatOf.get(bare(t.from)) ?? (bare(t.from) === me ? SEAT : null)) === SEAT && seatOf.get(bare(t.to)) !== SEAT)
  const ms = (t: string | null | undefined) => (t ? Date.parse(t) : null)
  const stateOf = (t: HandedTask): Order['state'] | null =>
    t.state === 'delivered' ? 'to check' : t.state !== 'queued' && t.state !== 'claimed' ? null : t.overdue ? 'past due' : t.state === 'queued' ? 'not read yet' : 'with the line'
  const open = mine.flatMap((t): Order[] => {
    const state = stateOf(t)
    return state ? [{ line: seatOf.get(bare(t.to)) ?? bare(t.to).slice(0, 14), what: t.summary, state, at: Date.parse(t.at), due: ms(t.need_by), delivered: ms(t.delivered_at), id: t.task_id }] : []
  }).sort((a, b) => RANK[a.state] - RANK[b.state] || a.at - b.at)
  return { open, accepted: mine.filter(t => t.state === 'accepted').length }
}

/** What each line's blocks still miss by the last scan, ask-said left out; null with why when the scan was not read. */
function missesOf(src: BriefSources): { by: Map<string, number> | null; why: string } {
  const p = src.alignmentPlaces
  const data = p?.ok ? p.data : undefined
  if (!data?.ok) return { by: null, why: !p ? 'the scan\'s places were not read for this page' : !p.ok ? plainReason(p.reason).text : data && !data.ok ? data.why : 'not read' }
  const by = new Map<string, number>()
  for (const x of data.places) {
    const m = missOf(x.target)
    if (m && m.clause !== 'ask-said') by.set(m.line, (by.get(m.line) ?? 0) + 1)
  }
  return { by, why: data.truncated ? 'the scan kept only its first places' : '' }
}

/** Orders and seats as read, or why not: without the roster no order can be put to a line. */
function readOf(src: BriefSources): { ok: true; list: TaskList; seats: SeatEntry[] } | { ok: false; reason: string } {
  const list = SDK_ORDERS_SOURCE.of(src)
  const seats = SDK_ORDER_SEATS.of(src)
  return !list.ok ? list : !seats.ok ? seats : { ok: true, list: list.data, seats: seats.data }
}

const ago = (t: number, now: number) => `${secondsText((now - t) / 1000)} ago`
const dueCell = (o: Order, now: number): Cell =>
  o.due == null ? muted('no date') : o.due < now ? { text: `passed ${ago(o.due, now)}`, tone: 'down', title: new Date(o.due).toISOString() } : { text: `in ${secondsText((o.due - now) / 1000)}`, title: new Date(o.due).toISOString() }

/** The full form (XL, as=page, as=text): one row per open order. */
function table(src: BriefSources, now: number): Block {
  const r = readOf(src)
  const base = {
    id: 'plugin-orders' as const, title: (SELF?.name ?? 'Orders'), columns: ['Line', 'Order', 'State', 'Sent', 'Due', 'Still missing'],
    cols: [{ width: '14%', wrap: 'normal' as const }, { width: '42%', role: 'text' as const, wrap: 'word' as const }, { role: 'text' as const, wrap: 'normal' as const }, { role: 'text' as const, wrap: 'normal' as const }, { role: 'text' as const, wrap: 'normal' as const }, undefined],
    source: `task letters the plugin's seat sent (GET ${addressOfRead(SDK_ORDERS_SOURCE)}), the roster (GET ${addressOfRead(SDK_ORDER_SEATS)}), law_scan_ui_block_standard's places`,
    wholeInText: true as const,
    rules: ['An order is past due when its date has passed and the line has not handed it back; to check when the line has and the plugin\'s seat has not judged it. Still missing: the line\'s misses of the widget standard by the last daily scan, without questions still guessed.'],
  }
  if (!r.ok) {
    const { text, raw } = plainReason(r.reason)
    return { ...base, rows: [], empty: `orders not read: ${text}`, ...(raw ? { details: [raw] } : {}) }
  }
  const { open, accepted } = ordersOf(r.list, r.seats)
  const miss = missesOf(src)
  return {
    ...base,
    rows: open.map((o): Cell[] => [
      { text: o.line },
      { text: o.what, title: o.id },
      { text: o.state, ...(o.state === 'past due' ? { tone: 'down' as const } : {}), ...(o.delivered != null ? { sub: `delivered ${ago(o.delivered, now)}` } : {}) },
      { text: ago(o.at, now), title: new Date(o.at).toISOString() },
      dueCell(o, now),
      miss.by ? { text: String(miss.by.get(o.line) ?? 0), href: `#brief?b=plugin-alignment&line=${encodeURIComponent(o.line)}` } : muted('–', miss.why),
    ]),
    empty: 'no order is open',
    lead: `${open.length} open, ${accepted} accepted in 30 days`,
    ...(miss.why ? { notes: [`Still missing: ${miss.why}.`] } : {}),
  }
}

/** The card: the open orders, and which of them want someone now. */
function card(src: BriefSources, now: number): CardSummary {
  const r = readOf(src)
  const base = { id: 'plugin-orders', name: (SELF?.name ?? 'Orders'), scope: 'what the plugin ordered from the lines', every: '60 s', href: HREF, source: 'system' as const, size: 's' as const, at: new Date(now).toISOString() }
  if (!r.ok) {
    return { ...base, main: { value: '–', unit: 'open orders' }, say: `${READ_MISS_TEXT[failKind(r.reason)]}: ${plainReason(r.reason).text}`, state: 'unmeasured', exceptions: [], chart: null }
  }
  const { open, accepted } = ordersOf(r.list, r.seats)
  const late = open.filter(o => o.state === 'past due')
  const check = open.filter(o => o.state === 'to check')
  const rest = open.length - late.length - check.length
  const exceptions: CardException[] = [...late, ...check].slice(0, 3).map(o => ({
    key: 'idle', text: `${o.line}: ${o.what}`, aside: o.state === 'past due' ? `due ${ago(o.due ?? o.at, now)}` : `delivered ${ago(o.delivered ?? o.at, now)}`, href: HREF, title: o.what,
  }))
  return {
    ...base,
    main: { value: String(open.length), unit: `open order${open.length === 1 ? '' : 's'}` },
    counted: { n: accepted + check.length, of: open.length + accepted, called: 'orders delivered in 30 days' },
    gauge: { good: rest, of: open.length, what: 'open orders are with a line and in time', was: null },
    say: open.length ? `${rest} with the lines, ${check.length} handed back for the plugin to check, ${late.length} past due; ${accepted} accepted in 30 days.` : `No order is open; ${accepted} accepted in 30 days.`,
    state: late.length || check.length ? 'watch' : 'clear',
    exceptions,
    chart: open.length ? {
      kind: 'segments', parts: [
        { key: 'idle' as const, label: 'past due', value: late.length, title: `${late.length} past due` },
        { key: 'waiting' as const, label: 'to check', value: check.length, title: `${check.length} handed back, the plugin's seat has not judged them` },
        { key: 'doing' as const, label: 'with the lines', value: rest, title: `${rest} with the lines` },
      ].filter(p => p.value > 0),
    } : null,
  }
}

export function sdkOrdersBlock(_id: SdkOrdersId, _spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  return { ...table(src, now), card: card(src, now) }
}

/** The SDK's orders (Brief spec 3b): its block, and the sources it reads. */
export const SDK_ORDERS = blockModule({ ids: SDK_ORDERS_BLOCKS, readings: noReadings(SDK_ORDERS_BLOCKS), build: sdkOrdersBlock, card: true, sources: [SDK_ORDERS_SOURCE, SDK_ORDER_SEATS] })
