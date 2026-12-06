/*
 * The plan blocks' summary forms (cards): each block works its card out from the plan view the line-plan block
 * already built from the system's reads; nothing here reads anything else, and nothing is counted on the page. The
 * blocks, their order in the plan preset and what each card says are in the block registry (console/ui-blocks.json,
 * presets.plan and each block's summary); plan-page-story step 2 and 3 are the design.
 */

import { UI_BLOCKS, defineBlocks } from './blockRegistry'
import { type CardException, type CardGroup, type CardState, type CardSummary, type ChartPart, CARD_STATE_WORD } from './cards/cardTypes'
import { IDLE_LABEL } from './teamIdle'
import { agoMinutes } from './lineBlocks'
import type { LinePlanView, PlanCondition, PlanItem, PlanSectionId } from './planView'

export const PLAN_CARD_BLOCKS = defineBlocks(
  'plan-conclusion', 'plan-items', 'plan-closing', 'plan-idle', 'plan-rhythm', 'plan-rounds', 'plan-happening', 'plan-handed-out',
  'plan-depends', 'plan-debt', 'plan-note', 'plan-needs-you', 'plan-unanswered', 'plan-decisions',
)
export type PlanCardId = (typeof PLAN_CARD_BLOCKS)[number]

/** Each card block's full form: the line-plan sections that hold its rows. */
export const FULL_FORM: Record<PlanCardId, PlanSectionId[]> = {
  'plan-conclusion': ['tiles', 'stages'],
  'plan-items': ['needs-you', 'in-progress', 'not-started', 'done'],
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

/** Every item of the view once, in its group: the round's open items as Now groups them (or, with no round going on,
 *  in progress by what the records say and not started), the done ones, and other lines' items the round counts on. */
export function rowsOf(v: LinePlanView): { rows: ItemRow[]; youCount: number; others: number } {
  const rows: ItemRow[] = []
  const add = (i: PlanItem, key: CardState) => {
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
export type PlanCardContext = { line: string; now: number; full: (id: PlanCardId, group?: CardState, row?: string) => string }

/** The six groups in the order that wants someone first, the items' card and full form alike. */
export const ITEM_STATES: CardState[] = ['you', 'idle', 'waiting', 'doing', 'todo', 'done']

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
  const { rows, others, countOf, total, done } = itemCounts(v)
  const STATES = ITEM_STATES
  const open = total - done
  const parts: ChartPart[] = STATES.map(k => ({ key: k, label: SHORT_WORD[k], value: countOf(k), title: `${CARD_STATE_WORD[k]}: ${countOf(k)} of ${total}`, href: groupHref(k) }))
  const legend: ChartPart[] = STATES.map(k => ({ key: k, label: CARD_STATE_WORD[k], value: countOf(k), title: `${CARD_STATE_WORD[k]}: ${countOf(k)} · open its rows`, href: groupHref(k) }))
  const conditions = v.now?.closing.conditions ?? []
  const met = conditions.filter(c => c.status === 'ok').length
  const own = rows.filter(r => r.item && !r.other)
  // The card's name is the block's registered name: one place says what a block is called.
  const card = (id: PlanCardId, rest: Omit<CardSummary, 'id' | 'name' | 'href' | 'at' | 'every' | 'scope' | 'source' | 'state' | 'exceptions'> & Partial<Pick<CardSummary, 'scope' | 'source' | 'state' | 'exceptions' | 'every' | 'at'>>): CardSummary => ({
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

  const make: Record<PlanCardId, () => CardSummary> = {
    'plan-conclusion': () => card('plan-conclusion', {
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
      foot: [`${total} items = ${total - others} this line + ${others} other lines`, `measured by the system ${v.measured.reading + v.measured.commits + v.measured.items} of ${v.measured.reading + v.measured.commits + v.measured.items + v.measured.self + v.measured.none} open`],
    }),
    'plan-items': () => card('plan-items', {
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
    }),
    'plan-closing': () => {
      // Nothing to close folds into the foot row, not a medium card with a dash (design review 12-06 B5).
      if (!v.now?.closing.round) return card('plan-closing', { size: 's', main: { value: '–', unit: '' }, say: 'no round going on here: nothing to close', chart: null, state: 'unmeasured' })
      // Three ways a condition is not met (round 3): no reading bound to the standard, a reading bound with no number yet,
      // a number under its target. The ledger gives a bound reading's target; a standard with none reads the audit.
      const word = (c: PlanCondition) => {
        const s = c.status
        if (s === 'ok') return 'met'
        if (s === 'fail') return 'not met'
        if (s === 'warn' || s === 'partial') return c.value != null && c.target != null ? `${c.value} of ${c.target}` : 'partly'
        if (s === 'unknown' || s === 'unmeasured' || s === 'pending') return c.target != null ? 'unmeasured' : 'no reading bound'
        return s
      }
      const key = (s: string): CardState | 'none' => (s === 'ok' ? 'done' : s === 'warn' || s === 'partial' ? 'idle' : s === 'fail' ? 'you' : 'none')
      const unmeasured = conditions.filter(c => key(c.status) === 'none' && c.target != null).map(c => c.id)
      const unbound = conditions.filter(c => key(c.status) === 'none' && c.target == null).map(c => c.id)
      return card('plan-closing', {
        size: 'm',
        main: { value: `${met} of ${conditions.length}`, unit: 'met' },
        say: conditions.length ? [...conditions.filter(c => key(c.status) !== 'none').map(c => `${c.id} ${word(c)}`), ...(unmeasured.length ? [`${unmeasured.join(', ')} reading bound, no number yet`] : []), ...(unbound.length ? [`${unbound.join(', ')} no reading bound`] : [])].join(' · ') : 'the round names no standard to close on',
        chart: { kind: 'cells', parts: conditions.map(c => ({ key: key(c.status), label: c.id, sub: word(c), title: `${c.id} ${c.title ?? ''}: ${word(c)} · ${c.reason}${c.movedBy?.length ? ` · moved by ${c.movedBy.join(', ')}` : ''}` })) },
        exceptions: conditions.filter(c => c.status === 'warn' || c.status === 'partial' || c.status === 'fail').slice(0, 3).map(c => ({ key: key(c.status) as CardState, text: `${c.id} ${word(c)}: ${clip(c.reason, 50)}`, aside: c.movedBy?.length ? `by ${c.movedBy.join(', ')}` : '', href: href('plan-closing') })),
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
  return ids.filter((id): id is PlanCardId => (PLAN_CARD_BLOCKS as readonly string[]).includes(id)).map(id => make[id]())
}

/** An item's short name for a chip: the words before its first colon or dash. */
function shortTitle(t: string): string {
  return t.split(/[:：—–(（]/)[0].trim() || t
}
