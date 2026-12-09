/*
 * The lobby's opening (BRIEF-SPEC 5q): every summary that has a goal as one line, the same four as on its own page. A
 * summary joins by registering a goal, nowhere else. Its line is that page's own count (summaryGoal over the page's
 * cards), worked out here by the page's builder, so the two say the same.
 */

import { type RegisteredPreset, UI_PRESETS } from './blockRegistry'
import { briefCards } from './briefCards'
import { type BriefSources, buildBlocks } from './briefModel'
import type { BriefSpec } from './briefSpec'
import { type TileCard, presetAddress } from './lobby'
import type { TileSources } from './lobbyRead'
import { type GoalRow, type SummaryGoal, openingOf, summaryGoal } from './summaryGoal'

/** What the lobby knows of a summary's opening. */
export type GoalRead = { kind: 'goal'; goal: SummaryGoal } | { kind: 'reading' } | { kind: 'unread'; why: string }

/** The summaries with a goal, in the registry's order. */
export const goalPresets = (presets: readonly RegisteredPreset[] = UI_PRESETS): RegisteredPreset[] => presets.filter(p => p.goal)

/** A summary's opening from the reads its page lists. */
export function goalOf(p: RegisteredPreset, spec: BriefSpec, sources: TileSources): GoalRead {
  const cards = briefCards(spec, buildBlocks(spec, { ...sources, prodRecords: null } as BriefSources))?.cards ?? []
  const goal = summaryGoal(p.id, cards, p)
  return goal ? { kind: 'goal', goal } : { kind: 'unread', why: 'its page drew no card' }
}

/** The lobby's opening; null when no summary has a goal. */
export function lobbyGoal(reads: ReadonlyMap<string, GoalRead>, line: string | null, presets: readonly RegisteredPreset[] = UI_PRESETS): SummaryGoal | null {
  const with_ = goalPresets(presets)
  if (!with_.length) return null
  const reading: string[] = []
  const rows = with_.flatMap((p): { row: GoalRow; share: number }[] => {
    const r = reads.get(p.id) ?? { kind: 'reading' as const }
    if (r.kind === 'reading' || (r.kind === 'goal' && r.goal.reading.length)) { reading.push(p.name); return [] }
    const base = { id: p.id, name: p.name, goal: p.goal!, href: presetAddress(p, line) }
    if (r.kind === 'unread' || !r.goal.of || r.goal.unread) return [{ row: { ...base, state: 'unmeasured', pct: '–', frac: '', what: r.kind === 'unread' ? r.why : 'no widget on it could be read', gap: '–', moved: null }, share: 0 }]
    const g = r.goal
    const met = g.at === g.of
    return [{ row: { ...base, state: met ? 'at' : 'short', pct: g.pct, frac: g.frac, what: `${g.at} of ${g.of} widgets at 100%`, gap: g.gap, moved: g.moved, ...(g.tone ? { tone: g.tone } : {}) }, share: g.at / g.of }]
  })
  const without = presets.length - with_.length
  return { ...openingOf(null, 'summary', rows, reading), without }
}

/** The summary's own tile, its opening's number: the tile and the opening never say two things. */
export function goalTile(p: RegisteredPreset, r: GoalRead | undefined): TileCard {
  if (!r || r.kind === 'reading') return { kind: 'reading' }
  if (r.kind === 'unread') return r
  const g = r.goal
  if (g.reading.length) return { kind: 'reading' }
  if (g.unread || !g.of) return { kind: 'unread', why: 'no widget on it could be read' }
  const word = g.tone ? ({ you: 'Poor', idle: 'Fair', done: 'Healthy' } as const)[g.tone] : undefined
  return { kind: 'card', card: { id: `${p.id}-goal`, name: p.name, scope: '', at: null, every: '', href: p.url, source: 'system', size: 's', chart: null, exceptions: [], state: g.open.length ? 'watch' : 'clear', say: g.goal ?? '', main: { value: g.pct, unit: g.frac, ...(g.tone ? { tone: g.tone, grade: word } : {}) } } }
}
