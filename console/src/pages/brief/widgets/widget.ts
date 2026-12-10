/*
 * A widget: what it answers, of one class, at home in one domain, and what its drawing needs. It is drawn once
 * (WidgetView) and stands unchanged on its own page, on its summary and in the lobby: it is never told which. A page
 * picks widgets by class and domain, adds their counts up and places them (scopeWidgets.ts). A block becomes a widget
 * by its registry entry alone (card.ts makes it from the block's card); a block whose rows belong to several domains,
 * or that has a shape of its own, has a module here (<name>.widget.ts), found by its file name.
 */

import type { ReactNode } from 'react'
import type { CardSummary } from '../cards/cardTypes'
import { movedText, shareText } from '../cards/cardTypes'
import type { BandKind, WidgetFamily } from '../blockRegistry'
import type { Evaluation, Read } from '../briefCells'
import type { Agreement, Earlier } from '../check/checks'
import type { LedgerLines } from '../linesBlocks'
import type { LineDebt } from '../lineDebt'
import { DOMAINS, DOMAIN_BY_ID, type Person } from '../scopeDomains'
import type { Trust } from '../trust'

export const DAY = 86_400_000
/** Seconds, at a glance: 8m, 3h, 2 d. */
export const span = (s: number) => (s < 3600 ? `${Math.max(1, Math.floor(s / 60))}m` : s < 86_400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86_400)} d`)

/** The telemetry rows the check-up of the nodes is drawn from. */
export type NodeRow = { metric: string; node: string; value: number }
/** One line's current round as its ledger dates it, and how many of the line's items were done each day. */
export type RoundDates = { started: number | null; due: number | null; daily?: readonly { day: string; items_done?: number }[] }
export type ScopeData = {
  now: number
  /** When the oldest reading behind each block is of; agrees: whether it shows what its source gives, where the hourly check could tell. */
  readAt?: ReadonlyMap<string, number>
  agrees?: ReadonlyMap<string, Agreement>
  /** The share each widget showed on an earlier day, for one whose card keeps none. */
  earlier?: ReadonlyMap<string, Earlier>
  /** Every block's card that has answered, by the block's id; dark: the blocks whose cards could not be worked out, why. */
  cards: ReadonlyMap<string, CardSummary>
  dark: ReadonlyMap<string, string>
  /** The blocks a person put on this page that no page counts. */
  spare?: readonly string[]
  people: ReadonlyMap<string, Person>
  /** The read the people come from: without it nobody can be listed. */
  map?: Read<unknown>
  lines?: Read<LedgerLines>
  rounds: ReadonlyMap<string, RoundDates>
  titles: ReadonlyMap<string, string>
  debt?: Read<LineDebt>
  verdicts?: Read<Evaluation>
  nodes?: Read<NodeRow[]>
}

export type Tone = 'bad' | 'warn' | 'ok'
export type Run = { id: string; text: string; title?: string; station: number; seconds: number | null; state: 'moving' | 'waiting' | 'stopped' }
export type Heard = { id: string; name: string; domain: string | null; minutes: number; state: 'live' | 'quiet' | 'stopped' }
export type Vital = { id: string; name: string; normal: string | null; limit: number | null; side: 'above' | 'under'; points: { label: string; value: number | null }[]; value: string; out: boolean }
export type Node = { node: string; cells: { text: string; share: number; out: boolean }[] }
export type Round = { line: string; name: string; domain: string | null; delivered: number; total: number; started: number | null; due: number | null; lateMs: number; label: string; left: { id: string; title: string }[] }
/** One of several shares; good null: not measured, and why. */
export type Bar = { name: string; good: number | null; of: number; was?: number | null; note?: string; href?: string }
export type Debt = { id: string; domain: string | null; days: number | null; urgent: boolean; title: string; state: string }
export type Verdict = { id: string; text: string; domain: string | null; verdict: 'met' | 'partly' | 'missed' | 'unread' }
/** What reached PROD by how it was checked; unread: items the ledger has not read whole yet (the minutes after a
 *  release), in none of the others. */
export type OnProd = { met: number; partly: number; booked: number; unchecked: number; unread: number }
/** Where a widget stands beside an earlier day. */
export type Trend = { way: 'better' | 'worse' | 'same'; value: string; note: string }
/** The shapes a widget hands its rows over in; any class may use any of them, and each has one
 *  drawing (WidgetView.DRAWINGS), used wherever the widget stands.
 *  track: things at stations; pulse: who was heard when; sheet: rows by columns; trend: a series and its normal range;
 *  share: so many of so many; bars: several of those by name, the furthest off first; round: items of one round; age: things by how long they have waited; verdicts and checks:
 *  what came true and what was looked at; word: one value, in words. */
export type Draw =
  | { as: 'track'; stations: string[]; runs: Run[]; none: string }
  | { as: 'pulse'; heard: Heard[] }
  | { as: 'sheet'; heads: string[]; nodes: Node[] }
  | { as: 'trend'; rows: Vital[] }
  | { as: 'share'; good: number; of: number; was: number | null }
  | { as: 'bars'; rows: Bar[] }
  | { as: 'round'; now: number; rounds: Round[] }
  | { as: 'age'; debts: Debt[] }
  | { as: 'verdicts'; verdicts: Verdict[] }
  | { as: 'checks'; prod: OnProd }
  | { as: 'word' }
  /** A drawing of the widget's own, for rows no shape fits. Like every other, it is not told which page it is on. */
  | { as: 'own'; view: () => ReactNode }
export type Stop = { text: string; say: string; seconds: number; who: string; note: string }
export type Widget = {
  id: string; kind: BandKind; domain: string | null; name: string
  value: string; unit: string; say: string; tone?: Tone
  /** Its sentence whole, where say is the start of it: what an agent reads. */
  whole?: string
  /** What its class adds up: so many, or so many of so many (the classes' rules, scopeClasses.ts). Left out, it is taken
   *  from what its class counts of it: stops, met, rounds, debts, verdicts; null: it is listed and not counted. How it is
   *  drawn counts for nothing. */
  count?: { n: number; of?: number } | null
  /** Its reading did not answer: it is listed, and what it would count is not known. */
  dark?: true
  /** Past its date (Build). */
  late?: boolean
  /** Health only: at its goal, short of it, or not read (null); left out, it has none and is not counted. share: how much of the goal it meets, where that is
   *  a share of something; a widget of another class says here how much of a whole it shows. */
  met?: boolean | null
  share?: { good: number; of: number }
  /** Now: what has stopped. */
  stops?: Stop[]
  /** Build: the rounds it is of. */
  rounds?: readonly Round[]
  /** Debt: what is owed. */
  debts?: readonly Debt[]
  /** History: what was judged, and what reached PROD by how it was checked. */
  verdicts?: readonly Verdict[]
  prod?: OnProd
  /** Something of it is broken now: what it is, in a word that follows "is" (degraded, failing). */
  fault?: string
  /** Short of its goal: what is wrong, in a sentence its line wrote for that (Health); without one the page says how far it is. */
  wrong?: string
  /** What it was before, in words. */
  trend?: Trend
  /** Cards that wait on the Owner: how many, the oldest's seconds. */
  asks?: { n: number; oldest: number }
  worst?: { value: string; note: string }
  /** The rows that want someone, in words, for a shape with no rows of its own. */
  rows?: { text: string; aside: string; title?: string | undefined }[]
  /** Its rows belong to several domains; a domain's page hands it that domain's. */
  split?: true
  /** How far it can be trusted: the frame's word, never its own. */
  trust?: Trust
  /** How big it starts, until a person sizes it. */
  size?: WidgetFamily
  draw: Draw
}

/** In the red: what somebody is to act on today. Stopped, late, or broken; short of a goal, however far, is not. */
export const inRed = (w: Widget): boolean => !!w.stops?.length || !!w.late || !!w.fault
/** What is in the red first, then what is short, then the rest, each in the order given. */
export const redFirst = (ids: readonly string[], of: (id: string) => readonly (Widget | undefined)[]): string[] => {
  const rank = (w: Widget | undefined) => (!w ? 2 : w.tone === 'bad' || inRed(w) ? 0 : w.tone === 'warn' ? 1 : 2), at = (id: string) => Math.min(2, ...of(id).map(rank))
  return [...ids].sort((a, b) => at(a) - at(b))
}

/** Not answered yet (undefined), or not read and why (a string). */
export type Unread = undefined | string
/** A block's own way of being a widget, in its home domain. with: other blocks whose cards it is drawn from too (d.cards),
 *  so a block folded into this one is read though it is no widget itself. */
export type OneModule = { block: string; with?: readonly string[]; make: (d: ScopeData, card: CardSummary | undefined) => Widget | Unread }
/** One whose rows belong to several domains: the rows there are, and the widget any of them make. */
export type SplitModule<R extends { domain: string | null }> = { block: string; with?: readonly string[]; rows: (d: ScopeData, card: CardSummary | undefined) => R[] | Unread; of: (rows: R[], d: ScopeData, domain: string | null) => Omit<Widget, 'id' | 'domain'> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each module's rows are its own
export type WidgetModule = OneModule | SplitModule<any>
export const widget = (m: OneModule): OneModule => m
export const splitWidget = <R extends { domain: string | null }>(m: SplitModule<R>): SplitModule<R> => m

const SHAPES: readonly Draw['as'][] = ['track', 'pulse', 'sheet', 'trend', 'share', 'bars', 'round', 'age', 'verdicts', 'checks', 'word', 'own']
/** A widget with its number and sentence alone, and no drawing. */
export const inWords = <T extends object>(w: T): T & { draw: Draw } => ({ ...w, draw: { as: 'word' } })
/** Whether it has a drawing: one of the shapes there are, or one of its own. */
export const drawable = (w: Widget): boolean => SHAPES.includes(w.draw?.as) && (w.draw.as !== 'own' || typeof w.draw.view === 'function')
const WIDE: readonly Draw['as'][] = ['track', 'pulse', 'sheet', 'trend', 'bars', 'round', 'age']
/** The size it starts at: the whole row or half of it, by its shape or its own word, the same on every page. */
export const sizeOf = (w: Widget): WidgetFamily => w.size ?? (WIDE.includes(w.draw.as) ? 'XL' : 'L')

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** How much reached PROD and nobody checked, in a sentence; with items unread the number is the least it can be. */
export const neverChecked = (p: OnProd) => p.unchecked
  ? `${p.unread ? 'At least ' : ''}${plural(p.unchecked, 'thing')} reached PROD and nobody ever checked ${p.unchecked === 1 ? 'it' : 'them'}${p.unread ? `; ${plural(p.unread, 'more thing')} not read yet` : ''}.`
  : p.unread ? `${plural(p.unread, 'thing')} not read yet.` : 'Everything has been checked or is booked.'
export const nameOf = (id: string | null) => (id ? DOMAIN_BY_ID.get(id)?.name ?? id : '')
export const ago = (s: number) => { const t = span(s); return t.endsWith(' d') ? plural(parseInt(t), 'day') : t.endsWith('h') ? plural(parseInt(t), 'hour') : `${parseInt(t)} min` }
export const dayOf = (t: number | string) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })
export const bare = (id: string) => id.replace(/^(?:mail-)?(?:thread:)?/, '')
export const firstSay = (s: string) => `${s.split(/[;·]/)[0]!.trim()}.`.replace(/\.\.$/, '.')
export const pct = (good: number, of: number) => shareText({ good, of })
/** Better or worse as it is shown: by the count of the same whole, by the percent when the whole itself changed. */
export function trendOf(name: string, now: { good: number; of: number }, was: Earlier): Trend {
  const n = now.of === was.of ? now.good - was.good : parseInt(pct(now.good, now.of)) - parseInt(pct(was.good, was.of)), way = n > 0 ? 'better' : n < 0 ? 'worse' : 'same'
  return { way, value: way === 'same' ? 'The same' : way === 'better' ? 'Better' : 'Worse', note: `${name}, ${movedText({ ...now, what: '', was })!.text}` }
}
/** Rows by the domain they belong to, in the domains' order; what belongs to none last. */
export const byDomain = <T extends { domain: string | null }>(rows: readonly T[]): [string | null, T[]][] =>
  [...DOMAINS.map(d => d.id), null].flatMap(id => { const own = rows.filter(r => r.domain === id); return own.length ? [[id, own] as [string | null, T[]]] : [] })
/** A read as a module answers for it: not yet, or why not. */
export const unread = (...rs: (Read<unknown> | undefined)[]): undefined | string | null => { const bad = rs.find(r => r && !r.ok) as { reason: string } | undefined; return bad ? bad.reason : rs.some(r => r === undefined) ? undefined : null }
export const read = <T>(r: Read<T> | undefined): T | null => (r?.ok ? r.data : null)

