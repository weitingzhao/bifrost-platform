// 2026-12-07, task m_01M99M6ZPK (widget standard final, bifrost-ui 9ee8e6e docs/VISUAL-LANGUAGE.md, Widgets; the MCP
// line's review m_01M99J160F): contract 1, every block declares its families with S among them; contract 2, no
// stylesheet rule under pages/brief picks one widget. Rules already there sit in widgetCssBaseline.json, which may only
// shrink: a rule fixed must leave it, a new one fails.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, WIDGET_FAMILIES, type RegisteredBlock } from '../blockRegistry'
import BASELINE from './widgetCssBaseline.json'

/** What is wrong with a block's families, or null: declared, known, S among them, no repeats. */
export function familiesFault(b: Pick<RegisteredBlock, 'id' | 'families'>): string | null {
  const f = (b as { families?: unknown }).families
  if (!Array.isArray(f) || f.length === 0) return `${b.id}: no families`
  const unknown = f.filter(x => !(WIDGET_FAMILIES as readonly unknown[]).includes(x))
  if (unknown.length) return `${b.id}: unknown families ${unknown.join(', ')}`
  if (new Set(f).size !== f.length) return `${b.id}: a family twice`
  if (!f.includes('S')) return `${b.id}: no S`
  return null
}

const BRIEF = fileURLToPath(new URL('..', import.meta.url))

function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return n === '__tests__' || n === 'node_modules' ? [] : stylesheets(p)
    return n.endsWith('.css') ? [p] : []
  })
}

/** Every selector of a stylesheet, comments out, at-rule heads (@media …) left out. */
export function selectorsOf(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const m of text.matchAll(/([^{};]+)\{/g)) {
    const head = m[1].trim()
    if (!head || head.startsWith('@')) continue
    for (const s of head.split(',')) if (s.trim()) out.push(s.trim().replace(/\s+/g, ' '))
  }
  return out
}

/** Why a selector picks one widget, or null: it names a registry block id (as a class, an id or a value; a class that
 *  starts with one counts, `.plan-goals-row`), or matches data-block / data-id with a value. */
export function oneWidget(selector: string, ids: readonly string[]): string | null {
  const attr = selector.match(/\[data-(?:block|id)\s*[~|^$*]?=\s*["']?([^\]"']+)/)
  if (attr) return `data attribute with a value (${attr[1]})`
  for (const id of ids) {
    const re = new RegExp(`(^|[^a-z0-9-])${id.replace(/-/g, '\\-')}(?![a-z0-9])`)
    if (re.test(selector)) return `names block ${id}`
  }
  return null
}

export function widgetCssFaults(files: { path: string; css: string }[], ids: readonly string[]): string[] {
  return files.flatMap(f => selectorsOf(f.css).flatMap(s => {
    const why = oneWidget(s, ids)
    return why ? [`${f.path} ${s}`] : []
  }))
}

/** How many times each rule stands (a selector may repeat under @media). */
function countOf(rules: string[]): Record<string, number> {
  const n: Record<string, number> = {}
  for (const r of rules) n[r] = (n[r] ?? 0) + 1
  return n
}

const IDS = UI_BLOCKS.map(b => b.id)
const FILES = stylesheets(BRIEF).sort().map(p => ({ path: relative(BRIEF, p), css: readFileSync(p, 'utf8') }))

describe('widget contract', () => {
  it('every block declares its families, S among them', () => {
    expect(UI_BLOCKS.map(familiesFault).filter(Boolean)).toEqual([])
  })

  it('a block without families, with an unknown family or without S fails', () => {
    expect(familiesFault({ id: 'x' } as RegisteredBlock)).toBe('x: no families')
    expect(familiesFault({ id: 'x', families: ['S', 'XXL'] } as unknown as RegisteredBlock)).toBe('x: unknown families XXL')
    expect(familiesFault({ id: 'x', families: ['M', 'L'] })).toBe('x: no S')
  })

  it('no stylesheet rule picks one widget beyond the baseline, and the baseline holds only rules still there', () => {
    const now = countOf(widgetCssFaults(FILES, IDS))
    const base = BASELINE as Record<string, number>
    const more = Object.entries(now).filter(([r, n]) => n > (base[r] ?? 0)).map(([r]) => r)
    const fewer = Object.entries(base).filter(([r, n]) => n > (now[r] ?? 0)).map(([r]) => r)
    expect(more, 'new rules for one widget: ask the frame instead').toEqual([])
    expect(fewer, 'fixed: lower or remove these in widgetCssBaseline.json').toEqual([])
  })

  it('a rule naming a block or matching data-block with a value fails', () => {
    expect(widgetCssFaults([{ path: 'cards/cards.css', css: '.card[data-block=plan-goals]{}' }], IDS)).toEqual(['cards/cards.css .card[data-block=plan-goals]'])
    expect(widgetCssFaults([{ path: 'x.css', css: '/* plan-goals */ .card[data-size="hero"] .row{}\n@media (max-width: 760px){ .card[data-card="plan-goals"]{} }' }], IDS))
      .toEqual(['x.css .card[data-card="plan-goals"]'])
    expect(widgetCssFaults([{ path: 'x.css', css: '.brief-services-row, .card-head{}' }], IDS)).toEqual([])
  })
})
