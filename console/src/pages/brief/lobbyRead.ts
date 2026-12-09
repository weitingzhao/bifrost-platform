import { type BriefSources, buildBlocks } from './briefModel'
import { briefCards } from './briefCards'
import { type BriefSpec, parseBriefHash } from './briefSpec'
import { type PlatformGet, readBriefSources } from './briefText'
import { UI_PRESETS } from './blockRegistry'
import { type TileCard, conclusionAddress, conclusionOf, lobbyGroups, lobbyText, presetAddress } from './lobby'
import { type GoalRead, goalOf, goalPresets, goalTile, lobbyGoal } from './lobbyGoal'

/*
 * A lobby tile's conclusion card, worked out by the brief's own builder from the reads its address lists, the same way
 * on the page (through the engine) and in the text face (from the platform), so both say the same numbers (W5). The
 * reads outside the list (a line's task letters, its notes) are left out on both, and the lobby never waits for them.
 */

/** The reads a tile's card is built from: the list's, without the page's own extras. */
export type TileSources = Omit<BriefSources, 'prodRecords' | 'tasks' | 'teamIdle' | 'unanswered' | 'lineNote' | 'ciNote' | 'conclusionNotes'>

export function tileCardOf(spec: BriefSpec, sources: TileSources): TileCard {
  const id = (spec.cards ?? [])[0]
  if (!id) return { kind: 'none' }
  const built = buildBlocks(spec, { ...sources, prodRecords: null } as BriefSources)
  const card = briefCards(spec, built)?.cards.find(c => c.id === id)
  if (card) return { kind: 'card', card }
  const b = built.find(x => x.id === id || (id.startsWith('plan-') && x.id === 'line-plan'))
  return { kind: 'unread', why: b?.empty ?? 'its card could not be worked out from what was read' }
}

/** The lobby's text face, every tile's card read now from the platform (get_brief with #brief and nothing else). */
export async function lobbyTextFromPlatform(line: string | null, get: PlatformGet): Promise<string> {
  const cards = new Map<string, TileCard>()
  const goals = new Map<string, GoalRead>()
  await Promise.all([...goalPresets().map(async p => {
    const spec = parseBriefHash(presetAddress(p, line))
    try {
      const { sources } = await readBriefSources(spec, get)
      const { tasks: _tasks, prodRecords: _prod, ...rest } = sources
      goals.set(p.id, goalOf(p, spec, rest))
    } catch (e) {
      goals.set(p.id, { kind: 'unread', why: e instanceof Error ? e.message : String(e) })
    }
  }), ...UI_PRESETS.filter(p => conclusionOf(p) && !p.goal).map(async p => {
    const spec = parseBriefHash(conclusionAddress(p, line)!)
    try {
      const { sources } = await readBriefSources(spec, get)
      const { tasks: _tasks, prodRecords: _prod, ...rest } = sources
      cards.set(p.id, tileCardOf(spec, rest))
    } catch (e) {
      cards.set(p.id, { kind: 'unread', why: e instanceof Error ? e.message : String(e) })
    }
  })])
  for (const p of goalPresets()) cards.set(p.id, goalTile(p, goals.get(p.id)))
  return lobbyText(lobbyGroups(cards, line), lobbyGoal(goals, line))
}
