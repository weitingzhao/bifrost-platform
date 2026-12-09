import type { PlanWaits } from './waitGraph'
/*
 * The plan blocks' summary forms (cards): each block works its card out from the plan view the line-plan block
 * already built from the system's reads; nothing here reads anything else, and nothing is counted on the page. The
 * blocks, their order in the plan preset and what each card says are in the block registry (console/ui-blocks.json,
 * presets.plan and each block's summary); plan-page-story step 2 and 3 are the design.
 */

import { defineBlocks, BLOCK_NAME } from './blockRegistry'
import { type CardException, type CardGroup, type CardState, type CardSummary, type CardTableCell, type ChartPart, CARD_STATE_WORD, type KindFace } from './cards/cardTypes'
import { IDLE_LABEL } from './teamIdle'
import { agoMinutes } from './lineBlocks'
import type { LinePlanView, MovingFacts, PlanCondition, PlanItem, PlanSectionId, RoundDelivery } from './planView'
import type { PlanOrder } from './briefSpec'
import type { Mark } from './cards/cardTypes'
import { owedObservations } from './owedBlocks'
import { DELIVERY_RULE, DELIVERY_WORDS, type DeliveryState, deliveryOf, deliveryStateOf, effectOf, toneOf, waitHead } from './closeWords'
import { CT_DAY as DAY_CT, clip } from './briefKit'

export const PLAN_CARD_BLOCKS = defineBlocks(
  'plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying', 'plan-closing', 'plan-idle', 'plan-rhythm', 'plan-rounds', 'plan-happening', 'plan-handed-out',
  'plan-depends', 'plan-debt', 'plan-note', 'plan-needs-you', 'plan-unanswered', 'plan-decisions', 'plan-goals', 'plan-verify',
  'plan-backlog', 'plan-scorecard', 'plan-goal', 'plan-candidates', 'plan-changed',
)
export type PlanCardId = (typeof PLAN_CARD_BLOCKS)[number]

/** Each card block's full form: the line-plan sections that hold its rows. */
export const FULL_FORM: Record<PlanCardId, PlanSectionId[]> = {
  'plan-conclusion': ['tiles', 'stages'],
  'plan-items': ['needs-you', 'in-progress', 'not-started', 'done'],
  'plan-push-today': ['push', 'in-progress'],
  'plan-verifying': ['verifying'],
  'plan-closing': ['now'],
  'plan-idle': ['idle'],
  'plan-rhythm': ['rhythm'],
  'plan-rounds': ['rounds', 'candidates'],
  'plan-happening': ['happening', 'recent'],
  'plan-handed-out': ['handed-out'],
  'plan-depends': ['depends'],
  'plan-debt': ['debt'],
  'plan-note': ['now'],
  'plan-needs-you': ['needs-you'],
  'plan-unanswered': ['now'],
  'plan-decisions': ['decisions'],
  'plan-goals': ['goal'],
  'plan-verify': ['verifying'],
  'plan-backlog': ['backlog'],
  'plan-scorecard': ['scorecard'],
  'plan-goal': ['goal'],
  'plan-candidates': ['candidates'],
  'plan-changed': ['changed'],
}

/** The audit's verdict words (audit.conclusion/v1) as a goal's group and word on the board (8-4-cadence/I8 (5)). */
const GOAL_VERDICT: Record<string, { group: string; word: string }> = {
  没达到: { group: 'missed', word: 'not met' }, 部分: { group: 'partly', word: 'partly' }, 没核: { group: 'unaudited', word: 'not checked' }, 达到: { group: 'met', word: 'met' },
}
/** The open goals' groups, the ones that want someone first; met folds (BOARD_RULES). */
const GOAL_GROUPS: (Omit<BoardGroup, 'rows'> & { say: string })[] = [
  { id: 'missed', label: 'Not met', mark: 'idle', say: 'not met' },
  { id: 'partly', label: 'Partly met', mark: 'doing', say: 'partly' },
  { id: 'unaudited', label: 'Not audited yet', mark: 'todo', say: 'not audited' },
  { id: 'met', label: 'Met', mark: 'done', fold: true, say: 'met' },
]

const SHORT_WORD: Record<CardState, string> = { you: 'you', idle: 'still', waiting: 'others', doing: 'doing', todo: 'new', done: 'done' }
const NOW_KEY: Record<string, CardState> = { 'you': 'you', 'idle': 'idle', 'waiting': 'waiting', 'doing': 'doing', 'not-started': 'todo' }

/** An item as the cards and the items' full form see it: its group, the line it belongs to when not this one, how long
 *  it has stood. */
export type ItemRow = { id: string; title: string; key: CardState; other: string | null; aside: string; agoMin: number; overdue: boolean; item: PlanItem | null; /** Another line's item: what it waits on, as the round's includes say it. */ why?: string | null }

const hoursText = (min: number) => (min >= 1440 ? `${Math.round(min / 1440)} d` : min >= 60 ? `${Math.round(min / 60)} h` : `${Math.max(1, Math.round(min))} min`)
const TIME_CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const dayCT = (iso: string) => DAY_CT.format(new Date(iso))

/** Provenance marks (impl-brief §5): ✎ before a date the line wrote (a wait's until, a standard's expected_by), △ once
 *  that until has passed (may be stale). Who wrote the wait and when (wait_said) is on hover; △ for commits newer than
 *  the wait needs commit times the page does not read, so it is not drawn. */
export const WROTE = "✎ the line's word; when it was written is not served yet"
/** ✎'s hover: who wrote the wait and when (the ledger's wait_said), else that it is not served. */
export const wroteOf = (i: PlanItem | null | undefined) => (i?.waitSaid ? `✎ written by ${i.waitSaid.by ?? 'the line'} ${TIME_CT.format(new Date(i.waitSaid.at))} CT` : WROTE)
export function lineDate(iso: string, now: number, word = ''): string {
  const past = Date.parse(iso) < now
  return past ? `△ ✎ past ${dayCT(iso)}` : `✎ ${word ? `${word} ` : ''}${dayCT(iso)}`
}

/** The six cases of Push today in the order a row is first counted under (urgency); verify late waits on its field. */
export type PushRow = { id: string; title: string; key: CardState; case: 'cycle' | 'unowned' | 'idle' | 'past' | 'due' | 'stuck'; why: string; who: string; href: string }
const PUSH_CASE_WORD: Record<PushRow['case'], string> = { cycle: 'wait cycles', unowned: 'unowned waits', idle: 'idle', past: 'stale', due: 'due ≤1 day', stuck: 'stuck' }

/** Not delivered as the ledger reads it (I37); a ledger that serves no delivery leaves the done ones out as before. */
const undelivered = (r: ItemRow): boolean => !!r.item && (r.item.delivery ? !r.item.delivery.delivered : r.key !== 'done')

/** Today's push list: every item not delivered that the ledger says wants someone today (items[].flow.push), a wait
 *  nobody can move first, then by urgency (impl-brief §4). A delivered item is not pushed here: what it waits on after
 *  that is verification, the audit page's. */
export function pushList(rows: readonly ItemRow[], href: (r: ItemRow) => string, waits: PlanWaits | null = null): PushRow[] {
  const line = (r: ItemRow): Pick<PushRow, 'why' | 'who'> | null => {
    const f = r.item?.ledgerFlow
    const on = r.item?.waitingOn ? clip(r.item.waitingOn, 30) : 'not named'
    switch (f?.push) {
      case 'cycle': {
        const cycle = waits?.cycles.find(c => c.some(id => id.endsWith(`/${r.id}`)))
        return { why: cycle ? `wait cycle ${cycle.map(id => id.slice(id.lastIndexOf('/') + 1)).join(' → ')}` : 'in a wait cycle', who: 'the lines in it' }
      }
      case 'unowned': return { why: 'waits on something nobody owns', who: 'the line' }
      case 'idle': return { why: `nobody moving${r.aside ? ` ${r.aside}` : ''}`, who: 'the line' }
      case 'past': return { why: f.push_at ? `△ past ${dayCT(f.push_at)}` : '△ past', who: on }
      case 'due': return { why: f.push_at ? `due ${TIME_CT.format(new Date(f.push_at))}` : 'due within a day', who: on }
      case 'stuck': return { why: r.item?.stage?.text ?? (f.push_at ? `a commit waits since ${dayCT(f.push_at)}` : 'a commit waits'), who: 'the land queue' }
      default: return null
    }
  }
  const pushed = rows.filter(undelivered).flatMap(r => { const l = line(r); return l ? [{ id: r.id, title: r.title, key: r.key, case: r.item!.ledgerFlow!.push!, ...l, href: href(r) }] : [] })
  const first = (p: PushRow) => (p.case === 'cycle' ? 0 : p.case === 'unowned' ? 1 : 2 + ITEM_STATES.indexOf(p.key))
  return pushed.sort((a, b) => first(a) - first(b))
}

/** Every item of the view once, in its group: the round's open items as Now groups them (or, with no round going on,
 *  in progress by what the records say and not started), the done ones, and other lines' items the round counts on. */
