/*
 * The mailbox and the bus (#brief?preset=bus; SDK visibility brief 2026-12-07, the Agent · Bus interface line, whose
 * customer is Base · Bus): who has letters waiting and since when (mail-backlog), whose question got no letter back
 * (mail-asks), and is the bus carrying events anyone hears (bus-traffic). bus-conclusion is the line's conclusion in the
 * conclusion format v1 (ADDING-A-BLOCK.md): the unread letters as its number, the Interface line first under it.
 *
 * Three reads: every mailbox's unread letters (GET /api/v1/agentrt/mailboxes, all time, summed by the platform), the
 * map's workforce (which seats a thread sits, awake or not) and the bus's picture of the team at work (GET
 * /api/v1/bus/observe: the asks of the last 7 days, events of the last hour and day). No letter's
 * text or summary is read. The block adds only plain sums of one read's rows (a thread that sits several seats counts
 * once). Mailboxes the roster does not name are one row, summed by the platform; what the platform does not record is
 * named as not measured, never 0 (LAW-8).
 */

import type { BusObserve, ObserveLink } from '../../domains/foundation/bus/busNerve'
import { isDeaf } from '../../domains/foundation/bus/busNerve'
import type { AliveMap, AliveMember } from './aliveBlocks'
import { defineBlocks, UI_BLOCKS, BLOCK_NAME } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, failKind, missCell, muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { agoText } from './lineBlocks'
import { interfaceLine } from './capabilityBlocks'
import { blockModule, noReadings } from './blockModule'
import { CT_TIME } from './briefKit'
import { addressOf } from './engineReads'

export const MAIL_BLOCKS = defineBlocks('bus-conclusion', 'mail-backlog', 'mail-asks', 'bus-traffic')
export type MailBlockId = (typeof MAIL_BLOCKS)[number]

/** The letters' window: the longest the read takes. */
export const OBSERVE_HOURS = 168
export const busObservePath = () => addressOf({ group: 'bus', name: 'observe', params: { hours: String(OBSERVE_HOURS) } })
export function busObserveOf(body: unknown): BusObserve {
  const o = body as (BusObserve & { data?: BusObserve }) | null
  const p = o && Array.isArray(o.seats) ? o : o?.data
  if (!p || !Array.isArray(p.seats)) throw new Error('bus observe: unexpected answer')
  // An empty list is served as null.
  return { ...p, links: p.links ?? [], unmeasured: p.unmeasured ?? [] }
}

/** How long an ask may stay unanswered: the platform's own (agentrt/coord AskOverdueAfter), at which it rings. */
const ASK_OVERDUE_MS = 4 * 3600_000

const ctText = (at: string) => `${CT_TIME.format(new Date(at))} CT`
const when = (at: string | null | undefined, now: number): Cell => (at ? { text: ctText(at), sub: `${agoText(at, now)} ago` } : muted('–'))
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const short = (actor: string) => actor.replace(/^(thread:local_)([0-9a-f]{8}).*/, '$1$2…')

/** Who a mailbox is: the seats its thread sits, by the roster. */
type Box = { thread: string; seats: string[]; m: AliveMember }
function boxesOf(map: AliveMap): Map<string, Box> {
  const out = new Map<string, Box>()
  const seen = new Set<string>()
  for (const d of map.domains) {
    for (const m of d.members ?? []) {
      if (seen.has(m.seat)) continue
      seen.add(m.seat)
      if (!m.thread) continue
      const b = out.get(m.thread)
      if (b) b.seats.push(m.seat)
      else out.set(m.thread, { thread: m.thread, seats: [m.seat], m })
    }
  }
  return out
}
const boxName = (actor: string, boxes: Map<string, Box> | null): string => boxes?.get(actor)?.seats.join(', ') ?? short(actor)

const missOf = (src: Read<unknown> | undefined, what: string): { kind: ReadMiss; reason: string } =>
  !src || src.ok ? { kind: 'read-failed', reason: `${what} not read` } : { kind: failKind(src.reason), reason: `${what} not read: ${src.reason}` }

