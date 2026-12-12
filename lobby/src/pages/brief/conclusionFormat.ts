/*
 * The conclusion format v1 (SDK capability alignment 2026-12-08, owner_said 2f575735): one shape for every line's
 * <line>-conclusion, so the Owner reads them side by side in preset=architecture. What it asks, and how a line adopts
 * it, is in ADDING-A-BLOCK.md ("A line's conclusion"); widgetContract.test.ts checks the registry part.
 *
 * CONCLUSION_FORMAT lists the conclusions that draw the Interface line (capabilityBlocks.interfaceLine): their recipe
 * reads the map's capabilities with them. A line adds its conclusion here in the commit that draws the line.
 */
import { UI_BLOCKS } from './blockRegistry'
// One id a line: lines adding theirs at once touch different lines of this file.
export const CONCLUSION_FORMAT: readonly string[] = [
  'audit-conclusion',
  'law-conclusion',
  'bus-conclusion',
  'station-conclusion',
  'ci-conclusion',
  'compute-conclusion',
  'map-conclusion',
  'foundation-conclusion',
  'plan-conclusion',
  'plugin-conclusion',
]

/** The seats whose newest brief note the page reads for the conclusions it shows (each conclusion's registered line):
 *  the note rides under the card, the line's own words (ADDING-A-BLOCK.md, "the line's own words"). */
export function conclusionLines(blocks: readonly string[]): string[] {
  return [...new Set(blocks.filter(id => CONCLUSION_FORMAT.includes(id)).map(id => UI_BLOCKS.find(b => b.id === id)?.line).filter((l): l is string => Boolean(l)))]
}
/** A conclusion's registered line, or null. */
export const conclusionLine = (id: string) => (CONCLUSION_FORMAT.includes(id) ? UI_BLOCKS.find(b => b.id === id)?.line ?? null : null)
