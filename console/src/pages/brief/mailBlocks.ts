/*
 * The mailbox and the bus (#brief?preset=bus; SDK visibility brief 2026-12-07, the Agent · Bus interface line, whose
 * customer is Base · Bus): who has letters waiting and since when (mail-backlog), whose question got no letter back
 * (mail-asks), and is the bus carrying events anyone hears (bus-traffic). bus-conclusion is the line's conclusion in the
 * conclusion format v1 (ADDING-A-BLOCK.md): the unread letters as its number, the Interface line first under it.
 *
 * Two reads: the map's workforce (each seat's unread letters and the oldest one, all time) and the bus's picture of
 * the team at work (GET /api/v1/bus/observe, letters of the last 7 days, events of the last hour and day). No letter's
 * text or summary is read. The block adds only plain sums of one read's rows (a thread that sits several seats counts
 * once). Receivers the roster does not name are listed apart, from the 7-day read; what the platform does not record is
 * named as not measured, never 0 (LAW-8).
 */

import type { BusObserve, ObserveLink } from '../../domains/foundation/bus/busNerve'
import { isDeaf } from '../../domains/foundation/bus/busNerve'
import type { AliveMap, AliveMember } from './aliveBlocks'
import { defineBlocks, UI_BLOCKS } from './blockRegistry'
import { type Block, type BriefSources, type Cell, type Read, type ReadMiss, failKind, missCell, muted } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { CardException, CardSummary } from './cards/cardTypes'
import { agoText } from './lineBlocks'
import { interfaceLine } from './capabilityBlocks'

export const MAIL_BLOCKS = defineBlocks('bus-conclusion', 'mail-backlog', 'mail-asks', 'bus-traffic')
export type MailBlockId = (typeof MAIL_BLOCKS)[number]
export const isMailBlock = (id: string): id is MailBlockId => (MAIL_BLOCKS as readonly string[]).includes(id)

/** The letters' window: the longest the read takes. */
export const OBSERVE_HOURS = 168
export const busObservePath = () => `/api/v1/bus/observe?${new URLSearchParams({ hours: String(OBSERVE_HOURS) })}`
export function busObserveOf(body: unknown): BusObserve {
  const o = body as (BusObserve & { data?: BusObserve }) | null
  const p = o && Array.isArray(o.seats) ? o : o?.data
  if (!p || !Array.isArray(p.seats)) throw new Error('bus observe: unexpected answer')
  // An empty list is served as null.
  return { ...p, links: p.links ?? [], unmeasured: p.unmeasured ?? [] }
}

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const ctText = (at: string) => `${CT.format(new Date(at))} CT`
const when = (at: string | null | undefined, now: number): Cell => (at ? { text: ctText(at), sub: `${agoText(at, now)} ago` } : muted('–'))
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const short = (actor: string) => actor.replace(/^(thread:local_)([0-9a-f]{8}).*/, '$1$2…')
const earliest = (a: string | undefined, b: string | undefined) => (!a ? b : !b || a < b ? a : b)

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
  id, name: NAME.get(id) ?? id, scope, at: new Date(now).toISOString(), every: '60 s', chart: null,
  href: `#brief?b=${id}`, source: 'system' as const, size: 's' as const,
})
const unread = (id: MailBlockId, scope: string, reason: string, now: number): CardSummary =>
  ({ ...cardBase(id, scope, now), main: { value: '–', unit: '' }, say: reason, state: 'unmeasured', exceptions: [], notMeasured: [reason] })