export function rowsOf(v: LinePlanView): { rows: ItemRow[]; youCount: number; others: number } {
  const rows: ItemRow[] = []
  const add = (i: PlanItem, key: CardState) => {
    // A shipped item waiting on its reading is out of the round: the Verifying block lists it (impl-brief §8).
    if (i.shipped) return
    const ago = i.flow?.ago ?? null
    const min = agoMinutes(ago)
    rows.push({ id: i.id, title: i.title, key, other: i.deliveredBy.length ? i.deliveredBy.map(d => d.line).join(', ') : null, aside: i.overdue ? 'past due' : min ? hoursText(min) : '', agoMin: min, overdue: i.overdue, item: i })
  }
  const closing = v.now?.closing
  if (closing?.round) for (const g of closing.groups) for (const i of g.items) add(i, NOW_KEY[g.key] ?? 'doing')
  else {
    for (const i of v.inProgress) add(i, i.flow ? (i.flow.kind === 'idle' ? 'idle' : i.flow.kind) : i.state === 'waiting' ? 'waiting' : 'doing')
    for (const i of [...v.notStarted.noCommit, ...v.notStarted.noKey]) add(i, 'todo')
  }
  for (const i of v.done.items) add(i, 'done')
  // Other lines' items the round counts on (its includes): their own state; open ones wait on that line.
  let others = 0
  for (const g of v.rounds?.pickedView?.groups ?? [])
    for (const i of g.items)
      if (i.note?.endsWith("'s item") && !rows.some(r => r.id === i.id)) {
        others++
        const key: CardState = i.status === 'ok' ? 'done' : i.status === 'unknown' ? 'todo' : 'waiting'
        rows.push({ id: i.id.slice(i.id.lastIndexOf('/') + 1), title: i.title, key, other: i.note.replace(/'s item$/, ''), aside: '', agoMin: 0, overdue: false, item: null, why: 'why' in i ? (i.why ?? null) : null })
      }
  // Waiting on you with no item of its own (a card the line's session opened): counted in the group, not named.
  const youNamed = rows.filter(r => r.key === 'you').length
  return { rows, youCount: Math.max(0, v.needsYou.length - youNamed), others }
}

/** full: the address of a card block's full form (b=<block>, the page's scope kept); for plan-items, one group's. */
export type PlanCardContext = { line: string; now: number; /** The page's order (order=); urgency when left out. */ order?: PlanOrder; full: (id: PlanCardId, group?: CardState, row?: string) => string }

/** The six groups in the order that wants someone first, the items' card and full form alike. */
export const ITEM_STATES: CardState[] = ['you', 'idle', 'waiting', 'doing', 'todo', 'done']

/** One group of the page's order: its rows in order, the state its dot draws (mixed: each chip draws its own), the
 *  stage of the bar it belongs to (empty under urgency: one run). */
export type OrderGroup = { id: string; label: string; key: CardState; mixed: boolean; stage: string; rows: ItemRow[]; /** The waits in full, when the label is their head. */ title?: string }

const DUE_GROUPS = [
  { id: 'past', label: 'Past its date', key: 'idle' as CardState },
  { id: 'day', label: 'Within a day', key: 'waiting' as CardState },
  { id: 'week', label: 'This week', key: 'doing' as CardState },
  { id: 'later', label: 'Later', key: 'doing' as CardState },
  { id: 'none', label: 'No date', key: 'todo' as CardState },
]
/** Whom an open item waits on or who does it: another line, the party its wait names, you; else no one named. */
export function partyOf(r: ItemRow): string | null {
  if (r.key === 'you') return 'you'
  if (r.other) return r.other
  const on = r.item?.waitOn?.[0]
  if (on) return partySeat(on)
  const w = r.item?.waitingOn?.trim()
  return w ? partyName(w) : null
}
/** The due bucket of an until (DUE_GROUPS' ids): past, within a day, this week, later, or none. */
export function dueBucket(until: string | null | undefined, now: number): string {
  const u = until ? Date.parse(until) : NaN
  if (!Number.isFinite(u)) return 'none'
  if (u < now) return 'past'
  if (u - now <= 86_400_000) return 'day'
  return u - now <= 7 * 86_400_000 ? 'week' : 'later'
}
/** Whom a punch-list item waits on: its wait.on, else the lines delivering what it waits on (delivered_by), else
 *  another line's item its own line, else the page's line (waiting on no one). */
export function punchParty(f: MovingFacts, line: string): string {
  if (f.waitOn?.length) return partySeat(f.waitOn[0])
  if (f.by?.length) return partySeat(f.by[0])
  return f.line ?? line
}
/** A wait.on id as a group: a seat id as it is, another line's item (<line>/I<n>) as its line, the Owner as you. */
export function partySeat(on: string): string {
  const id = on.trim()
  if (id === 'owner') return 'you'
  const slash = id.indexOf('/')
  return slash > 0 ? id.slice(0, slash) : id
}
/** A wait written as a sentence named by its head: up to the first bracket, comma, colon or middle dot, cut to 24
 *  (the whole sentence goes in the group's title). A wait that starts with a separator keeps its first 24. */
export function partyName(w: string): string {
  return clip(waitHead(w), 24)
}
const untilOf = (r: ItemRow) => (r.item?.until ? Date.parse(r.item.until) : NaN)
const byUntil = (a: ItemRow, b: ItemRow) => {
  const x = untilOf(a), y = untilOf(b)
  return (Number.isFinite(x) ? x : Infinity) - (Number.isFinite(y) ? y : Infinity)
}

/** The rows grouped by the page's order (impl-brief §3): every row in exactly one group, only the order changes. Within
 *  a group, nearest until first under due, the ledger's order otherwise. Empty groups are left out. */
export function orderGroups(rows: readonly ItemRow[], order: PlanOrder, now: number): OrderGroup[] {
  const open = rows.filter(r => r.key !== 'done')
  const done = rows.filter(r => r.key === 'done')
  const doneGroup: OrderGroup = { id: 'done', label: CARD_STATE_WORD.done, key: 'done', mixed: false, stage: 'done', rows: done }
  const keep = (gs: OrderGroup[]) => gs.filter(g => g.rows.length)
  if (order === 'flow') {
    const going = ITEM_STATES.filter(k => k !== 'done' && k !== 'todo')
    return keep([
      doneGroup,
      { id: 'in-progress', label: 'In progress', key: 'doing', mixed: true, stage: 'in progress', rows: going.flatMap(k => open.filter(r => r.key === k)) },
      { id: 'not-started', label: 'Not started', key: 'todo', mixed: false, stage: 'not started', rows: open.filter(r => r.key === 'todo') },
    ])
  }
  if (order === 'due') {
    const bucket = (r: ItemRow) => dueBucket(r.item?.until, now)
    return keep([...DUE_GROUPS.map(g => ({ ...g, mixed: true, stage: g.label.toLowerCase(), rows: open.filter(r => bucket(r) === g.id).sort(byUntil) })), doneGroup])
  }
  if (order === 'who') {
    const parties = new Map<string, ItemRow[]>()
    for (const r of open) { const p = partyOf(r); if (p) parties.set(p, [...(parties.get(p) ?? []), r]) }
    const named = [...parties.entries()].sort((a, b) => b[1].length - a[1].length)
    return keep([
      ...named.map(([p, rs]) => {
        const said = [...new Set(rs.flatMap(r => [r.item?.waitingOn?.trim(), (r.item?.waitOn?.length ?? 0) > 1 ? `on ${r.item!.waitOn!.join(', ')}` : undefined]).filter((w): w is string => !!w && w !== p))]
        return { id: `party-${p}`, label: p, key: (p === 'you' ? 'you' : 'waiting') as CardState, mixed: true, stage: 'on others', rows: rs, ...(said.length ? { title: said.join(' · ') } : {}) }
      }),
      { id: 'no-one', label: 'No one named', key: 'todo', mixed: true, stage: 'no one named', rows: open.filter(r => !partyOf(r)) },
      doneGroup,
    ])
  }
  return keep(ITEM_STATES.map(k => ({ id: k, label: CARD_STATE_WORD[k], key: k, mixed: false, stage: '', rows: rows.filter(r => r.key === k) })))
}

/** Each group's count: its rows, the asks waiting on you that name no item, the done items the ledger does not list. */
export function itemCounts(v: LinePlanView) {
  const { rows, youCount, others } = rowsOf(v)
  const unnamedDone = Math.max(0, v.done.total - v.done.items.length)
  const countOf = (k: CardState) => rows.filter(r => r.key === k).length + (k === 'you' ? youCount : k === 'done' ? unnamedDone : 0)
  const total = ITEM_STATES.reduce((n, k) => n + countOf(k), 0)
  return { rows, youCount, others, unnamedDone, countOf, total, done: countOf('done') }
}

export function planCards(v: LinePlanView, ids: readonly string[], ctx: PlanCardContext): CardSummary[] {
  const at = new Date(ctx.now).toISOString()
  const where = v.scope?.where ?? (v.goalShown ? v.goalShown.id : 'Whole line')
  const href = (id: PlanCardId) => ctx.full(id)
  const groupHref = (k: CardState) => ctx.full('plan-items', k)
  const live = v.now != null
  const every = live ? '60 s' : 'on open'
  const { rows, others, countOf, total, done, youCount, unnamedDone } = itemCounts(v)
  const STATES = ITEM_STATES
  const order: PlanOrder = ctx.order ?? 'urgency'
  const open = total - done
  const parts: ChartPart[] = STATES.map(k => ({ key: k, label: SHORT_WORD[k], value: countOf(k), title: `${CARD_STATE_WORD[k]}: ${countOf(k)} of ${total}`, href: groupHref(k) }))
  const conditions = v.now?.closing.conditions ?? []
  // The card's name is the block's registered name: one place says what a block is called.
  const card = (id: PlanCardId, rest: Omit<CardSummary, 'id' | 'name' | 'href' | 'at' | 'every' | 'scope' | 'source' | 'state' | 'exceptions'> & Partial<Pick<CardSummary, 'scope' | 'source' | 'state' | 'exceptions' | 'every' | 'at' | 'name'>>): CardSummary => ({
    id, name: BLOCK_NAME.get(id) ?? id, href: href(id), at, every, scope: where, source: 'system', exceptions: [], state: rest.exceptions?.length ? 'watch' : 'clear', ...rest,
  })

  // Exceptions of the items: nobody moving the longest, past due, waiting the longest; worst first, three at most.
  const itemExceptions: CardException[] = [
    ...rows.filter(r => r.key === 'idle').sort((a, b) => b.agoMin - a.agoMin).slice(0, 2).map(r => ({ key: 'idle' as const, text: `${r.id} ${clip(r.title, 40)}: nobody moving`, aside: r.aside, href: groupHref('idle') })),
    ...rows.filter(r => r.overdue && r.key !== 'done').map(r => ({ key: 'you' as const, text: `${r.id} ${clip(r.title, 40)}: past its due date`, aside: r.item?.due ?? '', href: groupHref(r.key) })),
    ...rows.filter(r => r.key === 'waiting' && r.item?.blocked).sort((a, b) => b.agoMin - a.agoMin).slice(0, 1).map(r => ({ key: 'waiting' as const, text: `${r.id} waits on ${clip(r.item!.blocked!, 40)}`, aside: r.aside, href: groupHref('waiting') })),
  ].slice(0, 3)

  // The line's (or the goal's) delivery as the ledger's rollup counts it (I37); null: not served.
  const lineDl = v.bar.delivered ?? null
  const reading = !!v.bar.unread || (lineDl != null && lineDl.of > 0 && lineDl.pct == null)
  const shortId = (id: string) => id.slice(id.lastIndexOf('/') + 1)
  // The foot row reads All clear only when the rollup leaves nothing undelivered (task m_01M96ZKZWB).
  const notClearOf = (left: string[]): Pick<CardSummary, 'notClear'> => left.length
    ? { notClear: { text: `Not delivered ${left.length}`, title: left.map(shortId).join(', '), href: href('plan-conclusion') } } : {}

  const round = v.now?.closing.round ?? null
  const roundNow = round
  const conditionsNow = conditions
  const rowById = new Map(rows.map(r => [r.id, r]))
  const roundStd = new Set(conditions.map(c => c.id))
  // Delivery and effect in closeWords' words (task m_01M9557W4D): the punch list ticks each item of the round; the
  // observations judge each standard by its due date, across rounds, from the facts the ledger serves per item.
  const met = conditions.filter(c => effectOf(c, ctx.now).kind === 'met').length
  const holds = (r: ItemRow) => (r.item?.standards ?? []).some(x => roundStd.has(x))
  const measuredN = v.measured.reading + v.measured.commits + v.measured.items
  const measuredOf = measuredN + v.measured.self + v.measured.none

  /** The items' bar under the page's order: urgency one run of the six states; any other order its groups as stages,
   *  each split into its rows' states (impl-brief §3, the bar). The asks that name no item and the done items the ledger
   *  does not list count where they belong: waiting on you, done. */
  const barParts = (): ChartPart[] => {
    if (order === 'urgency') return parts
    const groups = orderGroups(rows, order, ctx.now)
    const extraStage = order === 'flow' ? 'in progress' : order === 'due' ? 'no date' : 'on others'
    const stages = [...new Set(groups.map(g => g.stage))]
    // A stage only the uncounted rows fill joins in its place: in progress right after done (flow), else before done.
    const ensure = (st: string) => {
      if (stages.includes(st)) return
      const d = stages.indexOf('done')
      if (order === 'flow') stages.splice(d < 0 ? 0 : d + 1, 0, st)
      else stages.splice(d < 0 ? stages.length : d, 0, st)
    }
    if (unnamedDone) ensure('done')
    if (youCount) ensure(extraStage)
    const ordered = stages
    return ordered.flatMap(st => STATES.map(k => {
      const n = groups.filter(g => g.stage === st).reduce((a, g) => a + g.rows.filter(r => r.key === k).length, 0)
        + (k === 'you' && st === extraStage ? youCount : 0) + (k === 'done' && st === 'done' ? unnamedDone : 0)
      return { key: k, label: SHORT_WORD[k], value: n, stage: st, title: `${st} · ${CARD_STATE_WORD[k]}: ${n}`, href: groupHref(k) }
    }).filter(p => p.value > 0))
  }

  /** Items, split by whether they hold the round's closing (an item that names one of its standards) (impl-brief §3). */
  const itemsByHold = (): CardSummary => {
    const hold = rows.filter(holds)
    const rest = rows.filter(r => !holds(r))
    const openHold = hold.filter(r => r.key !== 'done').length
    const std = (r: ItemRow) => (r.item?.standards ?? []).filter(x => roundStd.has(x)).join(' ')
    // One row per group of the page's order (impl-brief §3); a group that mixes states lets each chip draw its own.
    const section = (list: ItemRow[], name: string, full: boolean, note?: CardGroup['sectionNote']): CardGroup[] => orderGroups(list, order, ctx.now).map(g => ({
      id: g.id, key: g.key, label: g.label, ...(g.title ? { title: g.title } : {}), count: g.rows.length, href: g.mixed ? href('plan-items') : groupHref(g.key), section: name, ...(note ? { sectionNote: note } : {}), ...(g.mixed ? { mixed: true } : {}),
      chips: g.rows.map(r => ({
        id: r.id, text: full ? clip(shortTitle(r.title), 14) : '', aside: full ? `→ ${std(r)}` : r.item?.until ? lineDate(r.item.until, ctx.now) : r.aside, other: r.other != null,
        title: `${r.id} ${r.title}${r.other ? ` · ${r.other}'s item` : ''}${std(r) ? ` · moves ${std(r)}` : ''}${r.aside ? ` · ${r.aside}` : ''}${r.item?.until ? ` · until ${TIME_CT.format(new Date(r.item.until))} CT · ${wroteOf(r.item)}` : ''}`, href: ctx.full('plan-items', r.key, r.id),
        ...(g.mixed ? { key: r.key } : {}),
      })),
    }))
    const othersIn = rest.some(r => r.other != null && !r.item)
    return card('plan-items', {
      size: 'list',
      main: { value: String(openHold), unit: `open hold ${round}` },
      say: `${open} open of ${total} · by ${order}${others ? ` · ${others} from other lines` : ''}`,
      chart: { kind: 'segments', parts: barParts() },
      exceptions: itemExceptions,
      groups: [
        ...section(hold, `Holds closing ${round} · ${hold.length}`, true),
        ...section(rest, `In the round, does not hold it · ${rest.length}`, false, othersIn ? { text: "other lines' items:", owed: 'standard link' } : undefined),
      ],
    })
  }

  /** Delivered: every item of the round and how far each got to PROD (task m_01M963PTXW, returned m_01M967FTGE). One
   *  row per item, whether or not it moves a standard the round names, once however many it moves; a ✓ when every
   *  commit is on PROD, an empty box until then. Delivery words only: whether the work holds once live is the owed
   *  page's, behind the verify link. A timeline from the round's start to its expected close carries today and each
   *  row's until. A past round reads the items it closed on, as they stand now. */
  const closesWhen = (past: { id: string; started?: string | null; ended: string | null; conditions: PlanCondition[]; items?: MovingFacts[]; ledger?: RoundDelivery | null } | null = null): CardSummary => {
    const cl = v.now!.closing
    const conditions = past ? past.conditions : conditionsNow
    const round = past ? past.id : roundNow
    type Row = { id: string; line: string | null; title: string; d: DeliveryState; until: string | null; item: PlanItem | null | undefined; party: string; moves: string[]; /** Accepted by the audit: absent when the ledger does not serve it. */ acceptedAt?: string | null; /** A past round's item: how it left the round. */ left?: MovingFacts['left'] }
    // The round's items and their delivery as the ledger counts them (I37): its members, ticked by delivery alone; the
    // number is the rollup's items_delivered of items_total. The page infers no delivery of its own.
    const L = past ? past.ledger ?? null : cl.ledger ?? null
    const movesOf = new Map<string, string[]>()
    for (const c of conditions) for (const f of c.facts ?? []) movesOf.set(f.id, [...(movesOf.get(f.id) ?? []), c.id])
    const items: Row[] = (L?.members ?? []).map(f => {
      const item = f.line ? null : rowById.get(f.id)?.item
      return { id: f.id, line: f.line, title: f.title, d: deliveryStateOf({ ...f, waitingOn: f.waitingOn ?? item?.waitingOn ?? null }), until: f.until ?? item?.until ?? null, item, party: punchParty(f, ctx.line),
        moves: movesOf.get(f.id) ?? [], ...('acceptedAt' in f ? { acceptedAt: f.acceptedAt } : {}), ...('left' in f ? { left: f.left } : {}) }
    })
    // Both from the rollup or neither: no number is made up from the rows (I37).
    const counted = L?.total != null && L.delivered != null
    const n = counted ? L!.total! : items.length
    const nd = counted ? L!.delivered! : 0
    const untilAt = (r: Row) => { const t = r.until ? Date.parse(r.until) : NaN; return Number.isFinite(t) ? t : Infinity }
    const cmp: Record<PlanOrder, (a: Row, b: Row) => number> = {
      urgency: (a, b) => a.d.rank - b.d.rank || untilAt(a) - untilAt(b),
      flow: (a, b) => b.d.rank - a.d.rank,
      due: (a, b) => untilAt(a) - untilAt(b) || a.d.rank - b.d.rank,
      who: (a, b) => a.d.rank - b.d.rank,
    }
    const itemHref = (id: string) => { const r = rowById.get(id); return r ? ctx.full('plan-items', r.key, r.id) : undefined }
    const untilCell = (until: string | null | undefined, item: PlanItem | null | undefined): CardTableCell => until
      ? { text: `${Date.parse(until) < ctx.now ? 'past ' : ''}${dayCT(until)}`, title: `until ${TIME_CT.format(new Date(until))} CT · ${wroteOf(item)}` }
      : { text: '–', muted: true }
    // The empty box is drawn by the stylesheet at the tick's size (data-box); its text stays for the text face.
    const tickCell = (on: boolean): CardTableCell => (on ? { text: '✓', mark: 'done', title: 'on PROD', tick: true } : { text: '☐', title: 'not on PROD yet', tick: true, box: true })
    // Where a past round's undelivered item went, as its stay says; the page infers none.
    const LEFT_WORD: Record<string, string> = { dropped: 'dropped', left: 'moved out of rounds', open: 'left open' }
    const wentOf = (r: Row): string | null => {
      if (!past || r.d.delivered) return null
      if (!r.left) return 'where it went: not measured'
      if (r.left.outcome === 'carried') return `carried to ${r.left.to ?? '(round not served)'}`
      return LEFT_WORD[r.left.outcome] ?? 'where it went: not measured'
    }
    const stateCell = (r: Row): CardTableCell => {
      const went = wentOf(r)
      const text = `${r.d.text}${went ? ` · ${went}` : ''}`
      const tone = toneOf(r.d.text)
      return { text, title: r.d.title ? `${r.d.title}${went ? ` · ${went}` : ''}` : text, ...(tone ? { chip: { role: tone.role, word: tone.word } } : {}), wrap: true }
    }
    const cellsOf = (r: Row) => [
      tickCell(r.d.delivered),
      // The item wraps as the state does (PROD 12-06 15:00 CT, 390 px: "I24 计划页从…").
      { text: `${r.id} ${clip(shortTitle(r.title), 40)}`, title: `${r.line ? `${r.line}/` : ''}${r.id} ${r.title}${r.moves.length ? ` · moves ${r.moves.join(', ')}` : ''}`, wrap: true, ...(itemHref(r.id) ? { href: itemHref(r.id) } : {}) },
      stateCell(r),
      untilCell(r.until, r.item),
    ] as CardTableCell[]
    // A group of the items not on PROD says how many it lists, nothing worked out (I41).
    const tally = (rs: Row[]) => `${rs.length} not on PROD`
    // What is done sits apart from what is going on (LANE-PLAN-ARCHIVE-FOLD): the items not on PROD are listed, the
    // ones on PROD fold into one row that opens on a click; the number and the share count both all the same.
    const onProd = items.filter(r => r.d.delivered).sort(cmp[order])
    const going = items.filter(r => !r.d.delivered)
    // urgency and flow: one list, no heads; due and who group the items by their until, or by whom each waits on.
    const goingRows: NonNullable<CardSummary['table']>['rows'] = order === 'due' || order === 'who' ? (() => {
      const sets: { id: string; label: string; title?: string; rows: Row[] }[] = order === 'due'
        ? DUE_GROUPS.map(g => ({ id: g.id, label: g.label, rows: going.filter(r => dueBucket(r.until, ctx.now) === g.id).sort(cmp.due) }))
        : (() => {
          const by = new Map<string, Row[]>()
          for (const r of going) by.set(r.party, [...(by.get(r.party) ?? []), r])
          // Parties by how many they hold; the line's own work, waiting on no one, last.
          return [...by.entries()].sort((a, b) => Number(a[0] === ctx.line) - Number(b[0] === ctx.line) || b[1].length - a[1].length)
            .map(([p, rs]) => ({ id: p, label: p === ctx.line ? `${p} · not waiting` : p, title: [...new Set(rs.map(r => r.item?.waitingOn).filter((w): w is string => !!w))].join(' · ') || undefined, rows: rs.sort(cmp.who) }))
        })()
      return sets.filter(s => s.rows.length).flatMap(s => [
        { id: `g-${s.id}`, cells: [], group: { text: s.label, aside: tally(s.rows), ...(s.title ? { title: s.title } : {}) } },
        ...s.rows.map(r => ({ id: `${s.id}-${r.id}`, cells: cellsOf(r) })),
      ])
    })() : [...going].sort(cmp[order]).map(r => ({ id: `i-${r.id}`, cells: cellsOf(r) }))
    // By urgency (the default), the board's groups (BOARD_RULES): in progress, waiting on others, not started (the queue),
    // and on PROD folded; each in its state colour, three rows shown, the rest under +N more.
    const stageOf = (r: Row): 'doing' | 'waiting' | 'todo' => (r.d.text.startsWith('waits on') || r.d.text.includes(' · waits on ') ? 'waiting' : r.d.rank >= 2 ? 'doing' : 'todo')
    const boardGroups: BoardGroup[] = [
      { id: 'doing', label: 'In progress', mark: 'doing', rows: going.filter(r => stageOf(r) === 'doing').sort(cmp.urgency).map(r => ({ id: `i-${r.id}`, cells: cellsOf(r) })) },
      { id: 'waiting', label: 'Waiting on others', mark: 'waiting', rows: going.filter(r => stageOf(r) === 'waiting').sort(cmp.urgency).map(r => ({ id: `i-${r.id}`, cells: cellsOf(r) })) },
      { id: 'todo', label: 'Not started', mark: 'todo', rows: going.filter(r => stageOf(r) === 'todo').sort(cmp.due).map(r => ({ id: `i-${r.id}`, cells: cellsOf(r) })) },
      { id: 'on-prod', label: 'On PROD', mark: 'done', fold: true, rows: onProd.map(r => ({ id: `i-${r.id}`, cells: cellsOf(r) })) },
    ]
    const byBoard = order === 'urgency' && !past
    const tableRows: NonNullable<CardSummary['table']>['rows'] = byBoard ? boardRows(boardGroups) : [
      ...goingRows,
      ...(onProd.length ? [{ id: 'g-on-prod', cells: [], group: { text: `On PROD · ${onProd.length}`, fold: true, title: 'every commit of these items is on PROD; counted in the number above' } }] : []),
      ...onProd.map(r => ({ id: `i-${r.id}`, cells: cellsOf(r), under: 'g-on-prod' })),
    ]
    const lateN = going.filter(r => r.until && Date.parse(r.until) < ctx.now).length
    const deliveredTone: Mark = counted && nd === n ? 'done' : lateN ? 'you' : 'doing'
    const start = past?.started ?? cl.started ?? null
    const end = past?.ended ?? cl.expectedClose ?? null
    return card('plan-conclusion', {
      // A past round says when it ended, not "closed": its number may be short of all (CoS m_01M96C3P2G).
      name: 'Delivered', size: 'hero', ...(past ? { scope: `${where} · ${past.ended ? `ended ${dayCT(past.ended)}` : 'ended: when not served'}` } : {}),
      // The rollup's numbers only (I41): while it reads items not read yet, the page says reading and draws no number
      // lower than the settled one (PROD 12-06 19:53 CT: 4 of 6, then 5, then 6 of 6 within two minutes of a release).
      main: L?.unread ? { value: 'reading', unit: `on PROD: ${L.unread} item${L.unread === 1 ? '' : 's'} not read yet` }
        : counted ? { value: `${nd} of ${n}`, unit: 'on PROD', tone: deliveredTone, ...(L?.pct != null ? { pct: `${Math.round(L.pct)}%` } : {}), ...(past && L?.left.length ? { aside: `${L.left.length} left undelivered` } : {}) }
        : { value: 'not measured', unit: 'on PROD: the round serves no rollup' },
      say: `${round}${past ? ` ended${past.ended ? ` ${TIME_CT.format(new Date(past.ended))} CT` : ''}` : ''} · ${counted ? `${nd} of ${n} items on PROD` : 'delivery not measured'}`,
      side: [
        ...(past ? [past.ended ? `${round} ended ${TIME_CT.format(new Date(past.ended))} CT` : `${round} is past: when it ended is not served`] : cl.expectedClose ? [`${round} closes about ${dayCT(cl.expectedClose)} (the line's word)`] : []),
        ...conditions.filter(c => c.deferredTo).map(c => `${c.id} goes to ${c.deferredTo!.slice(c.deferredTo!.lastIndexOf('/') + 1)}`),
      ],
      owed: cl.expectedClose || past ? [] : ['round.expected_close'],
      // Conclusion format v1: a number the ledger does not serve reads unmeasured, not clear.
      ...(counted && !L?.unread ? {} : { state: 'unmeasured' as const }),
      chart: null,
      // The colour key of its groups beside the number (BOARD_RULES), on PROD counted from the rollup's rows as listed.
      ...(byBoard ? { legend: boardChart(boardGroups).legend, keyFirst: true } : {}),
      ...(start && end ? { beside: { kind: 'span' as const, start, end, now: ctx.now, marks: items.filter(r => r.until && !r.d.delivered).map(r => ({ at: r.until!, key: stageOf(r) as CardState, title: `${r.id} ${r.d.text} · until ${TIME_CT.format(new Date(r.until!))} CT` })) } } : {}),
      table: {
        columns: ['', 'Item', 'State', 'Until'], rows: tableRows,
        legend: { note: DELIVERY_RULE, groups: [{ head: 'Delivered', words: DELIVERY_WORDS }], fold: true },
      },
      foot: [`${counted ? n : items.length} items in ${round}`],
      ...notClearOf(L?.left ?? []),
    })
  }

  // Whole line: the items not delivered, folded, each with its title and where it stopped (task m_01M96ZKZWB). Goals
  // are not drawn here: they and rounds are kept apart and have their own block, Goals (Owner 12-06).
  const leftTable = (): NonNullable<CardSummary['table']> => ({ columns: ['Item', '', 'State', 'Until'], layout: 'goals', rows: leftRows() })

  /** The rollup's left_ids as folded rows: the item and its title, where it stopped (delivery.why), its until; the
   *  ledger's words only (task m_01M96ZKZWB). An id the ledger serves no entry for says so. */
  const leftRows = (): NonNullable<CardSummary['table']>['rows'] => {
    const left = lineDl?.items ?? (lineDl?.left ?? []).map(id => ({ id, title: null, delivery: null, until: null, waitingOn: null }))
    if (!left.length) return []
    const own = (id: string) => id.startsWith(`${ctx.line}/`) || !id.includes('/')
    return [
      { id: 'g-left', cells: [], group: { text: `Not delivered · ${left.length}`, fold: true, title: "the ledger's rollup: the items not delivered (left_ids)" } },
      ...left.map(it => {
        const d = deliveryStateOf({ delivery: it.delivery ?? undefined, waitingOn: it.waitingOn })
        const tone = toneOf(d.text)
        const name = own(it.id) ? shortId(it.id) : it.id
        const r = own(it.id) ? rowById.get(shortId(it.id)) : undefined
        return { id: `left-${it.id}`, under: 'g-left', cells: [
          { text: `${name} ${it.title ? clip(shortTitle(it.title), 40) : '(title not served)'}`, title: `${it.id} ${it.title ?? ''}`.trim(), wrap: true, ...(r ? { href: ctx.full('plan-items', r.key, r.id) } : {}) },
          { text: '' },
          { text: d.text, title: d.title ?? d.text, wrap: true, ...(tone ? { chip: { role: tone.role, word: tone.word } } : {}) },
          it.until ? { text: `${Date.parse(it.until) < ctx.now ? 'past ' : ''}${dayCT(it.until)}`, title: `until ${TIME_CT.format(new Date(it.until))} CT` } : { text: '–', muted: true },
        ] as CardTableCell[] }
      }),
    ]
  }

  /** The items not delivered, in time: from the first commit (or when it was written) to today, then to its date if the
   *  ledger has one; the ones begun first. */
  const timeline = (): KindFace | undefined => {
    const rows = (lineDl?.items ?? []).flatMap(it => {
      const start = Date.parse(it.begun ?? it.since ?? '')
      if (!Number.isFinite(start)) return []
      return [{ id: it.id, text: `${shortId(it.id)} ${shortTitle(it.title ?? '')}`, title: `${it.id} ${it.title ?? ''} · ${it.delivery?.why ?? ''}`, start, end: it.until ? Date.parse(it.until) : null, state: it.begun ? 'doing' as const : 'todo' as const, aside: !it.begun ? 'not begun' : it.progress ? `${it.progress.done} of ${it.progress.total}` : '' }]
    })
    return rows.length ? { kind: 'timeline', now: ctx.now, due: null, rows: rows.sort((a, b) => Number(a.state === 'todo') - Number(b.state === 'todo') || a.start - b.start) } : undefined
  }

  // The conclusion format v1: the Interface line first, the same words on every line's conclusion (capabilityBlocks),
  // carried on the view by the block that read the map (briefModel.linePlanBuilt).
  const withInterface = (c: CardSummary): CardSummary => ({ ...c, side: [v.iface ?? 'Interface: not read', ...(c.side ?? [])] })
  const make: Record<PlanCardId, () => CardSummary> = {
    'plan-conclusion': () => withInterface(round ? closesWhen() : v.now?.closing.past ? closesWhen(v.now.closing.past) : card('plan-conclusion', {
      size: 'hero',
      // Delivery as the ledger counts it (I37): the rollup's items_delivered of items_total; nothing inferred from status.
      // While the rollup reads items not read yet, or serves no percent of items it has, the page says reading and
      // draws no number (I41).
      main: reading ? { value: 'reading', unit: `delivered: ${v.bar.unread ? `${v.bar.unread} item${v.bar.unread === 1 ? '' : 's'} not read yet` : 'the ledger serves no share yet'}` }
        : lineDl ? { value: `${Math.round(lineDl.pct!)}%`, unit: 'delivered' } : { value: '–', unit: 'delivered: not measured' },
      say: reading ? 'delivery not read yet' : lineDl ? `${lineDl.n} of ${lineDl.of} delivered · ${lineDl.left.length} not delivered` : 'delivery not served by the ledger',
      side: lineDl && !reading ? [`${lineDl.n} of ${lineDl.of} items delivered`] : [],
      ...(lineDl && !reading ? {} : { state: 'unmeasured' as const }),
      // The undelivered as one link to the list with their titles, no ids here (I42 rule, ui-design m_01M973NHT5).
      ...(lineDl?.left.length && !reading ? { link: { text: `${lineDl.left.length} not delivered ›`, href: href('plan-conclusion'), title: "the ledger's left_ids, each with its title: the folded Not delivered rows" } } : {}),
      chart: lineDl ? { kind: 'segments', tall: true, parts: [
        { key: 'done', label: 'delivered', value: lineDl.n, title: `${lineDl.n} items delivered` },
        { key: 'none', label: 'not delivered', value: lineDl.left.length, title: lineDl.left.map(shortId).join(', ') || 'none' },
      ] } : null,
      ...(lineDl?.left.length ? { table: leftTable(), ...(reading ? {} : { face: timeline() }) } : {}),
      ...notClearOf(lineDl?.left ?? []),
      // The count is the rollup's when it serves one: the page's own list leaves out what past rounds took in from other lines.
      foot: [lineDl ? `${lineDl.of} items in the ledger's rollup` : `${total} items = ${total - others} this line + ${others} other lines`, `measured by the system ${measuredN} of ${measuredOf} open`],
    })),
    'plan-items': () => (round ? itemsByHold() : card('plan-items', {
      size: 'list',
      main: { value: String(open), unit: `open of ${total}` },
      say: `every item once, grouped by state${others ? ` · ${others} from other lines counted` : ''}`,
      chart: { kind: 'columns', parts },
      exceptions: itemExceptions,
      groups: STATES.filter(k => countOf(k) > 0).map((k): CardGroup => ({
        key: k, label: CARD_STATE_WORD[k], count: countOf(k), href: groupHref(k),
        // An item from another line says its own short name like any other (its line goes to the hover text): two lines'
        // I25 read apart (design review 12-06 B2); the chip lands on its row in the full form (B3).
        chips: rows.filter(r => r.key === k).map(r => ({ id: r.id, text: clip(shortTitle(r.title), 14), aside: r.aside, other: r.other != null, title: `${r.id} ${r.title}${r.other ? ` · ${r.other}'s item` : ''}${r.aside ? ` · ${r.aside}` : ''}`, href: ctx.full('plan-items', k, r.id) })),
      })),
    })),
    'plan-push-today': () => {
      const push = pushList(rows, r => ctx.full('plan-items', r.key, r.id), v.waits ?? null)
      const by = (c: PushRow['case']) => push.filter(p => p.case === c).length
      // An open item whose flow the ledger did not serve is not measured, never nothing to push; a done one has none.
      const served = rows.filter(r => r.key !== 'done' && undelivered(r)).every(r => r.item!.ledgerFlow)
      const cases = ['cycle', 'unowned', 'stuck', 'due', 'idle', 'past'] as const
      // The round closes on delivery alone (ready_to_close, I37): how many of its items are delivered and how many left.
      const rl = v.now?.closing.ledger
      const closeLine = rl?.ready ? 'all on PROD · ready to close' : rl && rl.total != null && rl.delivered != null ? `closes when ${rl.total} of ${rl.total} on PROD · ${rl.total - rl.delivered} left` : null
      // The board's groups (BOARD_RULES), in the order a row is pushed: what nobody can move first, then what is late,
      // then what comes due, then what sits idle (Owner 12-06: grouped, coloured, a key, three rows a group).
      const GROUPS: { id: string; cases: PushRow['case'][]; label: string; mark: CardState }[] = [
        { id: 'waits', cases: ['cycle', 'unowned'], label: 'Wait cycle or unowned', mark: 'waiting' },
        { id: 'late', cases: ['past', 'stuck'], label: 'Late: past its until or stuck', mark: 'you' },
        { id: 'due', cases: ['due'], label: 'Due within a day', mark: 'doing' },
        { id: 'idle', cases: ['idle'], label: 'Nobody moving', mark: 'idle' },
      ]
      const rowOf = (p: PushRow): BoardRow => ({ id: `push-${p.id}`, cells: [
        { text: `${p.id} ${shortTitle(p.title)}`, title: p.title, href: p.href, wrap: true },
        { text: p.why, wrap: true, muted: true },
        { text: p.who, title: `ask ${p.who}` },
      ] })
      const groups = GROUPS.map(g => ({ ...g, rows: push.filter(p => g.cases.includes(p.case)).map(rowOf) }))
      const late = groups[1]!.rows.length
      return card('plan-push-today', {
        size: push.length ? 'hero' : 's', scope: `${v.goalShown?.id ?? 'Whole line'} · now · always by urgency`,
        main: { value: String(push.length), unit: 'to push', tone: !push.length ? 'done' : late ? 'you' : groups[0]!.rows.length ? 'waiting' : groups[3]!.rows.length && !groups[2]!.rows.length ? 'idle' : 'doing' },
        say: `${closeLine ? `${closeLine} · ` : ''}${push.length ? cases.map(c => `${PUSH_CASE_WORD[c]} ${by(c)}`).join(' · ') : 'nothing to push'}`,
        ...boardChart(groups),
        ...(push.length ? { table: { columns: ['Item', 'Why', 'Ask'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
        ...(served ? {} : { owed: ['item flow'] }),
        zero: push.length === 0 && served,
      })
    },
    // Owed (task m_01M9557W4D): what delivery left to pay back, in one small card lighter than Items and Push today:
    // observations not met (standards whose delivery is in, judged by due date across rounds, the same whichever round
    // is picked) plus the line's tech debt entries. Its full form lists the observations.
    'plan-verifying': () => {
      const obs = v.observations
      const debtN = v.debt.count
      const rs = (obs ?? []).map(c => ({ c, e: effectOf(c, ctx.now) }))
      // Owed: the owed page's rule (owedObservations), so the two count the same.
      const open = owedObservations(obs ?? [], ctx.now)
      const overdue = open.filter(r => r.e.kind === 'overdue').length
      const next = open.filter(r => r.e.due && r.e.kind !== 'overdue').sort((a, b) => Date.parse(a.e.due!) - Date.parse(b.e.due!))[0]
      const notRead = [...(obs ? [] : ['observations (no rounds)']), ...(debtN == null ? ['debt'] : [])]
      // Its number opens the owed page for the line (task m_01M9557W4D part 2), not the plan's own full form.
      return { ...card('plan-verifying', {
        size: 's', scope: `${v.goalShown?.id ?? 'Whole line'} · all rounds`,
        main: { value: obs || debtN != null ? String(open.length + (debtN ?? 0)) : '–', unit: 'owed' },
        say: `${open.length} dated standards not met · ${debtN ?? '–'} debt · overdue ${overdue}${next ? ` · next due ${dayCT(next.e.due!)}` : ''}`,
        chart: null,
        state: overdue ? 'watch' : 'clear',
        ...(notRead.length ? { notMeasured: notRead } : {}),
        ...(rs.some(r => deliveryOf(r.c).owed) ? { owed: ['accepted_at'] } : {}),
        zero: open.length === 0 && (debtN ?? 0) === 0 && notRead.length === 0,
      }), href: `#brief?preset=owed&line=${encodeURIComponent(ctx.line)}` }
    },
    'plan-closing': () => {
      // Nothing to close folds into the foot row, not a medium card with a dash (design review 12-06 B5).
      // A round going on with no closing standards (rounds hold items only since the goal layer went, 5-approvals/I41)
      // says so, not that no round is going on (I20 check 12-08: the page read "R6 now" beside "no round going on").
      if (!v.now?.closing.round) {
        const going = v.rounds?.cards.find(c => c.when === 'now')
        const say = going ? `${going.id.slice(going.id.lastIndexOf("/") + 1)} has no closing standards: it closes when its items are delivered` : 'no round going on here: nothing to close'
        return card('plan-closing', { size: 's', main: { value: '–', unit: '' }, say, chart: null, state: 'unmeasured' })
      }
      // The closing card reads Effect in closeWords' words (task m_01M9557W4D): the same set as Closes when.
      const effOf = (c: PlanCondition) => effectOf(c, ctx.now)
      const word = (c: PlanCondition) => { const x = effOf(c); return x.detail ? `${x.text} (${x.detail})` : x.text }
      const key = (c: PlanCondition): CardState | 'none' => { const m = effOf(c).mark; return m === 'none' || m.startsWith('grey') ? 'none' : m as CardState }
      const unmeasured = conditions.filter(c => effOf(c).kind === 'no number yet').map(c => c.id)
      const unbound = conditions.filter(c => effOf(c).kind === 'no reading').map(c => c.id)
      const unshipped = conditions.filter(c => effOf(c).kind === 'not shipped yet').map(c => c.id)
      return card('plan-closing', {
        size: 'm',
        main: { value: `${met} of ${conditions.length}`, unit: 'met' },
        say: conditions.length ? [...conditions.filter(c => key(c) !== 'none').map(c => `${c.id} ${word(c)}`), ...(unmeasured.length ? [`${unmeasured.join(', ')} no number yet`] : []), ...(unbound.length ? [`${unbound.join(', ')} no reading`] : []), ...(unshipped.length ? [`${unshipped.join(', ')} not shipped yet`] : [])].join(' · ') : 'the round names no standard to close on',
        chart: { kind: 'cells', parts: conditions.map(c => ({ key: key(c), label: c.id, sub: word(c), title: `${c.id} ${c.title ?? ''}: ${word(c)} · ${c.reason}${c.movedBy?.length ? ` · moved by ${c.movedBy.join(', ')}` : ''}` })) },
        exceptions: conditions.filter(c => ['not met', 'overdue'].includes(effOf(c).kind)).slice(0, 3).map(c => ({ key: key(c) as CardState, text: `${c.id} ${word(c)}: ${clip(c.reason, 50)}`, aside: c.movedBy?.length ? `by ${c.movedBy.join(', ')}` : '', href: href('plan-closing') })),
        zero: false,
      })
    },
    'plan-idle': () => {
      const idle = v.idle
      if (!idle || idle.reason) return card('plan-idle', { size: 'm', scope: 'whole line', main: { value: '–', unit: '' }, say: idle?.reason ?? 'not read on this face', chart: null, state: 'unmeasured' })
      const n = idle.rows.length
      const working = idle.rows.filter(r => r.kind === 'working').length
      const free = n - working
      const mailOf = new Map((idle.mail?.rows ?? []).map(m => [m.thread, m]))
      const kinds = Object.entries(idle.counts).filter(([k, c]) => c && k !== 'working').map(([k, c]) => `${IDLE_LABEL[k as keyof typeof IDLE_LABEL]} ${c}`)
      return card('plan-idle', {
        size: 'm', scope: 'whole line',
        main: { value: String(free), unit: `free of ${n}` },
        say: `${working} working${kinds.length ? ` · ${kinds.join(' · ')}` : ''}`,
        chart: { kind: 'dots', parts: idle.rows.map(r => ({ key: r.kind === 'working' ? 'doing' : 'todo', ring: (r.mail?.unread ?? mailOf.get(r.thread)?.unread ?? 0) > 0, title: `${r.name ?? r.thread.slice(0, 8)}: ${r.label}${r.mail ? ` · ${r.mail.unread} letters unread, oldest ${hoursText(r.mail.waitingMinutes)}` : ''}` })), left: `working ${working}`, right: `free ${free} · ring = letters waiting` },
        // Letters waiting unread: on a side's own row, or on a thread that is no side (idle.mail keeps only those).
        exceptions: [...idle.rows.flatMap(r => (r.mail && r.kind !== 'working' ? [{ name: r.name, thread: r.thread, ...r.mail }] : [])), ...(idle.mail?.rows ?? []).filter(m => !m.busy)]
          .sort((a, b) => b.waitingMinutes - a.waitingMinutes).slice(0, 3)
          .map(m => ({ key: 'idle' as const, text: `${m.name ?? m.thread.replace(/^(thread:)?(local_)?/, '').slice(0, 8)} · ${m.unread} letter${m.unread === 1 ? '' : 's'} unread`, aside: hoursText(m.waitingMinutes), href: href('plan-idle') })),
      })
    },
    'plan-rhythm': () => {
      const r = v.rhythm
      const hours = Math.max(1, Math.round((r.to - r.from) / 3_600_000))
      const days = v.changed.days
      return card('plan-rhythm', {
        size: 'm',
        // The window goes into the sentence: "to PROD · 26 h" wrapped under its number at 768 (design review 12-06 B8).
        main: r.reason ? { value: '–', unit: '' } : { value: String(r.commits), unit: 'to PROD' },
        say: r.reason ?? `in ${hours} h · ${r.releases} release${r.releases === 1 ? '' : 's'}${r.medianMinutes != null ? ` · commit → PROD median ${r.medianMinutes} min` : ''}`,
        chart: days.length ? { kind: 'days', parts: days.map(d => ({ label: String(Number(d.day.slice(8))), value: d.commits, title: `${d.day}: ${d.commits} commits reached PROD · ${d.done} items done` })) } : null,
        ...(r.reason ? { state: 'unmeasured' as const } : {}),
        ...(days.length ? {} : { notMeasured: ['commits by day: the ledger served no daily record'] }),
      })
    },
    'plan-rounds': () => {
      const r = v.rounds
      if (!r) {
        // Rounds kept under goals are not this line's whole: say the goals' rounds going on, not "no rounds" (design review 12-06 A7).
        const per = v.goals.filter(g => g.round)
        if (per.length) return card('plan-rounds', { size: 's', main: { value: String(per.length), unit: `goal${per.length === 1 ? '' : 's'} with a round` }, say: `rounds are per goal: ${per.map(g => `${g.id} ${g.round}`).join(' · ')}; pick a goal`, chart: null, state: 'clear' })
        return card('plan-rounds', { size: 's', main: { value: '–', unit: '' }, say: 'this line writes no rounds', chart: null, state: 'unmeasured' })
      }
      const cur = r.cards.find(c => c.when === 'now')
      const past = r.cards.filter(c => c.when === 'past').at(-1)
      const share = (t: string | undefined) => { const m = /(\d+) of (\d+)/.exec(t ?? ''); return m ? Number(m[1]) / Math.max(1, Number(m[2])) : null }
      const frac = (t: string | undefined) => { const m = /(\d+) of (\d+)/.exec(t ?? ''); return m ? `${m[1]}/${m[2]}` : t ?? '' }
      // The round going on says the conclusion's count when the page counts that round (one number for one round);
      // a closed round says the count it closed with.
      const counted = v.now?.closing.round ?? null
      const ahead = r.candidates.filter(c => c.ahead)
      const ofRound = (c: (typeof r.cards)[number]) => (c.when === 'now' && counted === c.id ? `${done} of ${total}` : c.main?.value)
      return card('plan-rounds', {
        size: 's', scope: v.goalShown?.id ?? 'Whole line',
        main: { value: r.picked, unit: cur && cur.id === r.picked ? 'now' : '' },
        // Candidates with work while the round going on is not closed: counted, never 0 (round review 12-06, m_01M94M25Z4).
        say: [past ? `${past.id} ${past.lines[0] ?? ''}`.trim() : null, `next: ${r.candidates.length} candidate${r.candidates.length === 1 ? '' : 's'}`, ahead.length && r.aheadOf ? `${ahead.length} worked ahead of ${r.aheadOf}` : null].filter(Boolean).join(' · '),
        chart: { kind: 'steps', parts: r.cards.map(c => ({ label: c.when === 'next' ? 'Next' : c.id, sub: c.when === 'next' ? `${r.candidates.length} cand.${ahead.length ? ` · ${ahead.length} ahead` : ''}` : frac(ofRound(c)), share: c.when === 'next' ? null : share(ofRound(c)) ?? 0, title: `${c.title} · ${c.when === 'now' && counted === c.id ? `${done} of ${total} done, as Conclusion counts it` : c.main ? `${c.main.value} ${c.main.label}` : c.tag}`, href: c.href })) },
      })
    },
    'plan-happening': () => {
      const hour = v.recent.rows.filter(x => ctx.now - Date.parse(x.at) <= 3_600_000)
      const newest = v.recent.rows[0]
      if (v.recent.reason && !v.recent.rows.length) return card('plan-happening', { size: 's', main: { value: '–', unit: '' }, say: v.recent.reason, chart: null, state: 'unmeasured' })
      return card('plan-happening', {
        size: 's', every: live ? '60 s' : every,
        main: { value: String(hour.length), unit: 'in the hour' },
        // Who did what, and how long ago: "ui-chief accepted ISSUE-114 · 14 min". The item it moved stays in the full form
        // (design review 12-06 B11: the card read "not tied to an item accepted: …").
        say: newest ? `${newest.who} ${newest.text.replace(/: /, ' ')} · ${newest.ago}` : v.recent.reason ?? 'nothing in the last day',
        chart: { kind: 'ticks', spanMinutes: 60, parts: hour.map(x => ({ minutesAgo: (ctx.now - Date.parse(x.at)) / 60_000, title: `${x.ago} ago · ${x.item} · ${x.text}` })) },
      })
    },
    'plan-handed-out': () => {
      const h = v.handedOut
      const tasks = h.groups.flatMap(g => g.tasks)
      if (h.reason && !tasks.length) return card('plan-handed-out', { size: 's', scope: 'whole line · 30 d', main: { value: '–', unit: '' }, say: h.reason, chart: null, state: 'unmeasured' })
      const closed = tasks.filter(t => /deliver|accept|close|cancel|withdraw|expire|return/.test(t.state)).length
      const openN = tasks.length - closed
      return card('plan-handed-out', {
        size: 's', scope: 'whole line · 30 d',
        main: { value: String(openN), unit: `open of ${tasks.length}` },
        say: `${closed} delivered or closed · ${h.sent} sent · ${h.received} received`,
        chart: { kind: 'segments', parts: [
          { key: 'doing', label: 'open', value: openN, title: `${openN} task letters open` },
          { key: 'todo', label: 'closed', value: closed, title: `${closed} delivered, accepted or closed` },
        ] },
      })
    },
    'plan-depends': () => {
      const d = v.deps
      const n = d.within.length + d.outward.length + d.inward.length
      return card('plan-depends', {
        size: 's',
        main: { value: String(n), unit: '' },
        say: n ? [...d.outward.slice(0, 2).map(x => `${x.item} on ${x.on}`), ...d.inward.slice(0, 1).map(x => `${x.item} from ${x.from}`)].join(' · ') : 'nothing waits on another item or line',
        chart: { kind: 'segments', parts: [
          { key: 'waiting', label: 'on others', value: d.outward.length, title: `${d.outward.length} open items wait on another line` },
          { key: 'grey-2', label: 'within', value: d.within.length, title: `${d.within.length} wait on another item of this line` },
          { key: 'todo', label: 'on us', value: d.inward.length, title: `${d.inward.length} other lines' items handed to this line` },
        ] },
        zero: n === 0,
      })
    },
    'plan-debt': () => {
      const d = v.debt
      if (d.count == null) return card('plan-debt', { size: 's', scope: 'whole line', every: '5 min', main: { value: '–', unit: '' }, say: d.reason ?? 'not read', chart: null, state: 'unmeasured' })
      const by = (p: string) => d.entries.filter(e => e.priority === p).length
      return card('plan-debt', {
        size: 's', scope: 'whole line', every: '5 min',
        main: { value: String(d.count), unit: d.count === 1 ? 'entry' : 'entries' },
        say: d.oldest ?? 'oldest: not measured yet',
        chart: { kind: 'segments', parts: ['P0', 'P1', 'P2', 'P3'].map((p, i) => ({ key: (['grey-1', 'grey-1', 'grey-2', 'grey-3'] as const)[i], label: p, value: by(p), title: `${by(p)} entries at ${p}` })).filter(p => p.label !== 'P0' || p.value) },
        ...(d.oldest ? {} : { notMeasured: ['how old the oldest entry is'] }),
        zero: d.count === 0,
      })
    },
    'plan-note': () => {
      const n = v.lineNote
      if (!n || 'missing' in n) return card('plan-note', { size: 's', source: 'line', every: 'when written', main: { value: '–', unit: '' }, say: n ? n.missing : 'not read', chart: null, state: 'unmeasured' })
      const min = n.at ? (ctx.now - Date.parse(n.at)) / 60_000 : null
      const ago = min == null ? null : hoursText(min).split(' ')
      return card('plan-note', {
        size: 's', source: 'line', every: 'when written',
        main: ago ? { value: ago[0], unit: `${ago[1]} ago` } : { value: '–', unit: '' },
        say: clip(n.text.replace(/\s+/g, ' '), 80),
        chart: { kind: 'line', key: n.stale ? 'idle' : 'done', text: n.stale ? 'ledger changed after it' : 'ledger unchanged since', title: n.stale ? 'The ledger changed after the note was written: it may be out of date' : 'The ledger has not changed since the note: it still holds' },
      })
    },
    // The line's goals, one row each, apart from its rounds (Owner 12-06): abstract targets set while planning, which grow
    // round by round beside the items and are read later to audit where the rounds got to. Nothing is counted from them
    // and no item hangs under one. Each open goal sits in the group of the audit's newest conclusion on it, in the board's
    // palette (8-4-cadence/I8 (5)): not met idle, partly doing, never audited todo, met done and folded; closed ones fold
    // last. The round a goal was set in is not served yet (asked of approvals, m_01M97FCJZJ).
    // What the line is for, in its own words (ADDING-A-BLOCK v2.0): the goal shown, else the line's; drawn as the
    // line's words (dashed, LINE), never as the system's.
    'plan-goal': () => {
      const shown = v.goalShown ? v.goals.find(g => g.id === v.goalShown!.id) : null
      // The goal shown; else the line's own goal; else its open goals' titles, as the ledger keeps them.
      const openGoals = v.goals.filter(g => !g.closed)
      const words = shown?.title ?? v.goal ?? (openGoals.length ? openGoals.map(g => (openGoals.length > 1 ? `${g.id} ${g.title}` : g.title)).join(' · ') : null)
      if (!words?.trim()) return card('plan-goal', { size: 's', scope: 'whole line', main: { value: '–', unit: '' }, say: 'the ledger keeps no goal for this line', chart: null, state: 'unmeasured' })
      const open = v.goals.filter(g => !g.closed).length
      return card('plan-goal', {
        size: 's', source: 'line', scope: shown ? shown.id : 'whole line',
        main: { value: shown?.id ?? (open ? String(open) : 'Goal'), unit: shown ? '' : open ? `goal${open === 1 ? '' : 's'} open` : '' },
        say: clip(words, 160), chart: null,
      })
    },
    // The next round's candidates (ADDING-A-BLOCK v2.0): the ledger's open items in no round, under a goal some round
    // lists; the ones already worked ahead named first.
    'plan-candidates': () => {
      const r = v.rounds
      if (!r) return card('plan-candidates', { size: 's', main: { value: '–', unit: '' }, say: 'this line writes no rounds, so it has no candidates', chart: null, state: 'unmeasured' })
      const cs = [...r.candidates].sort((a, b) => Number(!!b.ahead) - Number(!!a.ahead))
      return card('plan-candidates', {
        size: cs.length ? 'm' : 's', scope: v.goalShown?.id ?? 'Whole line',
        main: { value: String(cs.length), unit: cs.length === 1 ? 'candidate' : 'candidates' },
        say: cs.length ? `for the round after ${r.aheadOf ?? r.picked}${cs.some(c => c.ahead) ? `; ${cs.filter(c => c.ahead).length} already worked ahead` : ''}` : 'no open item waits for the next round',
        ...(cs.length ? { side: cs.slice(0, 3).map(c => `${c.id} ${clip(c.title, 60)}`) } : { zero: true }),
        chart: null,
      })
    },
    // What changed each day (ADDING-A-BLOCK v2.0): the ledger's daily record as served, the newest day's commits on PROD
    // as the number; nothing summed here.
    'plan-changed': () => {
      const days = v.changed.days
      const last = days.at(-1)
      if (!last) return card('plan-changed', { size: 's', scope: 'whole line', main: { value: '–', unit: '' }, say: v.changed.note || 'the ledger served no daily record', chart: null, state: 'unmeasured' })
      return card('plan-changed', {
        size: 's', scope: 'whole line',
        main: { value: String(last.commits), unit: `to PROD on ${last.day.slice(5)}` },
        say: `${last.done} item${last.done === 1 ? '' : 's'} done · ${last.written} ledger version${last.written === 1 ? '' : 's'} written that day`,
        chart: { kind: 'days', parts: days.map(d => ({ label: String(Number(d.day.slice(8))), value: d.commits, title: `${d.day}: ${d.commits} commits reached PROD · ${d.done} items done · ${d.written} versions written` })) },
      })
    },
    'plan-goals': () => {
      const open = v.goals.filter(g => !g.closed), closed = v.goals.filter(g => g.closed)
      const rowOf = (g: (typeof v.goals)[number], mark: CardState | null): BoardRow => {
        const a = g.audit
        const word = a ? GOAL_VERDICT[a.verdict]?.word ?? a.verdict : null
        const why = a ? `The audit concluded ${a.verdict}${a.at ? ` on ${TIME_CT.format(new Date(a.at))} CT` : ''}${a.ref ? ` (${a.ref.slice(0, 15)}…)` : ''}` : 'The audit has written no conclusion on this goal yet (8-4-cadence/I8)'
        return { id: `goal-${g.id}`, cells: [
          { text: `${g.id} ${g.title}`, title: g.title, wrap: true },
          a && word ? { text: word, ...(mark ? { mark } : {}), title: why } : { text: 'none', muted: true, title: why },
          { text: a?.at ? dayCT(a.at) : '–', ...(a?.at ? {} : { muted: true }), title: why },
        ] }
      }
      const groupOf = (g: (typeof v.goals)[number]) => (g.audit ? GOAL_VERDICT[g.audit.verdict]?.group ?? 'unaudited' : 'unaudited')
      const groups: BoardGroup[] = GOAL_GROUPS.map(gg => ({ ...gg, rows: open.filter(g => groupOf(g) === gg.id).map(g => rowOf(g, gg.mark)) }))
      groups.push({ id: 'closed', label: 'Closed', mark: 'done', fold: true, rows: closed.map(g => rowOf(g, null)) })
      const worst = groups.find(g => g.rows.length && g.id !== 'closed')
      return card('plan-goals', {
        size: v.goals.length ? 'hero' : 's', scope: 'whole line',
        main: { value: String(open.length), unit: open.length === 1 ? 'goal open' : 'goals open', tone: worst?.mark ?? 'done', ...(closed.length ? { aside: `${closed.length} closed` } : {}) },
        say: v.goals.length ? GOAL_GROUPS.map(gg => `${groups.find(g => g.id === gg.id)!.rows.length} ${gg.say}`).join(' · ') : 'the ledger keeps no goals for this line',
        ...boardChart(groups),
        state: v.goals.length ? 'clear' : 'unmeasured',
        ...(v.goals.length ? { table: { columns: ['Goal', 'Audit', 'When'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
        owed: ['round set in'],
      })
    },
    // The line's Backlog (8-4-cadence/I1, mockup v4): its open items in no round, not delivered, not dropped, as the
    // ledger serves them (5-approvals/I41); the page counts nothing of its own. The ones that wait on someone first,
    // the Owner's in red; then the ones ready to pull into a round.
    'plan-backlog': () => {
      const b = v.backlog
      if (!b) return card('plan-backlog', { size: 's', scope: 'whole line', main: { value: '–', unit: '' }, say: 'the ledger serves no Backlog for this line', chart: null, state: 'unmeasured' })
      const rowOf = (i: PlanItem, mark: CardState): BoardRow => ({ id: `backlog-${i.id}`, cells: [
        { text: `${i.id} ${i.title}`, title: i.where ?? i.title, wrap: true },
        i.blocked ? { text: `waits on ${clip(i.waitingOn ?? i.blocked, 60)}`, mark, wrap: true, title: i.blockedSub ?? i.blocked } : { text: i.state, muted: true, title: i.stateWhy ?? undefined },
        { text: i.changed ?? '–', ...(i.changed ? {} : { muted: true }), title: i.changedTitle ?? undefined },
      ] })
      const groups: BoardGroup[] = [
        { id: 'you', label: 'Waits on you', mark: 'you', rows: b.items.filter(i => i.blocked && i.red).map(i => rowOf(i, 'you')) },
        { id: 'waiting', label: 'Waits on someone', mark: 'waiting', rows: b.items.filter(i => i.blocked && !i.red).map(i => rowOf(i, 'waiting')) },
        { id: 'ready', label: 'Ready to pull', mark: 'todo', rows: b.items.filter(i => !i.blocked).map(i => rowOf(i, 'todo')) },
      ]
      const [you, waiting, ready] = groups.map(g => g.rows.length)
      return card('plan-backlog', {
        size: b.count ? 'hero' : 's', scope: 'whole line',
        main: { value: String(b.count), unit: 'in Backlog', tone: you ? 'you' : b.count ? 'todo' : 'done' },
        say: b.count ? `${ready} ready to pull · ${waiting + you} wait on someone${you ? ` (${you} on you)` : ''}` : 'every open item is in a round',
        ...boardChart(groups),
        // Unmeasured only when the Backlog is not served (it folds the card); an id the items read lacks is owed, not hidden.
        state: b.unread.length ? 'watch' : 'clear',
        ...(b.count ? { table: { columns: ['Item', 'State', 'Changed'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
        ...(b.unread.length ? { owed: [`${b.unread.length} not among the open items read (${b.unread.slice(0, 3).join(', ')})`] } : {}),
      })
    },
    // The line's scorecard (8-4-cadence/I1, mockup v4): one row per standard, apart from its rounds, its score against
    // the target from a reading, the audit or the line's own word, and met as the ledger judges it (ScoreRow.met); the
    // page compares nothing itself. Words are closeWords' (met, not met, no number yet); met folds.
    'plan-scorecard': () => {
      const rows = v.scorecard
      if (!rows) return card('plan-scorecard', { size: 's', scope: 'whole line', main: { value: '–', unit: '' }, say: 'the ledger serves no scorecard for this line', chart: null, state: 'unmeasured' })
      const SOURCE: Record<string, string> = { reading: 'reading', audit: 'audit', self: "line's word" }
      const num = (n: number | null | undefined, unit?: string) => (n == null ? '–' : `${n}${unit ? ` ${unit}` : ''}`)
      const rowOf = (r: (typeof rows)[number], mark: CardState | null): BoardRow => ({ id: `score-${r.id}`, cells: [
        { text: `${r.id} ${r.title}`, title: r.title, wrap: true },
        r.score == null ? { text: r.target == null ? 'no target' : `– of ${num(r.target, r.unit)}`, muted: true }
          : { text: `${num(r.score, r.unit)}${r.target != null ? ` of ${num(r.target, r.unit)}` : ''}`, ...(mark ? { mark } : {}), title: `${r.better ? `${r.better} is better` : ''}${r.previous != null ? ` · previous ${num(r.previous.value, r.unit)}` : ''}${r.at ? ` · ${TIME_CT.format(new Date(r.at))} CT` : ''}` },
        { text: SOURCE[r.source] ?? r.source, muted: true },
      ] })
      const groups: BoardGroup[] = [
        { id: 'not-met', label: 'Not met', mark: 'you', rows: rows.filter(r => r.met === false).map(r => rowOf(r, 'you')) },
        { id: 'no-number', label: 'No number yet', mark: 'todo', rows: rows.filter(r => r.met == null).map(r => rowOf(r, null)) },
        { id: 'met', label: 'Met', mark: 'done', fold: true, rows: rows.filter(r => r.met === true).map(r => rowOf(r, 'done')) },
      ]
      const [miss, none, met] = groups.map(g => g.rows.length)
      return card('plan-scorecard', {
        size: rows.length ? 'hero' : 's', scope: 'whole line',
        main: { value: String(met), unit: `of ${rows.length} met`, tone: miss ? 'you' : none ? 'todo' : 'done' },
        say: rows.length ? `${miss} not met · ${none} no number yet · ${met} met` : 'the line has written no standards',
        ...boardChart(groups),
        // A row with no number yet is that row's state, not the card's: unmeasured would fold the whole scorecard away.
        state: miss ? 'watch' : 'clear',
        ...(rows.length ? { table: { columns: ['Standard', 'Score', 'From'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
      })
    },
    // The line's verifications, a block of their own beside Delivered (Owner 12-06): written while planning, concrete
    // checks run some time after an item is live on PROD; what each checks, how and when, and the state the ledger
    // computes. Whether a goal is met is the audit's (8-4-cadence/I8), not a verification's.
    'plan-verify': () => {
      const xs = v.verifications
      if (!xs) return card('plan-verify', { size: 's', scope: 'whole line', main: { value: '–', unit: '' }, say: 'verifications not served', chart: null, state: 'unmeasured' })
      const HOW: Record<string, string> = { reading: 'by reading', audit: 'by audit', self: 'by the line' }
      // The ledger's states in the board's groups, the ones that want someone first; passed folds (BOARD_RULES).
      const GROUPS: { id: string; states: string[]; label: string; mark: CardState; fold?: boolean }[] = [
        { id: 'bad', states: ['short', 'overdue'], label: 'Short or overdue', mark: 'you' },
        { id: 'due', states: ['verifying'], label: 'Due: waiting on the verifier', mark: 'doing' },
        { id: 'notdue', states: ['not_due'], label: 'On PROD, not due yet', mark: 'todo' },
        { id: 'notlive', states: ['waiting_delivery'], label: 'Not live yet', mark: 'waiting' },
        { id: 'passed', states: ['passed'], label: 'Passed', mark: 'done', fold: true },
      ]
      const rowOf = (x: (typeof xs)[number]): BoardRow => ({ id: `verify-${x.id}`, cells: [
        { text: `${x.id} ${x.title}`, title: x.title, wrap: true },
        { text: `${x.verifies.join(', ')} · ${x.how ? HOW[x.how] ?? x.how : 'how not said'}${x.after ? ` · ${x.after} after live` : ''}`, wrap: true, muted: true, title: x.verifier ? `checked by ${x.verifier}` : undefined },
        { text: x.due ? dayCT(x.due) : '–', title: `${x.state ?? 'not read'}${x.shortOf.length ? ` · short of ${x.shortOf.join(', ')}` : ''}${x.waitingOn.length ? ` · waits on ${x.waitingOn.join(', ')} reaching PROD` : ''}` },
      ] })
      const groups = GROUPS.map(g => ({ ...g, rows: xs.filter(x => g.states.includes(x.state ?? '')).map(rowOf) }))
      const bad = groups[0]!.rows.length, passed = groups[4]!.rows.length
      return card('plan-verify', {
        size: xs.length ? 'hero' : 's', scope: 'whole line',
        main: { value: String(passed), unit: `of ${xs.length} passed`, tone: bad ? 'you' : groups[1]!.rows.length ? 'doing' : 'done' },
        say: xs.length ? `${bad} short or overdue · ${groups[1]!.rows.length} due · ${groups[2]!.rows.length} not due · ${groups[3]!.rows.length} not live` : 'the line has written no verifications',
        ...boardChart(groups),
        state: bad ? 'watch' : xs.length ? 'clear' : 'unmeasured',
        ...(xs.length ? { table: { columns: ['Verification', 'Checks', 'Due'], layout: 'list' as const, rows: boardRows(groups) } } : {}),
        link: { text: 'audit ›', href: `#brief?preset=verify&line=${encodeURIComponent(ctx.line)}`, title: 'the audit page: every verification and its conclusion' },
      })
    },
    'plan-needs-you': () => card('plan-needs-you', {
      size: 's',
      main: { value: v.tiles.waitingOnYou == null ? '–' : String(v.tiles.waitingOnYou), unit: v.tiles.waitingOnYou === 1 ? 'waits on you' : v.tiles.waitingOnYou == null ? '' : 'wait on you', ...(v.tiles.waitingOnYou != null ? { tone: v.tiles.waitingOnYou ? 'you' as const : 'done' as const } : {}) },
      say: v.tiles.waitingOnYou == null ? 'cards and questions not read' : v.needsYou.length ? `${v.needsYou.length} card${v.needsYou.length === 1 ? '' : 's'} or question${v.needsYou.length === 1 ? '' : 's'} wait on you` : 'no card or question waits on you',
      chart: null,
      exceptions: v.needsYou.slice(0, 3).map(a => ({ key: 'you' as const, text: clip(a.what, 50), aside: a.waited ?? '', href: href('plan-needs-you') })),
      // Not folded into All clear at 0: every block the board's summary names stands as a widget under it, a 0 too
      // (Owner 12-06: Needs you had a summary number and no widget).
      ...(v.tiles.waitingOnYou == null ? { state: 'unmeasured' as const } : {}),
    }),
    'plan-unanswered': () => {
      const parts = v.now?.noReply
      if (!parts) return card('plan-unanswered', { size: 's', main: { value: '–', unit: '' }, say: 'letters not read on this face', chart: null, state: 'unmeasured' })
      const rowsN = parts.flatMap(p => p.rows.map(r => ({ ...r, part: p.name })))
      const unread = parts.filter(p => p.reason).map(p => `${p.name}: ${p.reason}`)
      return card('plan-unanswered', {
        size: 's',
        main: { value: String(rowsN.length), unit: '' },
        say: rowsN.length ? `${rowsN.length} sent with no reply yet` : 'every task and ask was read and answered',
        chart: null,
        exceptions: rowsN.sort((a, b) => (b.waitedMinutes ?? 0) - (a.waitedMinutes ?? 0)).slice(0, 3).map(r => ({ key: 'waiting' as const, text: `${r.part}: ${clip(r.what, 44)}`, aside: r.waitedMinutes != null ? hoursText(r.waitedMinutes) : '', href: href('plan-unanswered') })),
        zero: rowsN.length === 0 && unread.length === 0,
        ...(unread.length ? { notMeasured: unread } : {}),
      })
    },
    'plan-decisions': () => card('plan-decisions', {
      size: 's',
      main: { value: String(v.decisions.length), unit: '' },
      say: v.decisions.length ? `newest: ${clip(v.decisions[0].title, 50)}` : 'no decision names this line',
      chart: null,
      zero: v.decisions.length === 0,
    }),
  }
  // The blocks the page's order means nothing to keep their own and say so in the head once another order is picked,
  // so nobody takes them for a miss (impl-brief §3); Push today and Verifying say theirs always.
  const FIXED: Partial<Record<PlanCardId, string>> = {
    'plan-happening': 'by time', 'plan-rhythm': 'by day', 'plan-handed-out': 'by time sent', 'plan-depends': 'by dependency',
    'plan-debt': 'by priority', 'plan-decisions': 'by time', 'plan-idle': 'by seat', 'plan-conclusion': '', 'plan-closing': 'by standard',
  }
  return ids.filter((id): id is PlanCardId => (PLAN_CARD_BLOCKS as readonly string[]).includes(id)).map(id => {
    const c = make[id]()
    const tag = FIXED[id]
    return order !== 'urgency' && tag ? { ...c, scope: `${c.scope} · ${tag}` } : c
  })
}

/** An item's short name for a chip: the words before its first colon or dash. */
function shortTitle(t: string): string {
  return t.split(/[:：—–(（]/)[0].trim() || t
}

/*
 * The board's card rules (Owner 12-06), for every card that lists rows:
 * 1. One palette of six states (card standard 4): red wants someone, yellow nobody moving, pink waiting on others,
 *    blue being done, grey not started, green done. A card says which of its groups is which by these colours alone.
 * 2. Rows sit in groups by state, the group that wants someone first and done last, each group headed by its dot,
 *    name and count; never one flat list.
 * 3. A group shows at most BOARD_GROUP_ROWS rows; the rest fold under "+N more". Done groups fold whole.
 * 4. The bar over the table and its legend are the groups' counts in the same colours, so the legend is the key.
 * 5. The big number takes the colour of the worst group that has rows: red, else blue, else green.
 */
export const BOARD_GROUP_ROWS = 3
export type BoardRow = { id: string; cells: CardTableCell[] }
export type BoardGroup = { id: string; label: string; mark: CardState; fold?: boolean; rows: BoardRow[] }

/** The groups as table rows: a heading each, its first rows, the rest under a "+N more" fold. Empty groups are left out. */
export function boardRows(groups: BoardGroup[]): NonNullable<CardSummary['table']>['rows'] {
  return groups.filter(g => g.rows.length).flatMap(g => {
    const head = { id: `g-${g.id}`, cells: [], group: { text: `${g.label} · ${g.rows.length}`, mark: g.mark, ...(g.fold ? { fold: true } : {}) } }
    const shown = g.fold ? [] : g.rows.slice(0, BOARD_GROUP_ROWS)
    const rest = g.fold ? g.rows : g.rows.slice(BOARD_GROUP_ROWS)
    const under = g.fold ? head.id : `g-${g.id}-more`
    return [head, ...shown, ...(rest.length && !g.fold ? [{ id: under, cells: [], group: { text: `+${rest.length} more`, fold: true } }] : []), ...rest.map(r => ({ ...r, under }))]
  })
}

/** The groups' counts as one bar and its legend, in the state colours. */
export function boardChart(groups: BoardGroup[]): Pick<CardSummary, 'chart' | 'legend' | 'keyFirst'> {
  const parts: ChartPart[] = groups.map(g => ({ key: g.mark, label: g.label.split(':')[0]!, value: g.rows.length, title: `${g.label}: ${g.rows.length}` }))
  return parts.some(p => p.value) ? { chart: { kind: 'segments', parts: parts.filter(p => p.value) }, legend: parts, keyFirst: true } : { chart: null }
}
