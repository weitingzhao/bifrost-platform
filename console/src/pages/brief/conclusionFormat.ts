/*
 * The conclusion format v1 (SDK capability alignment 2026-12-08, owner_said 2f575735): one shape for every line's
 * <line>-conclusion, so the Owner reads them side by side in preset=architecture. What it asks, and how a line adopts
 * it, is in ADDING-A-BLOCK.md ("A line's conclusion"); widgetContract.test.ts checks the registry part.
 *
 * CONCLUSION_FORMAT lists the conclusions that draw the Interface line (capabilityBlocks.interfaceLine): their recipe
 * reads the map's capabilities with them. A line adds its conclusion here in the commit that draws the line.
 */
export const CONCLUSION_FORMAT: readonly string[] = ['audit-conclusion', 'law-conclusion', 'bus-conclusion', 'station-conclusion', 'ci-conclusion', 'compute-conclusion', 'map-conclusion', 'foundation-conclusion', 'plan-conclusion']
