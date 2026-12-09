import type { CardSummary } from './cards/cardTypes'
import type { LedgerStructure } from './waitGraph'
import { type Block, type Cell, type Read, type SeatEntry, muted, seatEntryByThread } from './briefCells'
import { agoText } from './lineBlocks'
import { type OwnerAsksRead, askerSession, ownerAsksOf } from './ownerBlocks'
import { type LedgerDay, type Rollup, barOf, barText, daysOf, daysText } from './planView'
import { defineBlocks } from './blockRegistry'
import type { Acceptance } from './auditBlocks'
import { blockModule, noReadings } from './blockModule'

/** The registered blocks this module draws (lobby/ui-blocks.json). */
export const LINES_PLAN_BLOCKS = defineBlocks('lines-plan')

/*
 * lines-plan: every line's progress on one page (the progress-page standard's overview), from the ledger's all-lines
 * read (GET /api/v1/agentrt/ledger/lines). One row a line: its goal in its own words, the same bar line-plan draws,
 * the done share, what waits on the Owner from it, how many items are overdue, and when its ledger was last written;
 * lines with something on the Owner first, then overdue. The ledger keeps no goal for the project as a whole, so the
 * block says none rather than writing one.
 */

export type LedgerLinesRow = {
  id: string
  goal?: string
  items?: number
  done?: number
  counts?: Partial<Record<string, number>>
  rollup?: Rollup
  last_write_at?: string
  headline?: { id?: string; title?: string; status?: string; status_reason?: string; until?: string } | null
  /** Where the line's items stand on being accepted, with their ids (the audit page). */
  acceptance?: Acceptance
  /** The round it is working on, and what of it is delivered; null: none is open. */
  current_round?: { id: string; title?: string; items_delivered?: number; items_total?: number; left_ids?: string[] } | null
}

/** The parts of the all-lines read this block reads. */
export type LedgerLines = { lines: LedgerLinesRow[]; rollup?: Rollup; goal?: string; daily?: LedgerDay[]; /** The wait graph over every line. */ structure?: LedgerStructure; /** Open items that say they wait on the Owner with no card or question named; absent: a platform before the field (not read, never none). */ owner_waits?: OwnerWait[] }

/** One item of owner_waits: by on, its wait names owner; by words, its wait's words only mention him. */
export type OwnerWait = { line: string; id: string; title: string; what?: string; since?: string; until?: string; by?: string }


export function ledgerLinesOf(body: unknown): LedgerLines {
  const o = body as (LedgerLines & { data?: LedgerLines }) | null
  const l = o && Array.isArray(o.lines) ? o : o?.data
  if (!l || !Array.isArray(l.lines)) throw new Error('ledger: the answer has no lines')
  return l
}

export const linePlanHref = (line: string) => `#brief?b=line-plan&line=${encodeURIComponent(line)}`

