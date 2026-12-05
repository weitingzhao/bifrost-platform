/*
 * What a #brief page's head says (BriefHead draws it): the page's name, its jump links, its source tags, and whether
 * the time window is said. Worked out from what the page holds, so the head never says something the page does not.
 */

import { UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import type { BriefCards } from './briefCards'
import type { BriefSpec } from './briefSpec'
import { type PageItem, itemTitle } from './briefText'
import type { HeadJump, HeadTag } from './BriefHead'

export type HeadParts = { title: string; jumps: HeadJump[]; tags: HeadTag[]; usesDays: boolean; written: number | null }

const DAY_BLOCKS = new Set(UI_BLOCKS.filter(b => b.params != null && 'days' in b.params).map(b => b.id))

export function headParts(spec: BriefSpec, items: readonly PageItem[], cards: BriefCards | null): HeadParts {
  const blocks = items.flatMap(i => ('note' in i ? [] : [i]))
  const notes = items.length - blocks.length
  const beside = blocks.flatMap(b => b.sections?.flatMap(s => s.agentNotes ?? []) ?? []).length
  const preset = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset) : undefined
  const cardNames = cards?.cards.map(c => c.name) ?? []
  const title = cards
    ? `${cards.view.line} · ${preset ? preset.name.toLowerCase() : cardNames.join(' · ')}`
    : items.length === 1
      ? itemTitle(items[0]!)
      : items.length === 0
        ? 'Brief'
        : blocks.map(b => b.title).join(' · ')
  const system = (cards?.cards.filter(c => c.source === 'system').length ?? 0) + blocks.length
  const line = (cards?.cards.filter(c => c.source === 'line').length ?? 0) + notes + beside
  const tags: HeadTag[] = [
    { label: `${system} system`, title: `${system} block${system === 1 ? '' : 's'} of the system's numbers` },
    ...(line ? [{ label: `${line} line`, line: true, title: `${line} in a line's own words` }] : []),
  ]
  const jumps: HeadJump[] = items.map(i => ('note' in i ? { id: `brief-note-${i.note.id}`, label: itemTitle(i), note: true } : { id: `brief-${i.id}`, label: i.title }))
  const plan = blocks.find(b => b.plan?.kind === 'line')?.plan ?? cards?.view
  const lastWrite = plan && plan.kind === 'line' ? plan.lastWrite : null
  return {
    title,
    jumps,
    tags,
    usesDays: blocks.some(b => DAY_BLOCKS.has(b.id)),
    written: lastWrite ? new Date(lastWrite).getTime() : null,
  }
}
