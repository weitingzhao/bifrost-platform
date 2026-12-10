import type { HeadKind } from './BriefHead'
import { PRESET_GROUPS, type PresetGroup, UI_BLOCKS, UI_PRESETS } from './blockRegistry'
import { briefHash, type BriefSpec } from './briefSpec'
import { CI_LINE } from './ciGlance'
import { CI_SECTION_TITLES, isCiPage } from './ciPage'

/*
 * Whose a brief page is and where in the levels it sits, worked out once from the address and the registry: every
 * head gets it from here and from useBriefHead, never pieced together by the page (2026-12-07, CI line m_01M98KGSTB:
 * the CI/CD page drew its own head and left out the seat and the agent).
 */

/** A page's place: its level chip and the line whose seat and agent the head names (null: none). */
export type HeadWhere = { kind: HeadKind | null; line: string | null }

/** The line a page's head names: the address's line=, else the line a registered preset reports on (about_line), else
 *  the CI line on the CI page, with or without preset=ci. A report names its reporter, as the Board does. */
export function reporterOf(spec: BriefSpec): string | null {
  return spec.line ?? (spec.preset ? UI_PRESETS.find(p => p.id === spec.preset)?.about_line : undefined) ?? (isCiPage(spec) && CI_LINE ? CI_LINE : null)
}

/** The line that keeps the page, when the address names no other: the preset's, or the one block's. */
function keeperOf(spec: BriefSpec): string | null {
  const ids = [...new Set<string>([...(spec.cards ?? []), ...spec.full, ...spec.blocks])]
  return (spec.preset ? UI_PRESETS.find(p => p.id === spec.preset)?.line : ids.length === 1 ? UI_BLOCKS.find(b => b.id === ids[0])?.line : undefined) ?? null
}

/** The page's level and name: the CI page is a page, one CI section alone a widget; a registered preset is a summary;
 *  one block alone (a card or its full form, or `widget`, the one full form a page turned out to draw alone) a widget;
 *  anything else none. */
export function kindOf(spec: BriefSpec, widget: string | null = null): HeadKind | null {
  if (isCiPage(spec)) {
    const part = spec.ciPart?.length === 1 ? spec.ciPart[0]! : null
    return part ? { level: 'widget', name: CI_SECTION_TITLES[part] } : { level: 'page', name: 'CI/CD' }
  }
  const named = (id: string): HeadKind => { const up = summaryOf(id, spec); return { level: 'widget', name: UI_BLOCKS.find(b => b.id === id)?.name ?? id, ...(up ? { up } : {}) } }
  if (widget) return named(widget)
  const preset = spec.preset ? UI_PRESETS.find(p => p.id === spec.preset) : null
  if (preset) return { level: 'summary', name: preset.name, others: summariesFor(spec, preset.id) }
  const ids = [...new Set<string>([...(spec.cards ?? []), ...spec.full, ...spec.blocks])]
  return ids.length === 1 ? named(ids[0]!) : null
}

/** Each group's heading, and what is said when it has no summary. */
const GROUP_WORDS: Record<PresetGroup, { title: string; empty: string }> = {
  whole: { title: 'Whole project', empty: 'no whole-project summary yet' },
  domain: { title: 'Business domains', empty: 'no business summary yet' },
  interface: { title: 'Interface lines', empty: 'no interface summary yet' },
  cross: { title: 'Cross-cutting', empty: 'no cross-cutting summary yet' },
}

/** Every summary by its group, each with its address for this page's line, the page's own marked:
 *  the head's way across to another summary without going back to the lobby (Owner 12-08: the SDK page's head led
 *  nowhere). */
export function summariesFor(spec: BriefSpec, here: string): NonNullable<HeadKind['others']> {
  const line = reporterOf(spec)
  const addr = (url: string, id: string) => {
    const u = line ? url.replace('<line>', encodeURIComponent(line)) : url
    return u.includes('<') ? `#brief?preset=${id}` : u
  }
  // An empty group is kept, its emptiness said (no business domain has a summary yet).
  return PRESET_GROUPS.map(g => ({ title: GROUP_WORDS[g].title, empty: GROUP_WORDS[g].empty, items: UI_PRESETS.filter(p => p.group === g).map(p => ({ name: p.name, href: addr(p.url, p.id), on: p.id === here })) }))
}

/** The summary a widget sits in, the head's way back to it (Owner 12-08, lost on line-capabilities with only the lobby
 *  to go back to): the preset the address came from (from=), else the first registered preset that lists the block. */
export function summaryOf(id: string, spec: BriefSpec): { name: string; href: string } | null {
  const from = spec.from ? UI_PRESETS.find(p => p.id === spec.from) : undefined
  const p = from?.blocks.includes(id) ? from : UI_PRESETS.find(x => x.blocks.includes(id))
  if (!p) return null
  // A preset whose url names a line placeholder keeps the page's line, so the summary opens for the same seat.
  const href = spec.line ? p.url.replace('<line>', encodeURIComponent(spec.line)) : p.url
  return href.includes('<') ? null : { name: p.name, href }
}

/** The head's levels as one line of the text face (get_brief, as=text): where this answer sits, the address one level
 *  up, and the addresses one level down, so an agent moves between the lobby, a summary and its widgets by address as
 *  a person does by click (Owner 12-08: the agent view had none of the page's ways across). The page head draws the
 *  same kindOf, so the two never say different places. cards: the summary's card ids, its widgets one level down. */
export function whereText(spec: BriefSpec, cards: readonly string[] = []): string | null {
  const k = kindOf(spec)
  if (!k) return null
  const lobby = `Lobby #brief${spec.line ? `?line=${encodeURIComponent(spec.line)}` : ''}`
  if (k.level === 'summary') {
    const others = (k.others ?? []).flatMap(g => g.items).filter(i => !i.on).map(i => `${i.name} ${i.href}`)
    return [`where: ${lobby} › Summary ${k.name} (this)`, ...(cards.length ? [`down: one widget alone b=<id>: ${cards.join(', ')}`] : []), ...(others.length ? [`across: ${others.join(' · ')}`] : [])].join('\n')
  }
  if (k.level === 'widget') return `where: ${lobby} › ${k.up ? `Summary ${k.up.name} ${k.up.href} › ` : ''}Widget ${k.name} (this)`
  return `where: ${lobby} › ${KIND_TEXT[k.level]} ${k.name} (this)`
}
const KIND_TEXT = { lobby: 'Lobby', summary: 'Summary', widget: 'Widget', page: 'Page' } as const

/** A brief page's place, from its address. */
export function headWhere(spec: BriefSpec, widget: string | null = null): HeadWhere {
  return { kind: kindOf(spec, widget), line: reporterOf(spec) ?? keeperOf(spec) }
}

/** The same address drawn the other way: as=text is what an agent reads (get_brief), as=page what a person sees. Every
 *  brief head carries the switch both ways (Widget shell line, task m_01M9A7DXAD, Owner 12-08). The agent's face of a
 *  page of cards opens whole: what a person reaches from the page click by click. */
export function viewHref(spec: BriefSpec, as: 'page' | 'text'): string {
  return briefHash({ ...spec, as, whole: as === 'text' && spec.cards != null })
}
