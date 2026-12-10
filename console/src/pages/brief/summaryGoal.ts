/*
 * A summary's opening (BRIEF-SPEC 5q): its goal, where it stands, how far off and what moved, the same four on every
 * summary that has a goal. It adds up from below: each block registers its own goal (summary.goal) and its card says
 * how far it is (gauge); the summary counts the blocks at their goal. Blocks are counted, shares are never added: a
 * block of 1,646 places would hide one of 40. Every number is a card's own; this file only counts the cards.
 */

import { BLOCK_GOAL, CLASSES, KIND_OF, UI_BLOCKS, UI_PRESETS, type BandKind, type RegisteredPreset } from './blockRegistry'
import type { CardGauge, CardSummary } from './cards/cardTypes'
import { fracText, gradeOf, movedBy, shareText } from './cards/cardTypes'

type Tone = 'done' | 'idle' | 'you'
export type GoalRow = {
  id: string; name: string; goal: string; href: string
  /** at: its goal is met; short: not yet; unmeasured: no number, so not met either. */
  state: 'at' | 'short' | 'unmeasured'
  /** The share and now over the goal ("75%", "172 / 230"); "–" and nothing when not measured. */
  pct: string; frac: string; what: string; gap: string; moved: ReturnType<typeof movedBy>; tone?: Tone
  /** Whether it was at its goal before, where that was kept. */
  wasAt?: boolean
}
export type SummaryGoal = {
  /** What each row is: a widget of the summary, or in the lobby a summary. */
  noun: 'widget' | 'summary'
  /** null: nobody has set one yet (the lobby's). */
  goal: string | null; at: number; of: number
  /** No row could be read: no verdict, not a count of none at goal. */
  unread: boolean
  /** The share of the rows at their goal, and at over of. */
  pct: string; frac: string
  /** The worst row's, so one far off is not hidden by many at their goal. */
  tone?: Tone
  /** The ones short, furthest off first; then the ones not measured. */
  open: GoalRow[]
  met: GoalRow[]
  /** Blocks of the summary with no goal: in no count, each named. While any one with a goal is still reading the whole
   *  says so and gives no share: a count of the ones read so far would change under the reader. */
  noGoal: string[]
  /** Blocks that cut the same places another way, in another block's count already. */
  counted: string[]
  reading: string[]
  /** Summaries with no goal yet (the lobby's). */
  without?: number
  /** How many are short; the two furthest off in words. */
  gap: string; gapNote: string
  /** How many more are at their goal than before; null when nothing was kept. */
  moved: ReturnType<typeof movedBy>
}

const COUNTED_IN = new Set(UI_BLOCKS.filter(b => b.summary?.counted_in).map(b => b.id))
const share = (g: CardGauge) => (g.of ? g.good / g.of : 1)
/** A conclusion sums the page up from the same reads: counted beside its parts it would count them twice. */
const isConclusion = (id: string) => /-conclusion$/.test(id)

function rowOf(c: CardSummary, goal: string): GoalRow {
  const base = { id: c.id, name: c.name, goal, href: c.href }
  const g = c.gauge
  if (!g || c.state === 'unmeasured') return { ...base, state: 'unmeasured', pct: '–', frac: '', what: c.say, gap: '–', moved: null }
  const left = g.of - g.good
  return { ...base, state: left > 0 ? 'short' : 'at', pct: shareText(g), frac: fracText(g), what: `${g.good} of ${g.of} ${g.what}`, gap: String(left), moved: movedBy(g), tone: gradeOf(g).key as Tone, ...(g.was ? { wasAt: g.was.good === g.was.of } : {}) }
}

/** The opening of a preset's page from its cards; null when the preset has no goal. */
export function summaryGoal(presetId: string | null | undefined, cards: readonly CardSummary[], preset: RegisteredPreset | undefined = UI_PRESETS.find(p => p.id === presetId), goals: ReadonlyMap<string, string> = BLOCK_GOAL, countedIn: ReadonlySet<string> = COUNTED_IN): SummaryGoal | null {
  if (!preset?.goal) return null
  // A moment, a round being built and a look back have no goal: only Health, Debt and the unclassed count.
  const standsIn = (id: string) => CLASSES.some(k => k.stand_in.includes(id)) && !preset.blocks?.includes(id)
  const goalless = new Set<BandKind | undefined>(['now', 'build', 'history'])
  const counted = cards.filter(c => !isConclusion(c.id) && !standsIn(c.id) && !goalless.has(KIND_OF.get(c.id)))
  const withGoal = counted.filter(c => goals.has(c.id))
  const ready = withGoal.filter(c => !c.reading)
  return {
    ...openingOf(preset.goal, 'widget', ready.map(c => ({ row: rowOf(c, goals.get(c.id)!), share: c.gauge ? share(c.gauge) : 0 })), withGoal.filter(c => c.reading).map(c => c.name)),
    noGoal: counted.filter(c => !goals.has(c.id) && !countedIn.has(c.id)).map(c => c.name),
    counted: counted.filter(c => !goals.has(c.id) && countedIn.has(c.id)).map(c => c.name),
  }
}

