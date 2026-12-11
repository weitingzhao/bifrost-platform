/*
 * The cards an address asks for (preset=plan, b=<block>@s, form=summary), worked out from the line-plan block the
 * page built: the page and the text face (briefText, get_brief) both take them from here, so the two say the same.
 */

import type { Block } from './briefModel'
import { type BriefSpec, type CardId, briefHash } from './briefSpec'
import type { CardSummary } from './cards/cardTypes'
import { type PlanCardId, planCards } from './planCards'
import type { CardState } from './cards/cardTypes'
import type { LinePlanView } from './planView'
import { UI_BLOCKS } from './blockRegistry'

const NAMES = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
/** The tabs the registry gives (BRIEF-SPEC 5e): a line writes its block's short tab there, not in code. */
const TABS = new Map(UI_BLOCKS.flatMap(b => (b.tab ? [[b.id, b.tab] as const] : [])))

/** A card whose reads have not answered yet (BRIEF-SPEC 5j): its name and what it waits for; the frame draws the rest. */
export function readingCard(id: string, reading: string[], name = NAMES.get(id) ?? id): CardSummary {
  return { id, name, reading, scope: '', at: null, every: '', main: { value: '', unit: '' }, say: '', state: 'watch', exceptions: [], chart: null, href: `#brief?b=${id}`, source: 'system', size: 's' }
}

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
  // The plan's cards wait for its ledger together: while it is out, each is drawn as still reading.
  const planReading = blocks.find(b => b.id === 'line-plan')?.reading
  // A page mostly of other cards keeps them: only its plan cards are not read, and they say so.
  const planUnread = planIds.length > 0 && (!view || !spec.line) && !planReading
  if (planUnread && planIds.length * 2 > spec.cards.length) return null
  const planSay = plan && 'reason' in plan && plan.reason ? String(plan.reason) : 'the plan was not read'
  const planned = view && spec.line ? planCards(view, planIds, { line: spec.line, now, order: spec.order, full: (id, group, row) => fullAddress(spec, id, group, row) }) : planReading ? planIds.map(id => readingCard(id, planReading)) : planUnread ? planIds.map(id => ({ ...readingCard(id, []), reading: undefined, say: planSay, state: 'unmeasured' as const })) : []
  const reading = new Map(blocks.filter(b => b.reading).map(b => [b.id as string, b.reading!]))
  const own = new Map(blocks.filter(b => b.card && !b.reading).map(b => [b.id as string, b.card!]))
  // A block asked for as a card that works out no summary of its own gets the frame's default S face (widget contract:
  // every block has an S view). For a card the address names (b=<id>@S) or a preset with plain: S lists.
  const plain = new Map<string, Block>(blocks.filter(b => !b.card && !b.plan && !b.reading).map(b => [b.id as string, b]))
  const faces = spec.cards.flatMap(id => (id.startsWith('plan-') ? planned.filter(c => c.id === id) : reading.has(id) ? [readingCard(id, reading.get(id)!, blocks.find(b => b.id === id)?.title)] : own.has(id) ? [own.get(id)!] : plain.has(id) ? [defaultS(plain.get(id)!)] : []))
  // b=<id>@M: the card is drawn in the family the address named (widget contract 7).
  const cards = spec.drawIn ? faces.map(c => { const f = spec.drawIn?.[c.id as CardId]; return f ? { ...c, family: f } : c }) : faces
  // group=: the items card lists only that group (its column and count stay whole).
  const cut = spec.group ? cards.map(c => (c.groups ? { ...c, groups: c.groups.filter(g => g.key === spec.group) } : c)) : cards
  // A widget opened from a summary carries it (from=), so its head leads back here (Owner 12-08).
  const from = spec.preset ? cut.map(c => (c.href && /^#brief\?b=/.test(c.href) && !/[?&]from=/.test(c.href) ? { ...c, href: `${c.href}&from=${encodeURIComponent(spec.preset!)}` } : c)) : cut
  const tabbed = from.map(c => (c.tab || !TABS.has(c.id) ? c : { ...c, tab: TABS.get(c.id)! }))
  return { cards: tabbed, view }
}

/** The frame's default S face for a block with no summary of its own: its name, how many rows it has (in its first
 *  column's word), its lead or its first row, and the shares of its first three rows as a small bar when it has them.
 *  A block with no rows and a reason says it as not read. Nothing is summed: the number is the rows the block built. */
export function defaultS(b: Block): CardSummary {
  const n = b.rows.length
  const word = (b.columns[0] ?? 'row').toLowerCase()
  const unit = n === 1 ? word : /(s|x|sh|ch)$/.test(word) ? `${word}es` : `${word}s`
  const href = `#brief?b=${b.id}`
  const base = { id: b.id, name: b.title, scope: '', at: null, every: '', href, source: 'system' as const, size: 's' as const, family: 'S' as const, exceptions: [] }
  if (!n) return { ...base, main: { value: '–', unit: '' }, say: b.empty ?? 'nothing to show', state: b.empty ? 'unmeasured' : 'clear', chart: null }
  const GREYS = ['grey-1', 'grey-2', 'grey-3'] as const
  const shares = b.rows.slice(0, 3).flatMap((r, i) => {
    const share = r.find(c => typeof c.share === 'number')?.share
    if (share == null) return []
    const pct = Math.round(share * 100)
    return [{ key: GREYS[i]!, label: r[0]?.text ?? '', value: pct, title: `${r[0]?.text ?? ''} ${pct}%` }]
  })
  return { ...base, main: { value: String(n), unit }, say: b.lead ?? `first: ${b.rows[0]?.[0]?.text ?? ''}`, state: 'clear', chart: shares.length ? { kind: 'segments', parts: shares } : null }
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