function backlog(spec: BriefSpec, src: BriefSources, now: number): Block {
  const id = 'mail-backlog' as const
  const base: Block = {
    id, title: NAME.get(id) ?? id, columns: ['Mailbox', 'Unread', 'Oldest arrived', 'Last read', 'State'], rows: [],
    cols: [{ width: '34%', wrap: 'word' }, undefined, undefined, undefined, undefined] as Block['cols'],
    source: `unread letters: the map's workforce (GET /api/v1/catalog/workforce), all time; receivers not in the roster: the bus's picture (GET ${busObservePath()}), letters of the last 7 days`,
  }
  const scope = spec.line ?? 'every mailbox'
  const w = src.workforce
  if (!w?.ok) {
    const { reason } = missOf(w, 'workforce')
    return { ...base, empty: reason, card: unread(id, scope, reason, now) }
  }
  const boxes = boxesOf(w.data)
  const named = [...boxes.values()].filter(b => !spec.line || b.seats.includes(spec.line))
  const waiting = named.filter(b => (b.m.awake?.unread ?? 0) > 0)
    .sort((a, b) => (a.m.awake?.oldest_unread_at ?? '9').localeCompare(b.m.awake?.oldest_unread_at ?? '9'))
  const notRead = named.filter(b => b.m.awake?.unread == null)
  const total = waiting.reduce((n, b) => n + (b.m.awake?.unread ?? 0), 0)

  // Outside the roster: only the 7-day read names them.
  const o = src.busObserve
  const outside = o?.ok && !spec.line
    ? o.data.seats.filter(s => s.unacked > 0 && !boxes.has(s.id)).map(s => ({
        id: s.id, unread: s.unacked,
        oldest: o.data.links.filter(l => l.kind === 'letter' && l.to === s.id).reduce<string | undefined>((a, l) => earliest(a, l.oldest_open), undefined),
      })).sort((a, b) => (a.oldest ?? '9').localeCompare(b.oldest ?? '9'))
    : null
  const outsideSay = spec.line ? null
    : outside ? `Off the roster: ${plural(outside.length, 'mailbox', 'mailboxes')} with ${plural(outside.reduce((n, x) => n + x.unread, 0), 'unread letter')} from the last 7 days (a seat's earlier thread reads here too); older ones are not measured`
    : `Off the roster: ${missOf(o, 'bus observe').reason}`

  const rows: Cell[][] = [
    ...waiting.map(b => {
      const a = b.m.awake!
      return [
        { text: b.seats.join(', '), ...(b.m.display_name && !b.seats.includes(b.m.display_name) ? { sub: b.m.display_name } : {}), title: b.thread },
        { text: String(a.unread), tone: 'down' as const },
        when(a.oldest_unread_at, now),
        when(a.last_read, now),
        a.value ? { text: a.value } : muted('unknown'),
      ]
    }),
    ...(outside ?? []).map(x => [
      { text: short(x.id), sub: 'not in the roster', title: x.id },
      { text: String(x.unread), sub: 'last 7 days', tone: 'down' as const },
      when(x.oldest, now),
      muted('not read', 'the 7-day read does not say when it last read'),
      muted('not read', 'no seat, so no state'),
    ]),
  ]
  const first = waiting[0]
  const say = first?.m.awake?.oldest_unread_at
    ? `oldest arrived ${ctText(first.m.awake.oldest_unread_at)}: ${first.seats.join(', ')}`
    : spec.line && !named.length ? `${spec.line} is not a seat in the roster` : 'nothing waits unread'
  const exceptions: CardException[] = waiting.slice(0, 3).map(b => ({
    key: b.m.awake?.value === 'awake' ? 'waiting' : 'idle', text: b.seats.join(', '),
    aside: `${b.m.awake!.unread} · ${b.m.awake!.oldest_unread_at ? agoText(b.m.awake!.oldest_unread_at, now) : '–'}`, href: `#brief?b=${id}`,
  }))
  const notMeasured = [...(outsideSay && !outside ? [outsideSay] : []), ...(notRead.length ? [`mailbox not read: ${notRead.map(b => b.seats.join(', ')).join('; ')}`] : [])]
  const lead = `${plural(total, 'unread letter')} in ${plural(waiting.length, 'mailbox', 'mailboxes')} of the roster${outside ? ` · ${outside.length} off the roster` : ''}`
  return {
    ...base, rows, lead,
    ...(rows.length ? {} : { empty: say }),
    notes: [
      'Unread: letters not acknowledged. Unread and Oldest arrived of a roster mailbox cover all time; a thread that sits several seats is one mailbox.',
      ...(outsideSay ? [outsideSay + '.'] : []),
      ...(notRead.length ? [notMeasured[notMeasured.length - 1]!] : []),
    ],
    card: {
      ...cardBase(id, scope, now),
      main: { value: String(total), unit: `unread in ${plural(waiting.length, 'mailbox', 'mailboxes')}`, tone: total ? 'waiting' : 'done' },
      say, state: exceptions.length ? 'watch' : 'clear', exceptions,
      ...(outsideSay && outside ? { side: [outsideSay] } : {}),
      ...(notMeasured.length ? { notMeasured } : {}),
    },
  }
}

function asks(spec: BriefSpec, src: BriefSources, now: number): Block {
  const id = 'mail-asks' as const
  const base: Block = {
    id, title: NAME.get(id) ?? id, columns: ['Asked by', 'Waits on', 'Asks', 'Oldest asked'], rows: [],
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
      main: { value: String(total), unit: `ask${total === 1 ? '' : 's'} with no letter back`, tone: total ? 'waiting' : 'done' },
      say, state: exceptions.length ? 'watch' : 'clear', exceptions, side: [offSay],
    },
  }
}

const share = (v: number | undefined) => (v == null ? null : `${Math.round(v * 100)}%`)

function traffic(src: BriefSources, now: number): Block {
  const id = 'bus-traffic' as const
  const base: Block = {
    id, title: NAME.get(id) ?? id, columns: ['Topic', 'Published 24h', 'Heard', 'Followed', 'Readers'], rows: [],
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
  const deaf = topics.filter(isDeaf)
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
    id, title: NAME.get(id) ?? id, columns: ['Block', 'Number', 'Says'], rows,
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
