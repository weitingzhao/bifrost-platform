/*
 * A summary's opening (BRIEF-SPEC 5q): its goal, where it stands, how far off and what moved, the same four on every
 * summary that has a goal. It adds up from below: each block registers its own goal (summary.goal) and its card says
 * how far it is (gauge); the summary counts the blocks at their goal. Blocks are counted, shares are never added: a
 * block of 1,646 places would hide one of 40. Every number is a card's own; this file only counts the cards.
 */

import { UI_BLOCKS, UI_PRESETS, type RegisteredPreset } from './blockRegistry'
import type { CardGauge, CardSummary } from './cards/cardTypes'
import { gradeOf, movedText } from './cards/cardTypes'

type Tone = 'done' | 'idle' | 'you'
export type GoalRow = {
  id: string; name: string; goal: string; href: string
  /** at: its goal is met; short: not yet; unmeasured: no number, so not met either. */
  state: 'at' | 'short' | 'unmeasured'
  now: string; what: string; gap: string; moved: ReturnType<typeof movedText>; tone?: Tone
}
export type SummaryGoal = {
  /** tone: the worst block's, so one far off is not hidden by many at their goal. */
  goal: string; at: number; of: number; tone?: Tone
  /** The ones short, furthest off first; then the ones not measured. */
  open: GoalRow[]
  met: GoalRow[]
  /** Blocks of the summary with no goal, and the ones still reading: in no count, each named. */
  noGoal: string[]
  /** Blocks that cut the same places another way, in another block's count already. */
  counted: string[]
  reading: string[]
  gap: string; gapNote: string; progress: string; progressNote: string
}

const GOAL = new Map(UI_BLOCKS.flatMap(b => (b.summary?.goal ? [[b.id, b.summary.goal] as const] : [])))
const COUNTED_IN = new Set(UI_BLOCKS.filter(b => b.summary?.counted_in).map(b => b.id))
const share = (g: CardGauge) => (g.of ? g.good / g.of : 1)
/** A conclusion sums the page up from the same reads: counted beside its parts it would count them twice. */
const isConclusion = (id: string) => /-conclusion$/.test(id)

function rowOf(c: CardSummary, goal: string): GoalRow {
  const base = { id: c.id, name: c.name, goal, href: c.href }
  const g = c.gauge
  if (!g || c.state === 'unmeasured') return { ...base, state: 'unmeasured', now: 'not measured', what: c.say, gap: 'not measured', moved: null }
  const left = g.of - g.good
  return { ...base, state: left > 0 ? 'short' : 'at', now: `${g.good} of ${g.of}`, what: g.what, gap: left > 0 ? `${left} left` : 'none', moved: g.was ? movedText(g) : null, tone: left > 0 ? (gradeOf(g).key as Tone) === 'done' ? 'idle' : gradeOf(g).key as Tone : 'done' }
}

/** The opening of a preset's page from its cards; null when the preset has no goal. */
export function summaryGoal(presetId: string | null | undefined, cards: readonly CardSummary[], preset: RegisteredPreset | undefined = UI_PRESETS.find(p => p.id === presetId), goals: ReadonlyMap<string, string> = GOAL, countedIn: ReadonlySet<string> = COUNTED_IN): SummaryGoal | null {
  if (!preset?.goal) return null
  const counted = cards.filter(c => !isConclusion(c.id))
  const withGoal = counted.filter(c => goals.has(c.id))
  const ready = withGoal.filter(c => !c.reading)
  const gauge = new Map(ready.flatMap(c => (c.gauge ? [[c.id, share(c.gauge)] as const] : [])))
  const rows = ready.map(c => rowOf(c, goals.get(c.id)!))
  const short = rows.filter(r => r.state === 'short').sort((a, b) => gauge.get(a.id)! - gauge.get(b.id)!)
  const unmeasured = rows.filter(r => r.state === 'unmeasured')
  const met = rows.filter(r => r.state === 'at')
  const open = [...short, ...unmeasured]
  const kept = rows.filter(r => r.moved)
  const dir = (d: 'up' | 'down') => kept.filter(r => r.moved!.dir === d).length
  return {
    goal: preset.goal, at: met.length, of: rows.length, ...(rows.length ? { tone: open.some(r => r.tone === 'you') ? 'you' as const : open.length ? 'idle' as const : 'done' as const } : {}),
    open, met,
    noGoal: counted.filter(c => !goals.has(c.id) && !countedIn.has(c.id)).map(c => c.name),
    counted: counted.filter(c => !goals.has(c.id) && countedIn.has(c.id)).map(c => c.name),
    reading: withGoal.filter(c => c.reading).map(c => c.name),
    gap: !rows.length ? '–' : open.length ? `${open.length} widget${open.length === 1 ? '' : 's'} short` : 'none',
    gapNote: open.length ? `furthest: ${open.slice(0, 2).map(r => r.name).join(', then ')}` : '',
    progress: kept.length ? `${dir('up')} nearer, ${dir('down')} further` : 'not kept',
    progressNote: kept.length ? (kept.length < rows.length ? `${rows.length - kept.length} with no earlier value` : '') : 'no earlier value yet',
  }
}

/** The same opening as an agent reads it (as=text, get_brief). */
export function summaryGoalText(s: SummaryGoal): string {
  const line = (r: GoalRow) => `- ${r.name}: ${r.goal} | ${r.now}${r.state === 'unmeasured' ? '' : ` ${r.what}`} | ${r.gap} | ${r.moved?.text ?? 'not kept'}`
  return [
    '## Goal', `goal: ${s.goal}`, `now: ${s.at} of ${s.of} widgets at their goal`,
    `gap: ${s.gap}${s.gapNote ? ` (${s.gapNote})` : ''}`, `progress: ${s.progress}${s.progressNote ? ` (${s.progressNote})` : ''}`,
    ...(s.open.length ? ['widget: goal | now | gap | progress', ...s.open.map(line)] : []),
    ...(s.met.length ? [`at goal: ${s.met.map(r => `${r.name} ${r.now}`).join(', ')}`] : []),
    ...(s.counted.length ? [`counted above already: ${s.counted.join(', ')}`] : []),
    ...(s.noGoal.length ? [`no goal set: ${s.noGoal.join(', ')}`] : []),
    ...(s.reading.length ? [`still reading: ${s.reading.join(', ')}`] : []),
  ].join('\n')
}
