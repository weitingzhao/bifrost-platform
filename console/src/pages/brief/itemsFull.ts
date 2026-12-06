/*
 * plan-items in its full form: every item of the round once, grouped by state (the group that wants someone first),
 * longest stopped first, each row with who is on it, its commits through main, STG and PROD, and its last sign. Worked
 * out from the same rows as the items card (planCards.rowsOf), so the card's numbers are the full form's: other lines'
 * items the round counts on are rows here too (plan-page-story, blocks b; task m_01M947C1CQ, second round).
 */

import { CARD_STATE_WORD, type CardState } from './cards/cardTypes'
import type { ItemReach } from './deliveryStages'
import { ITEM_STATES, type ItemRow, itemCounts, orderGroups } from './planCards'
import type { PlanOrder } from './briefSpec'
import type { LinePlanView } from './planView'
import type { NotMoving } from './notMoving'

/** What each group means, one line under its name. */
export const GROUP_SAY: Record<CardState, string> = {
  you: 'a card or question waits on the Owner',
  idle: 'no commit, letter or delivery moved it lately',
  waiting: 'waits on another line, item or person',
  doing: 'a commit, letter or delivery moved it lately',
  todo: 'no commit names it yet',
  done: 'closed',
}

export type FullRow = {
  id: string
  title: string
  /** Another line's item the round counts on: that line. */
  other: string | null
  fromRound: string | null
  standards: string[]
  who: string | null
  reach: ItemReach | null
  /** Its last sign: what moved it and when, or why nothing did; past due said first. */
  sign: string
  agoMin: number
  /** The rest of the old page's item tables, behind the row (design review 12-06 A1): Work key, where its commits are
   *  stuck (and a shared checkout behind), what it waits on next, due and when the ledger changed it. */
  more: { work: string[]; stuck: string | null; stuckTitle: string | null; next: string | null; due: string | null; overdue: boolean; changed: string | null; changedTitle: string | null }
}

export type FullGroup = { key: CardState; label: string; count: number; say: string; rows: FullRow[]; unlisted: string | null; /** A group of the page's order that is not one state: its anchor, and no state dot. */ anchor?: string; mixed?: boolean }

export type ItemsFull = {
  open: number; total: number; others: number; counts: Record<CardState, number>; groups: FullGroup[]; group: CardState | null
  /** What is not moving, by what holds it, with whom to write and the actions (Nudge, Why, Do this first, Not now):
   *  drawn under the Nobody moving group (task m_01M947C1CQ, round 3). */
  push: NotMoving | null
}

const rowOf = (r: ItemRow): FullRow => {
  const i = r.item
  const flow = i?.flow ?? null
  const who = i?.activity?.who ?? null
  // The record's own line names who; the row says who in its own column.
  const what = flow ? (who ? flow.what.replace(`: ${who}`, '').replace(who, '').replace(/[:\s·]+$/, '') : flow.what) : ''
  // Another line's item says what it waits on ("waits on … until …"), on its own row as on the Rounds form (design review 12-06 C).
  const last = flow ? `${what}${flow.ago ? ` ${flow.ago} ago` : ''}` : i?.changed ? `ledger changed ${i.changed}` : r.other ? (r.why ?? `${r.other}'s item`) : ''
  return {
    id: r.id, title: r.title, other: r.other && !i ? r.other : null,
    fromRound: i?.fromRound?.text ?? null,
    standards: i?.standards ?? [],
    who: i?.activity?.who ?? (r.other && !i ? r.other : null),
    reach: i?.reach ?? null,
    sign: [r.overdue && i?.due ? `due ${i.due}, past` : null, last || null].filter(Boolean).join(' · '),
    agoMin: r.agoMin,
    more: {
      work: i?.work ?? [], stuck: i?.stage?.text ?? null, stuckTitle: i?.stage?.title ?? null,
      next: i?.blocked ?? null, due: i?.due ?? null, overdue: !!(r.overdue || i?.overdue), changed: i?.changed ?? null, changedTitle: i?.changedTitle ?? null,
    },
  }
}

