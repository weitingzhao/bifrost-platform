/*
 * What a #brief page's head says (BriefHead draws it): the page's name, its jump links, its source tags, and whether
 * the time window is said. Worked out from what the page holds, so the head never says something the page does not.
 */

import { UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import type { BriefCards } from './briefCards'
import { sizeOf } from './cards/cardTypes'
import type { BriefSpec } from './briefSpec'
import { type PageItem, itemTitle } from './briefText'
import type { HeadJump, HeadTag } from './BriefHead'

/** A block on the page and the questions it answers, as asked (the registry's ask), for the head's Ask row. */
export type HeadAsk = { id: string; name: string; ask: string[] }

export type HeadParts = { title: string; jumps: HeadJump[]; tags: HeadTag[]; usesDays: boolean; written: number | null; asks: HeadAsk[] }

const DAY_BLOCKS = new Set(UI_BLOCKS.filter(b => b.params != null && 'days' in b.params).map(b => b.id))

/** Each block the page draws, in the page's order, with its registered ask; a block with no ask is left out. */
export function headAsks(ids: readonly string[]): HeadAsk[] {
  return [...new Set(ids)].flatMap(id => {
    const b = UI_BLOCKS.find(x => x.id === id)
    return b && b.ask.length ? [{ id, name: b.name, ask: b.ask }] : []
  })
}

export function headParts(spec: BriefSpec, items: readonly PageItem[], cards: BriefCards | null): HeadParts {
  const blocks = items.flatMap(i => ('note' in i ? [] : [i]))
  const notes = items.length - blocks.length
  const beside = blocks.flatMap(b => b.sections?.flatMap(s => s.agentNotes ?? []) ?? []).length
  const preset = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset) : undefined
  const cardNames = cards?.cards.map(c => c.name) ?? []
  // Full forms the address names (b=plan-items) are on the page too: named after the cards, counted as the system's.
  const fullNames = spec.full.map(id => UI_BLOCKS.find(b => b.id === id)?.name ?? id)
  const planLine = cards?.view?.line ?? spec.line
  const title = cards || fullNames.length
    // An acronym name (CI, CI/CD) keeps its capitals; a word name is lower case in the line.
    // A station preset reads no line: without line= in the address the head said "null · station" (PROD 12-06).
    ? [planLine, preset ? (/^[A-Z/]+$/.test(preset.name) ? preset.name : preset.name.toLowerCase()) : [...cardNames, ...fullNames].join(' · ')].filter(Boolean).join(' · ')
    : items.length === 1
      ? itemTitle(items[0]!)
      : items.length === 0
        ? 'Brief'
        : blocks.map(b => b.title).join(' · ')
  // line-plan is counted when it is drawn as itself; built for the cards or drawn as other full forms' sections, the
  // full forms count instead.
  const viaFull = spec.full.some(id => id !== 'plan-items')
  const drawn = blocks.filter(b => b.id !== 'line-plan' || (spec.planFull && !viaFull))
  const system = (cards?.cards.filter(c => c.source === 'system').length ?? 0) + spec.full.filter(id => id !== 'plan-note').length + drawn.length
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
    usesDays: blocks.some(b => DAY_BLOCKS.has(b.id)) || (cards?.cards.some(c => DAY_BLOCKS.has(c.id)) ?? false),
    written: lastWrite ? new Date(lastWrite).getTime() : null,
    // A card carries its own ask in its head (Owner 12-06: each widget brings its words, the head does not list them
    // all). The head keeps the asks of what draws no card head: a zero folded into the All clear row, the full forms
    // and the blocks drawn as themselves, in the order the page shows them.
    asks: headAsks((cards?.cards.filter(c => sizeOf(c) === 'clear') ?? []).map(c => c.id).concat(spec.full, drawn.map(b => b.id))),
  }
}