export function linesPlanBlock(read: Read<LedgerLines> | undefined, asks: OwnerAsksRead = {}, seats?: Read<SeatEntry[]>, now = Date.now()): Block {
  const base = {
    id: 'lines-plan' as const,
    title: 'Every line: plan and progress',
    columns: ['Line', 'Done', 'Waiting on you', 'Overdue', 'Ledger written'],
    source: 'the ledger (GET /api/v1/agentrt/ledger/lines): each line\'s goal in its own words, its items by state, its done share (rollup.percent_done) and the rollup over all lines; the platform\'s pending cards and open questions, by the line whose session asked',
  }
  const face = { id: 'lines-plan', name: 'Every line: plan and progress', tab: 'Every line', scope: 'all lines · the ledger', at: new Date(now).toISOString(), every: '60 s', href: '#brief?b=lines-plan', source: 'system' as const }
  if (!read) return { ...base, rows: [], empty: 'not read', card: { ...face, main: { value: '–', unit: '' }, say: 'ledger not read', state: 'unmeasured', exceptions: [], chart: null, size: 's' } }
  if (!read.ok) return { ...base, rows: [], empty: `ledger not read: ${read.reason}`, card: { ...face, main: { value: '–', unit: '' }, say: `ledger not read: ${read.reason}`, state: 'unmeasured', exceptions: [], chart: null, size: 's' } }
  const d = read.data
  // What waits on the Owner from each line: its session's pending cards and open questions (needs-owner's count).
  const asksRead = asks.requests?.ok === true && asks.questions?.ok === true && seats?.ok === true
  const seatOf = seatEntryByThread(seats?.ok ? seats.data : [])
  const waiting = new Map<string, number>()
  const add = (a: { requester?: string; requester_thread?: string }) => { const s = seatOf.get(askerSession(a))?.seat; if (s) waiting.set(s, (waiting.get(s) ?? 0) + 1) }
  if (asks.requests?.ok) for (const r of asks.requests.data) add(r)
  if (asks.questions?.ok) for (const q of asks.questions.data) if (q.status === 'open') add(q)
  const lines = d.lines.map(l => ({
    l,
    bar: barOf(l.rollup, { ...(l.counts ?? {}), ok: l.done ?? 0 }),
    waiting: asksRead ? (waiting.get(l.id) ?? 0) : null,
    overdue: l.counts?.warn ?? 0,
    lastWrite: l.last_write_at && !l.last_write_at.startsWith('0001') ? l.last_write_at : null,
  })).sort((a, b) => (b.waiting ?? 0) - (a.waiting ?? 0) || b.overdue - a.overdue || a.l.id.localeCompare(b.l.id))
  const rows: Cell[][] = lines.map(({ l, bar, waiting: w, overdue, lastWrite }) => [
    { text: l.id, sub: l.goal?.trim() ? l.goal : 'no goal written', ...(l.goal ? { title: `the line's own words: ${l.goal}` } : {}) },
    bar.percent == null ? muted('not served') : { text: `${bar.percent}%`, sub: bar.segs.map(s => `${s.label} ${s.count}`).join(' · ') },
    w == null ? muted('not read') : w ? { text: String(w), tone: 'down' } : muted('0'),
    overdue ? { text: String(overdue), tone: 'down' } : muted('0'),
    lastWrite ? { text: `${agoText(lastWrite, now)} ago` } : muted('–'),
  ])
  const total = barOf(d.rollup)
  const goal = d.goal?.trim() ? d.goal : null
  const days = daysOf(d.daily)
  // The card (ADDING-A-BLOCK v2.0 step 4): the ledger's done share over all lines and its bar; the lines with something
  // on the Owner or overdue named, as the rows sort them.
  const wanting = lines.filter(x => (x.waiting ?? 0) > 0 || x.overdue > 0)
  const SEG_MARK = { ok: 'done', pending: 'doing', boundary: 'waiting', warn: 'you', unknown: 'todo' } as const
  const doneCount = total.segs.find(g => g.state === 'ok')?.count ?? 0
  const wantingText = wanting.length ? `${wanting.length} line${wanting.length === 1 ? '' : 's'} with something on you or overdue` : ''
  const card: CardSummary = {
    ...face,
    // No share while some items are not read (LAW-8), but what was read is still said: the items done, the unread beside.
    main: total.percent != null ? { value: `${total.percent}%`, unit: `done · ${lines.length} lines` } : total.unread ? { value: String(doneCount), unit: `done · ${lines.length} lines` } : { value: '–', unit: total.percentOf },
    say: [total.percent != null ? total.percentOf : total.unread ? `${total.unread} item${total.unread === 1 ? '' : 's'} not read yet, so no done share` : `the done share is not served: ${total.percentOf}`, wantingText].filter(Boolean).join('; '),
    state: total.percent == null && !total.unread ? 'unmeasured' : wanting.length ? 'watch' : 'clear',
    exceptions: wanting.slice(0, 3).map(({ l, waiting: w, overdue }) => ({ key: 'you' as const, text: l.id, aside: [w ? `${w} on you` : '', overdue ? `${overdue} overdue` : ''].filter(Boolean).join(' · '), href: linePlanHref(l.id), title: l.goal?.trim() || l.id })),
    chart: total.segs.length ? { kind: 'segments', parts: total.segs.map(g => ({ key: SEG_MARK[g.state], label: g.label, value: g.count, title: `${g.count} ${g.label}` })) } : null,
    size: wanting.length ? 'm' : 's',
  }
  return {
    ...base, card, rows,
    ...(rows.length ? {} : { empty: 'the ledger has no line' }),
    lead: `${barText(total)} · ${lines.length} lines`,
    plan: {
      kind: 'lines', goal, total,
      lines: lines.map(({ l, bar, waiting: w, overdue, lastWrite }) => ({ id: l.id, goal: l.goal?.trim() ? l.goal : null, bar, waiting: w, overdue, lastWrite: lastWrite ? `${agoText(lastWrite, now)} ago` : null, href: linePlanHref(l.id) })),
      ...(days.length ? { changed: { days, note: 'What changed each day (Chicago), all lines: commits that first reached PROD · items finished · ledger versions written.' } } : {}),
    },
    notes: [
      goal ? 'The project\'s goal is the ledger\'s words.' : 'The project\'s goal: none — the ledger keeps a goal for each line, not for the project as a whole.',
      `Done: the ledger's done share for the line (${d.rollup?.rule ?? 'items done of items with evidence'}); the top bar is its rollup over all lines. Five states: done, in progress, waiting, overdue, not started (no commit found or no Work key).`,
      `Waiting on you: the cards pending and questions open on the platform that the line's session asked${asksRead ? '' : ' — not read here'}. Rows: lines with something waiting on you first, then overdue.`,
      ...(days.length ? [daysText(days)] : ['What changed each day: not measured here — this read served no daily record (the ledger serves it with ?days=; the UI engine\'s ledger read takes no days yet).']),
      'Open a line: its row, or b=line-plan&line=<seat id>.',
    ],
  }
}

/** Every line's plan on one page (Brief spec 3b). */
export const LINES_PLAN = blockModule({ ids: LINES_PLAN_BLOCKS, readings: noReadings(LINES_PLAN_BLOCKS), build: (_id, _spec, src) => linesPlanBlock(src.ledgerLines, ownerAsksOf(src), src.seats), card: true })