const cardBase = (id: MailBlockId, scope: string, now: number) => ({
  id, name: BLOCK_NAME.get(id) ?? id, scope, at: new Date(now).toISOString(), every: '60 s', chart: null,
  href: `#brief?b=${id}`, source: 'system' as const, size: 's' as const,
})
const unread = (id: MailBlockId, scope: string, reason: string, now: number): CardSummary =>
  ({ ...cardBase(id, scope, now), main: { value: '–', unit: '' }, say: reason, state: 'unmeasured', exceptions: [], notMeasured: [reason] })

/** GET /api/v1/agentrt/mailboxes: every mailbox's unread letters, counts and times only (Base · Bus, task
 *  m_01M99YTPXRASCJFYA33YVAZWAH). The totals cover every mailbox, off the roster too, summed by the platform. */
export type MailboxBox = { actor: string; seat: string | null; title?: string; unread: number; oldest_unread_at: string | null; last_read_at: string | null }
export type Mailboxes = {
  read_at?: string
  totals: { mailboxes_with_unread: number; unread: number; oldest_unread_at: string | null }
  boxes: MailboxBox[]
  off_roster: { mailboxes: number; unread: number; oldest_unread_at: string | null }
  note?: string
}
export const MAILBOXES_PATH = addressOf({ group: 'agents', name: 'mailboxes', params: {} })
export function mailboxesOf(body: unknown): Mailboxes {
  const o = body as (Mailboxes & { data?: Mailboxes }) | null
  const m = o && o.totals ? o : o?.data
  if (!m || !m.totals || !m.off_roster) throw new Error('mailboxes: unexpected answer')
  return { ...m, boxes: m.boxes ?? [] }
}

function backlog(spec: BriefSpec, src: BriefSources, now: number): Block {
  const id = 'mail-backlog' as const
  const base: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Mailbox', 'Unread', 'Oldest arrived', 'Last read', 'State'], rows: [],
    cols: [{ width: '34%', wrap: 'word' }, undefined, undefined, undefined, undefined] as Block['cols'],
    source: `every mailbox's unread letters (GET ${MAILBOXES_PATH}), summed by the platform; each seat's state from the map's workforce (GET /api/v1/catalog/workforce)`,
  }
  const scope = spec.line ?? 'every mailbox'
  const r = src.mailboxes
  if (!r?.ok) {
    const { reason } = missOf(r, 'mailboxes')
    return { ...base, empty: reason, card: unread(id, scope, reason, now) }
  }
  const m = r.data
  // The seats a thread sits and its state, by the map; the mailbox read names one seat per thread.
  const boxes = src.workforce?.ok ? boxesOf(src.workforce.data) : null
  const seatsOf = (b: MailboxBox) => boxes?.get(b.actor)?.seats ?? (b.seat ? [b.seat] : [])
  const nameOf = (b: MailboxBox) => seatsOf(b).join(', ') || b.title || short(b.actor)
  const shown = m.boxes.filter(b => b.unread > 0 && (!spec.line || seatsOf(b).includes(spec.line)))
    .sort((a, b) => (a.oldest_unread_at ?? '9').localeCompare(b.oldest_unread_at ?? '9'))
  const off = m.off_roster
  const offSay = `Off the roster: ${plural(off.mailboxes, 'mailbox', 'mailboxes')} with ${plural(off.unread, 'unread letter')}${off.oldest_unread_at ? `, the oldest from ${ctText(off.oldest_unread_at)}` : ''}`
  const stateOf = (b: MailboxBox): Cell => {
    if (!boxes) return muted('not read', 'the map\'s workforce was not read')
    const v = boxes.get(b.actor)?.m.awake?.value
    return v ? { text: v } : muted('–', 'the map names no seat for it')
  }
  const rows: Cell[][] = [
    ...shown.map(b => [
      { text: nameOf(b), ...(b.title && !seatsOf(b).includes(b.title) ? { sub: b.title } : {}), title: b.actor },
      { text: String(b.unread), tone: 'down' as const },
      when(b.oldest_unread_at, now),
      when(b.last_read_at, now),
      stateOf(b),
    ]),
    ...(!spec.line && off.unread > 0 ? [[
      { text: 'Off the roster', sub: plural(off.mailboxes, 'mailbox', 'mailboxes') },
      { text: String(off.unread), tone: 'down' as const },
      when(off.oldest_unread_at, now),
      muted('–', 'a sum: no one mailbox'),
      muted('–', 'no seat, so no state'),
    ]] : []),
  ]
  const total = spec.line ? shown.reduce((n, b) => n + b.unread, 0) : m.totals.unread
  const count = spec.line ? shown.length : m.totals.mailboxes_with_unread
  const oldest = spec.line ? shown[0]?.oldest_unread_at ?? null : m.totals.oldest_unread_at
  const whose = !oldest ? null : shown.find(b => b.oldest_unread_at === oldest) ? nameOf(shown.find(b => b.oldest_unread_at === oldest)!) : off.oldest_unread_at === oldest ? 'off the roster' : null
  const say = oldest ? `oldest arrived ${ctText(oldest)}${whose ? `: ${whose}` : ''}` : spec.line && !shown.length ? `nothing waits unread for ${spec.line}` : 'nothing waits unread'
  // The fullest first: the three oldest left out the one with most of the letters (a first reader, sdk-audit 12-11).
  const exceptions: CardException[] = [...shown].sort((a, b) => b.unread - a.unread).slice(0, 3).map(b => ({
    key: boxes?.get(b.actor)?.m.awake?.value === 'awake' ? 'waiting' : 'idle', text: nameOf(b),
    aside: `${b.unread} · ${b.oldest_unread_at ? agoText(b.oldest_unread_at, now) : '–'}`, href: `#brief?b=${id}&row=${encodeURIComponent(seatsOf(b)[0] ?? b.actor)}`,
  }))
  return {
    ...base, rows,
    lead: `${plural(total, 'unread letter')} in ${plural(count, 'mailbox', 'mailboxes')}${spec.line ? '' : ` · ${off.mailboxes} off the roster`}`,
    ...(rows.length ? {} : { empty: say }),
    notes: [
      'Unread: letters not acknowledged, all time; the status board\'s reports are not mail. A seat\'s earlier threads count to the thread sitting it now; a thread that sits several seats is one mailbox.',
      ...(spec.line ? [] : [`${offSay}: the roster seats them nowhere.`]),
      ...(m.read_at ? [`Read ${agoText(m.read_at, now)} ago.`] : []),
    ],
    card: {
      ...cardBase(id, scope, now),
      main: { value: String(total), unit: `unread in ${plural(count, 'mailbox', 'mailboxes')}`, tone: total ? 'waiting' : 'done' },
      say, state: exceptions.length || (!spec.line && off.unread) ? 'watch' : 'clear', exceptions,
      ...(spec.line ? {} : { side: [offSay] }),
    },
  }
}

