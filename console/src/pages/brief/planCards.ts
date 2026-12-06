import type { PlanWaits } from './waitGraph'
/*
 * The plan blocks' summary forms (cards): each block works its card out from the plan view the line-plan block
 * already built from the system's reads; nothing here reads anything else, and nothing is counted on the page. The
 * blocks, their order in the plan preset and what each card says are in the block registry (console/ui-blocks.json,
 * presets.plan and each block's summary); plan-page-story step 2 and 3 are the design.
 */

import { UI_BLOCKS, defineBlocks } from './blockRegistry'
import { type CardException, type CardGroup, type CardState, type CardSummary, type CardTableCell, type ChartPart, CARD_STATE_WORD } from './cards/cardTypes'
import { IDLE_LABEL } from './teamIdle'
import { agoMinutes } from './lineBlocks'
import type { LinePlanView, MovingFacts, PlanCondition, PlanItem, PlanSectionId, PlanVerifying } from './planView'
import type { PlanOrder } from './briefSpec'
import { owedObservations } from './owedBlocks'
import { DELIVERY_RULE, DELIVERY_WORDS, type DeliveryState, deliveryOf, deliveryStateOf, effectOf, noCommitsWord, toneOf } from './closeWords'

export const PLAN_CARD_BLOCKS = defineBlocks(
  'plan-conclusion', 'plan-items', 'plan-push-today', 'plan-verifying', 'plan-closing', 'plan-idle', 'plan-rhythm', 'plan-rounds', 'plan-happening', 'plan-handed-out',
  'plan-depends', 'plan-debt', 'plan-note', 'plan-needs-you', 'plan-unanswered', 'plan-decisions',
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
}

const SHORT_WORD: Record<CardState, string> = { you: 'you', idle: 'still', waiting: 'others', doing: 'doing', todo: 'new', done: 'done' }
const NOW_KEY: Record<string, CardState> = { 'you': 'you', 'idle': 'idle', 'waiting': 'waiting', 'doing': 'doing', 'not-started': 'todo' }

/** An item as the cards and the items' full form see it: its group, the line it belongs to when not this one, how long
 *  it has stood. */
export type ItemRow = { id: string; title: string; key: CardState; other: string | null; aside: string; agoMin: number; overdue: boolean; item: PlanItem | null; /** Another line's item: what it waits on, as the round's includes say it. */ why?: string | null }

const hoursText = (min: number) => (min >= 1440 ? `${Math.round(min / 1440)} d` : min >= 60 ? `${Math.round(min / 60)} h` : `${Math.max(1, Math.round(min))} min`)
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)
const DAY_CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })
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
export type PushRow = { id: string; title: string; key: CardState; case: 'cycle' | 'unowned' | 'idle' | 'past' | 'due' | 'stuck' | 'verify'; why: string; who: string; href: string }
const PUSH_CASE_WORD: Record<PushRow['case'], string> = { cycle: 'wait cycles', unowned: 'unowned waits', idle: 'idle', past: 'stale', due: 'due ≤1 day', stuck: 'stuck', verify: 'verify late' }

/** Today's push list: every open item once, under the first case it meets (nobody moving, a wait past its until, due
 *  within a day, its commits stuck on ready or main over a day), by urgency (impl-brief §4). */
