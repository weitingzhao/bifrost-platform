/*
 * What this Console hands its widgets, and the two ways a block of its own is one. What a widget is, and the words for
 * saying so, are the engine's (sdk/). A block becomes a widget by its registry entry alone (card.ts makes it
 * from the block's card); a block whose rows belong to several domains, or that has a shape of its own, has a module
 * here (<name>.widget.ts), found by its file name.
 */

import type { Data, Unread, Widget } from 'bifrost-sdk/agents'
import type { CardSummary } from '../cards/cardTypes'
import type { Evaluation, Read } from '../briefCells'
import type { LedgerLines } from '../linesBlocks'
import type { LineDebt } from '../lineDebt'
import type { Person } from '../scopeDomains'

export {
  type Bar, type Checked, type Debt, type Draw, type Heard, type Node, type Round, type Run, type Slot, type Stop, type Trend, type Unread, type Verdict, type Vital, type Widget,
  DAY, ago, dayOf, nameOf, pct, plural, scopeAddress, span, trendOf, worstFirst,
} from 'bifrost-sdk/agents'

/** The telemetry rows the check-up of the nodes is drawn from. */
export type NodeRow = { metric: string; node: string; value: number }
/** One line's current round as its ledger dates it, and how many of the line's items were done each day. */
export type RoundDates = { started: number | null; due: number | null; daily?: readonly { day: string; items_done?: number }[] }
export type ScopeData = Omit<Data, 'people'> & {
  /** Every block's card that has answered, by the block's id; dark: the blocks whose cards could not be worked out, why. */
  cards: ReadonlyMap<string, CardSummary>
  dark: ReadonlyMap<string, string>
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

/** A block's own way of being a widget, in its home domain. with: other blocks whose cards it is drawn from too (d.cards),
 *  so a block folded into this one is read though it is no widget itself. asks: it says what waits on the Owner. */
export type OneModule = { block: string; asks?: true; with?: readonly string[]; make: (d: ScopeData, card: CardSummary | undefined) => Widget | Unread }
/** One whose rows belong to several domains: the rows there are, and the widget any of them make. */
export type SplitModule<R extends { domain: string | null }> = { block: string; with?: readonly string[]; rows: (d: ScopeData, card: CardSummary | undefined) => R[] | Unread; of: (rows: R[], d: ScopeData, domain: string | null) => Omit<Widget, 'id' | 'domain'> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each module's rows are its own
export type WidgetModule = OneModule | SplitModule<any>
export const widget = (m: OneModule): OneModule => m
export const splitWidget = <R extends { domain: string | null }>(m: SplitModule<R>): SplitModule<R> => m

/** A read as a module answers for it: not yet, or why not. */
export const unread = (...rs: (Read<unknown> | undefined)[]): undefined | string | null => { const bad = rs.find(r => r && !r.ok) as { reason: string } | undefined; return bad ? bad.reason : rs.some(r => r === undefined) ? undefined : null }
export const read = <T>(r: Read<T> | undefined): T | null => (r?.ok ? r.data : null)
/** A session's thread, without what a letter or an actor has in front of it. */
export const bare = (id: string) => id.replace(/^(?:mail-)?(?:thread:)?/, '')
export const firstSay = (s: string) => `${s.split(/[;·]/)[0]!.trim()}.`.replace(/\.\.$/, '.')