function asks(spec: BriefSpec, src: BriefSources, now: number): Block {
  const id = 'mail-asks' as const
  const base: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Asked by', 'Waits on', 'Asks', 'Oldest asked'], rows: [],
    cols: [{ width: '34%', wrap: 'word' }, { width: '34%', wrap: 'word' }, undefined, undefined] as Block['cols'],
    source: `the bus's picture of the team at work (GET ${busObservePath()}), seats named by the map's workforce`,
  }
  const scope = `${spec.line ?? 'every line'} · 7 d`
  const o = src.busObserve
  if (!o?.ok) {
    const { reason } = missOf(o, 'bus observe')
    return { ...base, empty: reason, card: unread(id, scope, reason, now) }
  }
  const boxes = src.workforce?.ok ? boxesOf(src.workforce.data) : null
  const mine = (a: string) => boxes?.get(a)?.seats.includes(spec.line!) ?? false
  const open = o.data.links.filter(l => l.kind === 'letter' && (l.open_asks ?? 0) > 0 && (!spec.line || mine(l.from) || mine(l.to)))
    .sort((a, b) => (a.oldest_ask ?? '9').localeCompare(b.oldest_ask ?? '9'))
  const total = open.reduce((n, l) => n + (l.open_asks ?? 0), 0)
  const off = boxes ? open.filter(l => !boxes.has(l.from) || !boxes.has(l.to)).length : null
  const offSay = off == null ? 'seat names not read: the roster could not be read' : `Off the roster: ${plural(off, 'row')} with an end the roster does not name`
  const pair = (l: ObserveLink) => `${boxName(l.from, boxes)} → ${boxName(l.to, boxes)}`
  const say = open[0]?.oldest_ask ? `oldest asked ${ctText(open[0].oldest_ask)}: ${pair(open[0])}` : 'every ask of the window has a letter back'
  const exceptions: CardException[] = open.slice(0, 3).map(l => ({ key: 'waiting', text: pair(l), aside: l.oldest_ask ? agoText(l.oldest_ask, now) : '–', href: `#brief?b=${id}` }))
  return {
    ...base,
    lead: `${plural(total, 'ask')} with no letter back, ${plural(open.length, 'pair')}`,
    rows: open.map(l => [
      { text: boxName(l.from, boxes), title: l.from },
      { text: boxName(l.to, boxes), title: l.to },
      { text: String(l.open_asks) },
      when(l.oldest_ask, now),
    ]),
    ...(open.length ? {} : { empty: say }),
    notes: [
      'An ask is a letter of kind ask with no later letter from its receiver back to its sender, read or not; letters of the last 7 days only, older ones are not measured.',
      `${offSay}.`,
    ],
    card: {
      ...cardBase(id, scope, now),
      counted: { stops: open.filter(l => l.oldest_ask && now - Date.parse(l.oldest_ask) > ASK_OVERDUE_MS).map(l => ({ text: pair(l), seconds: (now - Date.parse(l.oldest_ask!)) / 1000, who: boxName(l.to, boxes), say: `${boxName(l.to, boxes)} has not answered ${boxName(l.from, boxes)} for ${agoText(l.oldest_ask!, now)}`, note: 'no letter back' })), called: 'pairs past 4 hours' },
      main: { value: String(total), unit: `ask${total === 1 ? '' : 's'} with no letter back`, tone: total ? 'waiting' : 'done' },
      say, state: exceptions.length ? 'watch' : 'clear', exceptions, side: [offSay],
    },
  }
}