export function pushRowsOf(rows: readonly ItemRow[], now: number, href: (r: ItemRow) => string, verifying: readonly PlanVerifying[] = [], verifyHref = '', waits: PlanWaits | null = null): PushRow[] {
  const out: PushRow[] = []
  const seen = new Set<string>()
  const add = (r: ItemRow, c: PushRow['case'], why: string, who: string) => {
    if (seen.has(r.id)) return
    seen.add(r.id)
    out.push({ id: r.id, title: r.title, key: r.key, case: c, why, who, href: href(r) })
  }
  const open = rows.filter(r => r.key !== 'done' && r.item)
  // A wait that closes a cycle moves only when someone breaks it, and one nobody owns moves for no one: both first
  // (the ledger's wait graph, task m_01M94T07Q9 add-on m_01M94WH2XX).
  if (waits) {
    for (const r of open.filter(x => waits.inCycle.includes(x.id))) {
      const cycle = waits.cycles.find(c => c.some(id => id.endsWith(`/${r.id}`))) ?? []
      add(r, 'cycle', `wait cycle ${cycle.map(id => id.slice(id.lastIndexOf('/') + 1)).join(' → ')}`, 'the lines in it')
    }
    for (const r of open.filter(x => waits.unowned.includes(x.id))) add(r, 'unowned', 'waits on something nobody owns', 'the line')
  }
  // Shipped and past verify_due with its reading short (the ledger's verify_overdue): the reading's owner is asked.
  for (const r of open.filter(x => x.item?.verifyOverdue)) add(r, 'verify', `△ verify past ${r.item!.verifyDue ? dayCT(r.item!.verifyDue) : 'its date'}`, r.item!.standards?.length ? `the reading of ${r.item!.standards.join(', ')}` : 'the line')
  const untilMs = (r: ItemRow) => (r.item?.until ? Date.parse(r.item.until) : NaN)
  for (const k of ITEM_STATES) for (const r of open.filter(x => x.key === k)) {
    const u = untilMs(r)
    if (r.key === 'idle') add(r, 'idle', `nobody moving${r.aside ? ` ${r.aside}` : ''}`, 'the line')
    else if (Number.isFinite(u) && u < now) add(r, 'past', `△ past ${dayCT(r.item!.until!)}`, r.item?.waitingOn ? clip(r.item.waitingOn, 30) : 'not named')
    else if (Number.isFinite(u) && u - now <= 86_400_000) add(r, 'due', `due ${TIME_CT.format(new Date(u))}`, r.item?.waitingOn ? clip(r.item.waitingOn, 30) : 'not named')
    else if (r.item?.stage?.late) add(r, 'stuck', r.item.stage.text, 'the land queue')
  }
  // Shipped and past its verify_due with the standard unmet: the ledger reads it warn; it goes back to someone (§8).
  for (const x of verifying.filter(y => y.warn && !seen.has(y.id))) {
    seen.add(x.id)
    out.push({ id: x.id, title: x.title, key: 'idle', case: 'verify', why: `△ verify past ${x.verifyDue ? dayCT(x.verifyDue) : 'its date'}`, who: x.standards.length ? `the reading of ${x.standards.join(', ')}` : 'the line', href: verifyHref })
  }
  return out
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

const NAME = new Map(UI_BLOCKS.map(b => [b.id, b.name]))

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
  const cut = w.search(/[（(，,：:；;·—]/)
  const head = (cut > 0 ? w.slice(0, cut) : w).trim()
  return clip(head || w, 24)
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
  const legend: ChartPart[] = STATES.map(k => ({ key: k, label: CARD_STATE_WORD[k], value: countOf(k), title: `${CARD_STATE_WORD[k]}: ${countOf(k)} · open its rows`, href: groupHref(k) }))
  const conditions = v.now?.closing.conditions ?? []
  const own = rows.filter(r => r.item && !r.other)
  // The card's name is the block's registered name: one place says what a block is called.
  const card = (id: PlanCardId, rest: Omit<CardSummary, 'id' | 'name' | 'href' | 'at' | 'every' | 'scope' | 'source' | 'state' | 'exceptions'> & Partial<Pick<CardSummary, 'scope' | 'source' | 'state' | 'exceptions' | 'every' | 'at' | 'name'>>): CardSummary => ({
    id, name: NAME.get(id) ?? id, href: href(id), at, every, scope: where, source: 'system', exceptions: [], state: rest.exceptions?.length ? 'watch' : 'clear', ...rest,
  })

  // Exceptions of the items: nobody moving the longest, past due, waiting the longest; worst first, three at most.
  const itemExceptions: CardException[] = [
    ...rows.filter(r => r.key === 'idle').sort((a, b) => b.agoMin - a.agoMin).slice(0, 2).map(r => ({ key: 'idle' as const, text: `${r.id} ${clip(r.title, 40)}: nobody moving`, aside: r.aside, href: groupHref('idle') })),
    ...rows.filter(r => r.overdue && r.key !== 'done').map(r => ({ key: 'you' as const, text: `${r.id} ${clip(r.title, 40)}: past its due date`, aside: r.item?.due ?? '', href: groupHref(r.key) })),
    ...rows.filter(r => r.key === 'waiting' && r.item?.blocked).sort((a, b) => b.agoMin - a.agoMin).slice(0, 1).map(r => ({ key: 'waiting' as const, text: `${r.id} waits on ${clip(r.item!.blocked!, 40)}`, aside: r.aside, href: groupHref('waiting') })),
  ].slice(0, 3)

  const reached = (() => {
    const all = own.filter(r => r.item?.progress && r.item.progress.done >= r.item.progress.total).length
    const some = own.filter(r => r.item?.progress && r.item.progress.done > 0 && r.item.progress.done < r.item.progress.total).length
    const none = own.filter(r => r.item?.progress && r.item.progress.done === 0).length
    const noCommit = own.length - all - some - none
    return { n: own.length, all, some, none, noCommit }
  })()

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
  const closesWhen = (past: { id: string; started?: string | null; ended: string | null; conditions: PlanCondition[]; items?: MovingFacts[] } | null = null): CardSummary => {
    const cl = v.now!.closing
    const conditions = past ? past.conditions : conditionsNow
    const round = past ? past.id : roundNow
    type Row = { id: string; line: string | null; title: string; d: DeliveryState; until: string | null; item: PlanItem | null | undefined; party: string; moves: string[]; /** Accepted by the audit: absent when the ledger does not serve it. */ acceptedAt?: string | null; /** A past round's item: how it left the round. */ left?: MovingFacts['left'] }
    const byId = new Map<string, Row>()
    const addFacts = (f: MovingFacts, std: string | null) => {
      const had = byId.get(f.id)
      if (had) { if (std) had.moves.push(std); return }
      const item = rowById.get(f.id)?.item
      byId.set(f.id, { id: f.id, line: f.line, title: f.title, d: deliveryStateOf(f, item?.stage?.text ?? null), until: f.until, item, party: punchParty(f, ctx.line), moves: std ? [std] : [], ...('acceptedAt' in f ? { acceptedAt: f.acceptedAt } : {}), ...('left' in f ? { left: f.left } : {}) })
    }
    for (const c of conditions) for (const f of c.facts ?? []) addFacts(f, c.id)
    // A past round's items that move none of its standards (the current round's come from its rows below).
    for (const f of past?.items ?? []) addFacts(f, null)
    // The round's own items that move none of its standards are on the list all the same: delivery counts every item
    // of the round. The current round only; a past round's list is what it closed on.
    if (!past) for (const r of rows) {
      if (r.other || byId.has(r.id)) continue
      const i = r.item
      const d: DeliveryState = r.key === 'done' ? { delivered: true, text: 'on PROD', rank: 4 }
        : i?.blocked ? { delivered: false, text: `blocked · ${clip(partyOf(r) ?? i.blocked, 30)}`, rank: 0, title: i.blocked }
        : i?.stage?.text ? { delivered: false, text: i.stage.text, rank: 2 }
        : i?.progress && i.progress.total > 0 ? { delivered: false, text: `${i.progress.done} of ${i.progress.total} commits on PROD`, rank: i.progress.done > 0 ? 2 : 1 }
        : { delivered: false, text: noCommitsWord(i?.measuredBy) ?? 'not started', rank: 1 }
      byId.set(r.id, { id: r.id, line: null, title: r.title, d, until: i?.until ?? null, item: i, party: (r.key === 'you' ? 'you' : partyOf(r)) ?? ctx.line, moves: [], ...(i && 'acceptedAt' in i ? { acceptedAt: i.acceptedAt } : {}) })
    }
    const items = [...byId.values()]
    const n = items.length
    const delivered = items.filter(r => r.d.delivered)
    const nd = delivered.length
    // verify N%: of the items on PROD, the share the audit reached; not served for one of them, no number.
    const verifyPct = nd && delivered.every(r => r.acceptedAt !== undefined) ? Math.round((delivered.filter(r => r.acceptedAt).length / nd) * 100) : null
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
    const tally = (rs: Row[]) => `${rs.filter(r => r.d.delivered).length} of ${rs.length} on PROD`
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
    const tableRows: NonNullable<CardSummary['table']>['rows'] = [
      ...goingRows,
      ...(onProd.length ? [{ id: 'g-on-prod', cells: [], group: { text: `On PROD · ${onProd.length}`, fold: true, title: 'every commit of these items is on PROD; counted in the number above' } }] : []),
      ...onProd.map(r => ({ id: `i-${r.id}`, cells: cellsOf(r), under: 'g-on-prod' })),
    ]
    const start = past?.started ?? cl.started ?? null
    const end = past?.ended ?? cl.expectedClose ?? null
    return card('plan-conclusion', {
      // A past round says when it ended, not "closed": its number may be short of all (CoS m_01M96C3P2G).
      name: 'Delivered', size: 'hero', ...(past ? { scope: `${where} · ${past.ended ? `ended ${dayCT(past.ended)}` : 'ended: when not served'}` } : {}),
      main: { value: `${nd} of ${n}`, unit: 'on PROD', ...(n ? { pct: `${Math.round((nd / n) * 100)}%` } : {}), ...(past && n - nd > 0 ? { aside: `${n - nd} left undelivered` } : {}) },
      say: `${round}${past ? ` ended${past.ended ? ` ${TIME_CT.format(new Date(past.ended))} CT` : ''}` : ''} · ${nd} of ${n} items on PROD`,
      link: { text: verifyPct != null ? `verify ${verifyPct}% ›` : 'verify ›', href: `#brief?preset=verify&line=${encodeURIComponent(ctx.line)}`, title: 'of the items on PROD, how many hold once live: the verify page' },
      side: [
        ...(past ? [past.ended ? `${round} ended ${TIME_CT.format(new Date(past.ended))} CT` : `${round} is past: when it ended is not served`] : cl.expectedClose ? [`${round} closes about ${dayCT(cl.expectedClose)} (the line's word)`] : []),
        ...conditions.filter(c => c.deferredTo).map(c => `${c.id} goes to ${c.deferredTo!.slice(c.deferredTo!.lastIndexOf('/') + 1)}`),
      ],
      owed: cl.expectedClose || past ? [] : ['round.expected_close'],
      chart: null,
      ...(start && end ? { beside: { kind: 'span' as const, start, end, now: ctx.now, marks: items.filter(r => r.until && !r.d.delivered).map(r => ({ at: r.until!, key: 'todo' as CardState, title: `${r.id} ${r.d.text} · until ${TIME_CT.format(new Date(r.until!))} CT` })) } } : {}),
      table: {
        columns: ['', 'Item', 'State', 'Until'], rows: tableRows,
        legend: { note: DELIVERY_RULE, groups: [{ head: 'Delivered', words: DELIVERY_WORDS }], fold: true },
      },
      foot: [`${n} items in ${round}`],
    })
  }

  const goalTable = (): NonNullable<CardSummary['table']> => {
    const cellsOf = (g: (typeof v.goalRows)[number]): CardTableCell[] => [
      { text: `${g.id} ${clip(shortTitle(g.title), 40)}`, title: `${g.id} ${g.title}`, wrap: true, ...(g.href ? { href: g.href } : {}) },
      { text: g.bar.percent != null ? `${Math.round(g.bar.percent)}%` : '–', title: g.bar.percentOf || 'the ledger serves no percent' },
      { text: g.bar.percentOf || 'not measured', wrap: true },
      { text: g.round ?? '–', ...(g.round ? {} : { muted: true }) },
    ]
    const closed = v.goalRows.filter(g => g.closed)
    return {
      columns: ['Goal', 'Done', 'Items', 'Round'],
      layout: 'goals',
      rows: [
        ...v.goalRows.filter(g => !g.closed).map(g => ({ id: `goal-${g.id}`, cells: cellsOf(g) })),
        ...(closed.length ? [{ id: 'g-goals-closed', cells: [], group: { text: `${closed.length} goal${closed.length === 1 ? '' : 's'} closed`, fold: true, title: 'every round serving it is past and nothing under it is open (the ledger computes it), or its line put it away' } }] : []),
        ...closed.map(g => ({ id: `goal-${g.id}`, cells: cellsOf(g), under: 'g-goals-closed' })),
      ],
    }
  }

  const make: Record<PlanCardId, () => CardSummary> = {
    'plan-conclusion': () => (round ? closesWhen() : v.now?.closing.past ? closesWhen(v.now.closing.past) : card('plan-conclusion', {
      size: 'hero',
      main: { value: total ? `${Math.round((done / total) * 100)}%` : '–', unit: 'done' },
      say: `${done} of ${total} done · ${countOf('doing')} being done · ${countOf('idle')} with nobody moving${conditions.length ? ` · ${met} of ${conditions.length} closing conditions met` : ''}`,
      side: [`${done} of ${total} items done`, `${countOf('doing')} being done · ${countOf('idle')} with nobody moving`, ...(conditions.length ? [`${met} of ${conditions.length} closing conditions met`] : [])],
      chart: { kind: 'segments', parts, tall: true },
      legend,
      second: {
        name: 'Reached PROD', aside: `this line's ${reached.n} items, by their commits`, legend: [],
        chart: { kind: 'segments', parts: [
          { key: 'grey-1', label: 'all commits on PROD', value: reached.all, title: `${reached.all} items with every commit on PROD` },
          { key: 'grey-2', label: 'some', value: reached.some, title: `${reached.some} items with some commits on PROD` },
          { key: 'grey-3', label: 'none yet', value: reached.none, title: `${reached.none} items with commits, none on PROD yet` },
          { key: 'none', label: 'no commit', value: reached.noCommit, title: `${reached.noCommit} items no commit names yet` },
        ] },
      },
      // Whole line: each open goal a row; the closed ones fold into one row (LANE-PLAN-ARCHIVE-FOLD), as the ledger reads them.
      ...(v.goalRows.length ? { table: goalTable() } : {}),
      foot: [`${total} items = ${total - others} this line + ${others} other lines`, `measured by the system ${measuredN} of ${measuredOf} open`],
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
      const push = pushRowsOf(rows, ctx.now, r => ctx.full('plan-items', r.key, r.id), v.verifying ?? [], ctx.full('plan-verifying'), v.waits ?? null)
      const by = (c: PushRow['case']) => push.filter(p => p.case === c).length
      const cases = ([...(v.waits ? ['cycle' as const, 'unowned' as const] : []), 'stuck', 'due', 'idle', 'past', ...(v.verifying ? ['verify' as const] : [])] as const)
      return card('plan-push-today', {
        size: 'm', wide: true, scope: `${v.goalShown?.id ?? 'Whole line'} · now · always by urgency`,
        main: { value: String(push.length), unit: 'to push' },
        say: push.length ? cases.map(c => `${PUSH_CASE_WORD[c]} ${by(c)}`).join(' · ') : 'nothing to push',
        chart: null,
        // The card holds three rows; the rest are counted on a fourth that opens the full list (PROD 12-06 03:13 CT,
        // whole line: sixteen rows ran 355 px into a 156 px card).
        exceptions: [
          ...push.slice(0, push.length > 4 ? 3 : 4).map(p => ({ key: p.key, text: `${p.id} ${clip(shortTitle(p.title), 18)} · ${p.why}`, aside: `ask ${p.who} ›`, href: p.href })),
          ...(push.length > 4 ? [{ key: push[3].key, text: `${push.length - 3} more to push`, aside: 'all ›', href: href('plan-push-today') }] : []),
        ],
        // Verify late reads the ledger's verifying list (verify_due); without it the case is not measured, never 0.
        ...(v.verifying && v.waits ? {} : { owed: [...(v.verifying ? [] : ['verify late (verify_due)']), ...(v.waits ? [] : ['wait graph'])] }),
        zero: push.length === 0 && v.verifying != null && v.waits != null,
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
      if (!v.now?.closing.round) return card('plan-closing', { size: 's', main: { value: '–', unit: '' }, say: 'no round going on here: nothing to close', chart: null, state: 'unmeasured' })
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
    'plan-needs-you': () => card('plan-needs-you', {
      size: 's',
      main: { value: v.tiles.waitingOnYou == null ? '–' : String(v.tiles.waitingOnYou), unit: '' },
      say: v.tiles.waitingOnYou == null ? 'cards and questions not read' : v.needsYou.length ? `${v.needsYou.length} card${v.needsYou.length === 1 ? '' : 's'} or question${v.needsYou.length === 1 ? '' : 's'} wait on you` : 'no card or question waits on you',
      chart: null,
      exceptions: v.needsYou.slice(0, 3).map(a => ({ key: 'you' as const, text: clip(a.what, 50), aside: a.waited ?? '', href: href('plan-needs-you') })),
      zero: v.tiles.waitingOnYou === 0,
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
