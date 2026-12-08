import type { HeadKind } from './BriefHead'
import { UI_BLOCKS, UI_PRESETS } from './blockRegistry'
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
  if (preset) return { level: 'summary', name: preset.name }
  const ids = [...new Set<string>([...(spec.cards ?? []), ...spec.full, ...spec.blocks])]
  return ids.length === 1 ? named(ids[0]!) : null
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

/** A brief page's place, from its address. */
export function headWhere(spec: BriefSpec, widget: string | null = null): HeadWhere {
  return { kind: kindOf(spec, widget), line: reporterOf(spec) }
}

/** The same address drawn the other way: as=text is what an agent reads (get_brief), as=page what a person sees. Every
 *  brief head carries the switch both ways (Widget shell line, task m_01M9A7DXAD, Owner 12-08). */
export function viewHref(spec: BriefSpec, as: 'page' | 'text'): string {
  return briefHash({ ...spec, as })
}