const share = (v: number | undefined) => (v == null ? null : `${Math.round(v * 100)}%`)

function traffic(src: BriefSources, now: number): Block {
  const id = 'bus-traffic' as const
  const base: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Topic', 'Published 24h', 'Heard', 'Followed', 'Readers'], rows: [],
    cols: [{ width: '34%', wrap: 'word' }, undefined, undefined, undefined, { role: 'text', wrap: 'word' }] as Block['cols'],
    source: `the bus's picture (GET ${busObservePath()}): events of the last hour, and of the last day by topic`,
  }
  const o = src.busObserve
  if (!o?.ok) {
    const { reason } = missOf(o, 'bus observe')
    return { ...base, empty: reason, card: unread(id, 'the bus', reason, now) }
  }
  const { rate, listening, unmeasured } = o.data
  const topics = [...(listening?.topics ?? [])].filter(t => t.published > 0)
    .sort((a, b) => Number(isDeaf(b)) - Number(isDeaf(a)) || b.published - a.published || a.type.localeCompare(b.type))
  const deaf = topics.filter(isDeaf), must = topics.filter(t => !t.display_only)
  const heard = share(listening?.heard_share)
  const gaps = [
    ...(rate ? [] : ['events of the last hour: the bus did not serve a rate']),
    ...(listening ? [] : ['who hears each topic: the bus did not serve it']),
    ...unmeasured.map(u => `${u.what}: ${u.why}`),
  ]
  const gapSay = `Not measured: ${plural(unmeasured.length, 'reading')} the platform does not record or draw (${unmeasured.map(u => u.what).join('; ')})`
  const say = !listening ? 'who hears: not measured' : deaf.length ? `${plural(deaf.length, 'topic')} published and nobody heard` : `every published topic was heard${heard ? ` (${heard} of events)` : ''}`
  const exceptions: CardException[] = deaf.slice(0, 3).map(t => ({ key: 'idle', text: t.type, aside: `${t.published} unheard`, href: `#brief?b=${id}` }))
  return {
    ...base,
    lead: [rate ? `${plural(rate.events, 'event')} in the last ${rate.minutes} min (${rate.per_minute}/min)` : 'rate not measured', heard ? `${heard} of the day's events heard` : null].filter(Boolean).join(' · '),
    rows: topics.map(t => [
      { text: t.type, ...(t.display_only ? { sub: 'for watching only' } : {}) },
      { text: String(t.published) },
      listening ? { text: String(t.heard), ...(isDeaf(t) ? { tone: 'down' as const } : {}) } : missCell('not-measured', 'not served'),
      { text: String(t.followed) },
      t.readers?.length ? { text: t.readers.join(', ') } : muted('none'),
    ]),
    ...(topics.length ? {} : { empty: listening ? 'no event published in the last day' : 'who hears: not measured' }),
    notes: [
      'Heard: events of the topic someone took (the Console\'s own view not counted). Followed: events that led to one naming it as its cause.',
      `${gapSay}.`,
    ],
    card: {
      ...cardBase(id, 'the bus', now),
      ...(rate
        ? { main: { value: String(rate.events), unit: `events, last ${rate.minutes} min`, tone: (deaf.length ? 'waiting' : 'done') as 'waiting' | 'done' } }
        : { main: { value: '–', unit: '' } }),
      ...(listening ? { met: { good: must.length - deaf.length, of: must.length } } : {}),
      say, state: !rate ? 'unmeasured' : exceptions.length ? 'watch' : 'clear', exceptions, side: [gapSay],
      ...(gaps.length ? { notMeasured: gaps } : {}),
    },
  }
}