export function itemsFull(v: LinePlanView, group: CardState | null, order: PlanOrder = 'urgency', now = Date.now()): ItemsFull {
  const { rows, youCount, others, unnamedDone, countOf, total, done } = itemCounts(v)
  const counts = Object.fromEntries(ITEM_STATES.map(k => [k, countOf(k)])) as Record<CardState, number>
  const named = new Set(rows.filter(r => r.key === 'you').map(r => r.title))
  const asks = v.needsYou.filter(a => !named.has(a.what)).slice(0, youCount)
  const groups = ITEM_STATES.filter(k => (group ? k === group : counts[k] > 0)).map((k): FullGroup => {
    const mine = rows.filter(r => r.key === k).sort((a, b) => b.agoMin - a.agoMin).map(rowOf)
    const askRows: FullRow[] = k === 'you' ? asks.map(a => ({ id: a.ref, title: a.what, other: null, fromRound: null, standards: [], who: null, reach: null, sign: `${a.state}${a.waited ? ` · waiting ${a.waited}` : ''}`, agoMin: 0, more: { work: [], stuck: null, stuckTitle: null, next: null, due: null, overdue: false, changed: null, changedTitle: null } })) : []
    const unlisted = k === 'done' && unnamedDone ? `${unnamedDone} more done the ledger counts but does not list` : k === 'you' && youCount > asks.length ? `${youCount - asks.length} more waiting on you, not named` : null
    return { key: k, label: CARD_STATE_WORD[k], count: counts[k], say: GROUP_SAY[k], rows: [...askRows, ...mine], unlisted }
  })
  // Under another order the same rows go in the card's groups, in the card's order (impl-brief §3: the full form
  // follows); a group= link still opens one state. The asks that name no item stay with waiting on you, the done the
  // ledger does not list with done.
  if (order !== 'urgency' && !group) {
    const byState = new Map(groups.map(g => [g.key, g]))
    const og = orderGroups(rows, order, now)
    const askRows = byState.get('you')?.rows.filter(r => !rows.some(x => x.id === r.id)) ?? []
    const askAt = (og.find(g => g.rows.some(r => r.key === 'you')) ?? og.find(g => g.id !== 'done'))?.id
    const ordered = og.map((g): FullGroup => ({
      key: g.key, label: g.label, count: g.rows.length + (g.id === askAt ? askRows.length : 0), say: `by ${order}`, anchor: g.id, ...(g.mixed ? { mixed: true } : {}),
      rows: [...(g.id === askAt ? askRows : []), ...g.rows.map(rowOf)],
      unlisted: g.id === 'done' ? byState.get('done')?.unlisted ?? null : null,
    }))
    return { open: total - done, total, others, counts, groups: ordered, group, push: v.push ?? null }
  }
  return { open: total - done, total, others, counts, groups, group, push: v.push ?? null }
}

/** A row's commits as text: main 3/3 · STG 2/3 · PROD 0/3, or why a stage is not judged. */
export function reachText(r: ItemReach | null): string {
  if (!r) return 'no commit'
  const f = (n: string, x: [number, number] | null) => (x ? `${n} ${x[0]}/${x[1]}` : null)
  return [f('main', r.main), f('STG', r.stg), f('PROD', r.prod)].filter(Boolean).join(' · ') + (r.why ? ` (${r.why})` : '')
}

/** The full form as text (as=text, get_brief): its groups and rows, the same the page draws. */
export function itemsFullText(f: ItemsFull, scope: string): string {
  const head = `## Items [${scope}] full form · ${f.open} open of ${f.total}${f.others ? ` · ${f.others} from other lines counted` : ''}${f.group ? ` · group ${CARD_STATE_WORD[f.group]} only` : ''}`
  const body = f.groups.flatMap(g => [
    `${g.label} ${g.count} · ${g.say}`,
    ...(g.key === 'idle' ? (f.push?.groups ?? []).map(p => `  act on: ${p.title} · start here ${p.root.name ?? p.root.who ?? 'nobody named'} · ${p.rows.map(r => r.id).join(', ')} (Nudge, Why, Do this first, Not now on the page)`) : []),
    ...g.rows.map(r => `  ${r.id} ${r.title}${r.other ? ` (${r.other}'s item)` : ''}${r.fromRound ? ` · ${r.fromRound}` : ''}${r.who ? ` · ${r.who}` : ''} · ${reachText(r.reach)}${r.sign ? ` · ${r.sign}` : ''}${r.more.work.length ? ` · Work ${r.more.work.join(', ')}` : ''}${r.more.stuck ? ` · stuck at ${r.more.stuck}` : ''}${r.more.next ? ` · next: ${r.more.next}` : ''}${r.more.due ? ` · due ${r.more.due}` : ''}${r.more.changed ? ` · changed ${r.more.changed}` : ''}`),
    ...(g.rows.length === 0 ? ['  none'] : []),
    ...(g.unlisted ? [`  + ${g.unlisted}`] : []),
  ])
  return [head, ...body].join('\n')
}
