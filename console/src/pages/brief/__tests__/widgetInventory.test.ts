import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import baseline from '../widgetsOutsideRegistry.json'

// 2026-12-08, widget inventory (sdk-widget-shell): every widget the Console draws reports to console/ui-blocks.json,
// or the widget standard cannot reach it and nobody knows it exists. The brief, plan and CI blocks are held by
// blockRegistry.test; the older pages still draw sections with <OpsSection> outside the registry. This is a ratchet:
// those sections are counted per file in ../widgetsOutsideRegistry.json (the widget-inventory block reads it too), and the count may only go down.
// A new section: draw it as a registered block (ADDING-A-BLOCK.md). Removed or moved one: lower its count here.
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SECTION = /<OpsSection\b/g
const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === '__tests__' ? [] : files(path.join(d, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : [])

export function sectionsOutside(root: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const full of files(root)) {
    const n = (fs.readFileSync(full, 'utf8').match(SECTION) ?? []).length
    if (n) out[path.relative(root, full)] = n
  }
  return out
}

it('draws no new widget outside the block registry', () => {
  const was = baseline as Record<string, number>
  const grew = Object.entries(sectionsOutside(src))
    .filter(([f, n]) => n > (was[f] ?? 0))
    .map(([f, n]) => `${f}: ${was[f] ?? 0} -> ${n} <OpsSection>; draw it as a block in console/ui-blocks.json (src/pages/brief/ADDING-A-BLOCK.md)`)
  expect(grew).toEqual([])
})

it('keeps the baseline no higher than the code, so the count only goes down', () => {
  const now = sectionsOutside(src)
  const stale = Object.entries(baseline as Record<string, number>)
    .filter(([f, n]) => (now[f] ?? 0) < n)
    .map(([f, n]) => `${f}: baseline ${n}, code ${now[f] ?? 0}; lower it in widgetsOutsideRegistry.json`)
  expect(stale).toEqual([])
})

// Positive control: the pattern counts a section and not a lookalike.
it('counts <OpsSection> and nothing else', () => {
  expect('<OpsSection title="x">'.match(SECTION)?.length).toBe(1)
  expect('<OpsSectionHeader />'.match(SECTION)).toBeNull()
})
