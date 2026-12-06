/*
 * The cards an address asks for (preset=plan, b=<block>@s, form=summary), worked out from the line-plan block the
 * page built: the page and the text face (briefText, get_brief) both take them from here, so the two say the same.
 */

import type { Block } from './briefModel'
import { type BriefSpec, briefHash } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { type PlanCardId, planCards } from './planCards'
import type { CardState } from './cards/cardTypes'
import type { LinePlanView } from './planView'

/** view: the line-plan view the plan cards were worked out from; null on a page of cards that are not the plan's. */
export type BriefCards = { cards: CardSummary[]; view: LinePlanView | null }

/** The address of a card block's full form at this page's scope; for plan-items, one group's (group=). */
export function fullAddress(spec: Pick<BriefSpec, 'days' | 'line' | 'goal' | 'round'> & { order?: BriefSpec['order'] }, id: PlanCardId, group?: CardState, row?: string): string {
  return briefHash({ blocks: [], full: [id], pipeline: null, days: spec.days, line: spec.line, goal: spec.goal, round: spec.round, order: spec.order, planFull: false, group: group ?? null, row: row ?? null })
}

/** The preset plan at this page's scope: where a full form's way back goes. */
export function planAddress(spec: Pick<BriefSpec, 'days' | 'line' | 'goal' | 'round'> & { order?: BriefSpec['order'] }): string {
  return briefHash({ blocks: [], preset: 'plan', pipeline: null, days: spec.days, line: spec.line, goal: spec.goal, round: spec.round, order: spec.order })
}

/** The cards in the address's order: the plan's worked out from the line-plan block, the others each from its own block. */
export function briefCards(spec: BriefSpec, blocks: readonly Block[], now = Date.now()): BriefCards | null {
  if (!spec.cards) return null
  const plan = blocks.find(b => b.id === 'line-plan')?.plan
  const view = plan && plan.kind === 'line' ? plan : null
  const planIds = spec.cards.filter(id => id.startsWith('plan-'))
  if (planIds.length && (!view || !spec.line)) return null
  const planned = view && spec.line ? planCards(view, planIds, { line: spec.line, now, order: spec.order, full: (id, group, row) => fullAddress(spec, id, group, row) }) : []
  const own = new Map(blocks.filter(b => b.card).map(b => [b.id as string, b.card!]))
  const cards = spec.cards.flatMap(id => (id.startsWith('plan-') ? planned.filter(c => c.id === id) : own.has(id) ? [own.get(id)!] : []))
  // group=: the items card lists only that group (its column and count stay whole).
  const cut = spec.group ? cards.map(c => (c.groups ? { ...c, groups: c.groups.filter(g => g.key === spec.group) } : c)) : cards
  return { cards: cut, view }
}

/** The blocks the page draws besides the cards: the line-plan drawing only when the address shows it (it is also
 *  built to work the cards and the items' full form out), or when its ledger was not read: then no plan card can be
 *  worked out, and the block says which read failed instead of a blank page. */
export function blocksBesideCards(spec: BriefSpec, blocks: Block[]): Block[] {
  const built = new Set<string>(spec.cardOnly)
  const planUnread = (b: Block) => b.id === 'line-plan' && !(b.plan && b.plan.kind === 'line')
  return blocks.filter(b => !built.has(b.id) && (spec.planFull || b.id !== 'line-plan' || planUnread(b)))
}

/** The line-plan view the page built, for the cards and the items' full form. */
export function builtPlan(blocks: readonly Block[]): LinePlanView | null {
  const plan = blocks.find(b => b.id === 'line-plan')?.plan
  return plan && plan.kind === 'line' ? plan : null
}
