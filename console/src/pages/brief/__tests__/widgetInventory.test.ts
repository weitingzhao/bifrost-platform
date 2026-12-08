import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import baseline from '../widgetsOutsideRegistry.json'
import areas from '../actionAreas.json'
import { UI_BLOCKS } from '../blockRegistry'

// 2026-12-08, widget inventory (sdk-widget-shell): every widget the Console draws reports to console/ui-blocks.json,
// or the widget standard cannot reach it and nobody knows it exists. The brief, plan and CI blocks are held by
// blockRegistry.test; the older pages still draw sections with <OpsSection> outside the registry, counted per file
// in ../widgetsOutsideRegistry.json (the widget-inventory block reads it too).
// A probe, not a wall (LAW-17.6 one): it never fails the run; it writes what grew or what the baseline overstates.
// Making it a ratchet that fails the run is a judging rule (LAW-1.8), the Owner's to approve. Until then:
// a new section, draw it as a registered block (ADDING-A-BLOCK.md); removed or moved one, lower its count here.
const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const SECTION = /<OpsSection\b/g
const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (e.name === '__tests__' ? [] : files(path.join(d, e.name))) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : [])

// Action areas (actionAreas.json, Brief spec 1a): sections where the Owner acts (approves a card, answers a
// question) are not widgets, and that many of a file's sections are left out of the count.
type ActionArea = { sections: number; who: string; does: string; reads_with: string }
const ACTION_AREAS = areas as Record<string, ActionArea>

export function sectionsOutside(root: string, actions: Record<string, ActionArea> = ACTION_AREAS): Record<string, number> {
  const out: Record<string, number> = {}
  for (const full of files(root)) {
    const rel = path.relative(root, full)
    const n = (fs.readFileSync(full, 'utf8').match(SECTION) ?? []).length - (actions[rel]?.sections ?? 0)
    if (n > 0) out[rel] = n
  }
  return out
}

// Probe hits go to the run's log as one line each, prefixed widget-probe:, for the CI log and the inventory.
const probe = (kind: string, hits: string[]) => { for (const h of hits) process.stderr.write(`widget-probe: ${kind}: ${h}\n`) }

it('records any new widget outside the block registry (probe)', () => {
  const was = baseline as Record<string, number>
  const grew = Object.entries(sectionsOutside(src))
    .filter(([f, n]) => n > (was[f] ?? 0))
    .map(([f, n]) => `${f}: ${was[f] ?? 0} -> ${n} <OpsSection>; draw it as a block in console/ui-blocks.json (src/pages/brief/ADDING-A-BLOCK.md)`)
  probe('outside-grew', grew)
  expect(Array.isArray(grew)).toBe(true)
})

it('records a baseline higher than the code (probe)', () => {
  const now = sectionsOutside(src)
  const stale = Object.entries(baseline as Record<string, number>)
    .filter(([f, n]) => (now[f] ?? 0) < n)
    .map(([f, n]) => `${f}: baseline ${n}, code ${now[f] ?? 0}; lower it in widgetsOutsideRegistry.json`)
  probe('baseline-stale', stale)
  expect(Array.isArray(stale)).toBe(true)
})

// 2026-12-08, 5-approvals (m_01M9BKHXX5): NeedsYouPage and AnswerGroup are where the Owner approves and answers,
// not read-only widgets. An action area is left out of the denominator only if the same thing is readable on a
// registered block (reads_with), so an agent still sees it, and only for as many sections as its file draws.
it('holds every action area to a registered read-only block and to its file', () => {
  const ids = new Set(UI_BLOCKS.map(b => b.id))
  for (const [file, a] of Object.entries(ACTION_AREAS)) {
    expect(ids.has(a.reads_with), `${file}: reads_with ${a.reads_with} is not a registered block`).toBe(true)
    expect(a.who && a.does, `${file}: say who acts there and what they do`).toBeTruthy()
    const drawn = (fs.readFileSync(path.join(src, file), 'utf8').match(SECTION) ?? []).length
    expect(a.sections, `${file}: draws ${drawn} <OpsSection>, the action area claims ${a.sections}`).toBeLessThanOrEqual(drawn)
  }
})

it('leaves an action area out of the count, and only that many sections', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-inventory-'))
  fs.writeFileSync(path.join(dir, 'A.tsx'), '<OpsSection/><OpsSection/><OpsSection/>')
  const one = { sections: 2, who: 'Owner', does: 'x', reads_with: 'needs-owner' }
  expect(sectionsOutside(dir, { 'A.tsx': one })).toEqual({ 'A.tsx': 1 })
  expect(sectionsOutside(dir, {})).toEqual({ 'A.tsx': 3 })
})

// Positive control: the pattern counts a section and not a lookalike.
it('counts <OpsSection> and nothing else', () => {
  expect('<OpsSection title="x">'.match(SECTION)?.length).toBe(1)
  expect('<OpsSectionHeader />'.match(SECTION)).toBeNull()
})