/** The line the conclusion reports on: its registry entry's. */
export const BUS_LINE = UI_BLOCKS.find(b => b.id === 'bus-conclusion')?.line ?? ''

/** The Bus line's conclusion: the three blocks' answers in one hero card, built from the same blocks. */
function conclusion(spec: BriefSpec, src: BriefSources, now: number): Block {
  const id = 'bus-conclusion' as const
  const all = { ...spec, line: null }
  const mail = backlog(all, src, now), ask = asks(all, src, now), bus = traffic(src, now)
  const face = (b: Block) => (b.card ? `${b.card.main.value} ${b.card.main.unit}`.trim() : '–')
  const rows: Cell[][] = [mail, ask, bus].map(b => [
    { text: b.title, href: `#brief?b=${b.id}` } as Cell,
    b.card?.state === 'unmeasured' ? muted('not measured', b.card.say) : { text: face(b) },
    { text: b.card?.say ?? '–' },
  ])
  const iface = interfaceLine(src.capabilities, BUS_LINE)
  const m = mail.card!
  const block: Block = {
    id, title: BLOCK_NAME.get(id) ?? id, columns: ['Block', 'Number', 'Says'], rows,
    cols: [{ width: '22%' }, { width: '26%' }, { role: 'text', wrap: 'word' }] as Block['cols'],
    lead: iface.text,
    source: `${mail.source}; ${ask.source}; the map's capabilities for the Interface line`,
    notes: [...(mail.notes ?? []).slice(1), ...(bus.notes ?? []).slice(1)],
  }
  const side = [iface.text, `${face(ask)} (7 d)`, bus.card?.state === 'unmeasured' ? 'bus events: not measured' : `bus: ${face(bus)} · ${bus.card?.say ?? ''}`]
  return {
    ...block,
    card: {
      ...cardBase(id, BUS_LINE, now), href: `#brief?b=${id}`, size: 'hero', main: m.main, say: m.say, state: m.state,
      exceptions: m.exceptions.map(e => ({ ...e, href: `#brief?b=mail-backlog&row=${encodeURIComponent(e.text.split(', ')[0]!)}` })),
      side, ...(m.notMeasured ? { notMeasured: [...m.notMeasured, ...(bus.card?.notMeasured ?? [])] } : bus.card?.notMeasured ? { notMeasured: bus.card.notMeasured } : {}),
      link: { text: 'interface ›', href: iface.href },
    },
  }
}

export function mailBlock(id: MailBlockId, spec: BriefSpec, src: BriefSources, now = Date.now()): Block {
  if (id === 'bus-conclusion') return conclusion(spec, src, now)
  if (id === 'mail-backlog') return backlog(spec, src, now)
  if (id === 'mail-asks') return asks(spec, src, now)
  return traffic(src, now)
}

/** The bus and mail blocks (Brief spec 3b): they read no evaluation reading. */
export const MAIL = blockModule({ ids: MAIL_BLOCKS, readings: noReadings(MAIL_BLOCKS), build: mailBlock, card: true })