/** The four from rows, each with how far it is (share, only to order the ones short). */
export function openingOf(goal: string | null, noun: SummaryGoal['noun'], of: readonly { row: GoalRow; share: number }[], reading: string[] = []): SummaryGoal {
  const rows = of.map(x => x.row)
  const shareOf = new Map(of.map(x => [x.row.id, x.share]))
  const short = rows.filter(r => r.state === 'short').sort((a, b) => shareOf.get(a.id)! - shareOf.get(b.id)!)
  const unmeasured = rows.filter(r => r.state === 'unmeasured')
  const met = rows.filter(r => r.state === 'at')
  const open = [...short, ...unmeasured]
  const unread = rows.length > 0 && unmeasured.length === rows.length
  /** No verdict to give: why, in the place of the share. */
  const none = reading.length ? 'reading' : !rows.length ? '–' : unread ? 'not read' : null
  const total = { good: met.length, of: rows.length }
  const kept = none ? [] : rows.filter(r => r.wasAt != null)
  const dir = (d: 'up' | 'down') => kept.filter(r => r.moved?.dir === d).length
  const nearer = kept.filter(r => r.state === 'at').length - kept.filter(r => r.wasAt).length
  return {
    noun, goal, at: met.length, of: rows.length + reading.length, unread, ...(none == null ? { tone: open.some(r => r.tone === 'you') ? 'you' as const : open.length ? 'idle' as const : 'done' as const } : {}),
    open, met, noGoal: [], counted: [], reading,
    pct: none ?? shareText(total), frac: none ? '' : fracText(total),
    gap: none ? '–' : String(open.length),
    gapNote: open.length && !none ? `furthest: ${open.slice(0, 2).map(r => r.name).join(', then ')}` : '',
    moved: kept.length ? { text: nearer > 0 ? `+${nearer}` : nearer < 0 ? `−${-nearer}` : '0', dir: nearer > 0 ? 'up' : nearer < 0 ? 'down' : 'none', title: `${dir('up')} nearer their goal, ${dir('down')} further${kept.length < rows.length ? `, ${rows.length - kept.length} with no earlier value` : ''}` } : null,
  }
}

/** The same opening as an agent reads it (as=text, get_brief). */
export function summaryGoalText(s: SummaryGoal): string {
  const many = s.noun === 'summary' ? 'summaries' : 'widgets'
  const moved = (m: SummaryGoal['moved']) => (m ? `${m.text} (${m.title})` : '–')
  const now = (r: GoalRow) => (r.state === 'unmeasured' ? 'not measured' : `${r.pct} ${r.frac}`)
  const line = (r: GoalRow) => `- ${now(r)} | ${r.name} | ${r.goal} | ${r.gap} | ${moved(r.moved)}`
  return [
    '## Goal', `now: ${s.frac ? `${s.pct} · ${s.frac} ${many} at 100%` : s.pct}`, `goal: ${s.goal ?? 'No goal yet'}`,
    `gap: ${s.gap}${s.gapNote ? ` (${s.gapNote})` : ''}`, `progress: ${moved(s.moved)}`,
    ...(s.open.length + s.met.length ? [`now | ${s.noun} | goal | gap | progress`, ...[...s.open, ...s.met].map(line)] : []),
    ...(s.counted.length ? [`counted above already: ${s.counted.join(', ')}`] : []),
    ...(s.noGoal.length ? [`no goal set: ${s.noGoal.join(', ')}`] : []),
    ...(s.without ? [`${s.without} more with no goal yet`] : []),
    ...(s.reading.length ? [`still reading: ${s.reading.join(', ')}`] : []),
  ].join('\n')
}

/** A page's strip under its opening: without the conclusion, so the page has one number for the whole. */
export const tilesUnderOpening = <C extends { id: string }>(cards: readonly C[]): C[] => cards.filter(c => !isConclusion(c.id))
/** The cards under it: the conclusion stays only where it draws a table of its own, which the opening does not. */
export const cardsUnderOpening = (cards: readonly CardSummary[]): CardSummary[] => cards.flatMap(c => !isConclusion(c.id) ? [c] : c.table == null ? [] : [{ ...c, main: { value: '', unit: '' }, chart: null, legend: undefined }])
