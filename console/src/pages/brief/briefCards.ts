/*
 * The cards an address asks for (preset=plan, b=<block>@s, form=summary), worked out from the line-plan block the
 * page built: the page and the text face (briefText, get_brief) both take them from here, so the two say the same.
 */

import type { Block } from './briefModel'
import { type BriefSpec, briefHash } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { planCards } from './planCards'
import type { LinePlanView } from './planView'

export type BriefCards = { cards: CardSummary[]; view: LinePlanView }

/** The address of the line-plan drawing this page's scope opens: the cards' full forms add part= to it. */
export function planBase(spec: BriefSpec): string {
  return briefHash({ blocks: ['line-plan'], pipeline: null, days: spec.days, line: spec.line, goal: spec.goal, round: spec.round })
}

export function briefCards(spec: BriefSpec, blocks: readonly Block[], now = Date.now()): BriefCards | null {
  if (!spec.cards || !spec.line) return null
  const plan = blocks.find(b => b.id === 'line-plan')?.plan
  if (!plan || plan.kind !== 'line') return null
  const cards = planCards(plan, spec.cards, { line: spec.line, now, base: planBase(spec) })
  // group=: the items card lists only that group (its column and count stay whole).
  const cut = spec.group ? cards.map(c => (c.groups ? { ...c, groups: c.groups.filter(g => g.key === spec.group) } : c)) : cards
  return { cards: cut, view: plan }
}

/** The blocks the page draws besides the cards: the line-plan drawing only when the address shows it too. */
export function blocksBesideCards(spec: BriefSpec, blocks: Block[], cards: BriefCards | null): Block[] {
  return cards && !spec.planFull ? blocks.filter(b => b.id !== 'line-plan') : blocks
}
