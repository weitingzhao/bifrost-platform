// 2026-12-07, task m_01M99M6ZPK (widget standard final, bifrost-ui 9ee8e6e docs/VISUAL-LANGUAGE.md, Widgets; the MCP
// line's review m_01M99J160F): contract 1, every block declares its families with S among them; contract 2, no
// stylesheet rule under pages/brief picks one widget. Rules already there sit in widgetCssBaseline.json, which may only
// shrink: a rule fixed must leave it, a new one fails. Contracts 6 and 7, every family a block declares opens by
// b=<id>@<family>: those not drawn yet are listed in NOT_OPEN_YET, which may only shrink.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, UI_PRESETS, WIDGET_FAMILIES, type RegisteredBlock } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { CONCLUSION_FORMAT } from '../conclusionFormat'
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

/** The addresses that open a block alone in each family it declares (contract 6 and 7): b=<id>@<family>, with a line
 *  for a block its registry url opens with one. */
export function familyAddresses(b: Pick<RegisteredBlock, 'id' | 'families' | 'url' | 'params'>): { family: string; address: string }[] {
  const line = /[?&]line=/.test(b.url) || b.params?.line === 'required' ? '&line=10-cockpit' : ''
  return b.families.map(f => ({ family: f, address: `#brief?b=${b.id}@${f}${line}` }))
}

// The families a block declares that its address does not open yet, each counted ignored: the six CI sections and the
// three plan sections drawn inside a page (opened as that page with part=) have no S face (ui-console 8710a5331). Their
// S faces are the CI line's (8-5-ci-brief) and the plan line's (10-cockpit) to draw. May only shrink: a face drawn
// must leave the list (the test says "opens now"), a new one fails.
const NOT_OPEN_YET = ['ci-glance@S', 'ci-worse@S', 'ci-pipelines@S', 'ci-trend@S', 'ci-flow@S', 'ci-failed-steps@S', 'plan-goal@S', 'plan-candidates@S', 'plan-changed@S']

/** What is wrong with a line's conclusion against the conclusion format v1 (ADDING-A-BLOCK.md), or null: an S tile and
 *  a hero (L or XL), and a summary that says each of its parts, its card a hero. */
export function conclusionFault(b: Pick<RegisteredBlock, 'id' | 'families' | 'summary'>): string | null {
  if (!b.families.includes('S') || !(b.families.includes('L') || b.families.includes('XL'))) return `${b.id}: needs S and L or XL`
  const s = b.summary
  if (!s) return `${b.id}: no summary`
  const empty = (['main', 'say', 'state', 'exceptions', 'chart'] as const).filter(k => !s[k]?.trim())
  if (empty.length) return `${b.id}: summary says no ${empty.join(', ')}`
  if (s.size !== 'hero') return `${b.id}: its card is ${s.size}, not hero`
  return null
}

// A conclusion of a page, not of a line (the owed list across lines): the format does not apply.
const PAGE_CONCLUSIONS = ['owed-conclusion']
// Line conclusions that do not draw the Interface line yet; each line adds its own to CONCLUSION_FORMAT when it does.
// May only shrink.
// One id a line (as CONCLUSION_FORMAT): two lines taking theirs out at once do not collide.
const NOT_FORMAT_YET: string[] = []
const LINE_CONCLUSIONS = UI_BLOCKS.filter(b => b.id.endsWith('-conclusion') && !PAGE_CONCLUSIONS.includes(b.id))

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
  // A summary page draws every block it lists: one the address drops is a widget its page never shows, and the page
  // says only "1 part of the address not understood" (Owner 2026-12-08: line-capabilities was on Foundation's list and
  // nowhere on its page).
  it('every preset draws each block it lists', () => {
    const dropped = UI_PRESETS.map(p => ({ id: p.id, spec: parseBriefHash(`#brief?preset=${p.id}`) })).filter(x => x.spec.ignored > 0).map(x => `${x.id}: ${x.spec.ignored} dropped`)
    expect(dropped).toEqual([])
  })
  it('every block declares its families, S among them', () => {
    expect(UI_BLOCKS.map(familiesFault).filter(Boolean)).toEqual([])
  })

  // 2026-12-07, the widget shell line's check after the widget frame (d08d5a175): a declared family is a promise that
  // b=<id>@<family> draws the block in it; one the address counts ignored is a family declared and not drawn.
  it('every family a block declares opens by its address, but the ones not open yet', () => {
    const notOpen = UI_BLOCKS.filter(b => b.kind === 'block').flatMap(b => familyAddresses(b).filter(a => parseBriefHash(a.address).ignored > 0).map(a => `${b.id}@${a.family}`))
    expect(notOpen.filter(x => !NOT_OPEN_YET.includes(x)), 'declared and not drawn: draw it, or take the family out').toEqual([])
    expect(NOT_OPEN_YET.filter(x => !notOpen.includes(x)), 'opens now: take it out of NOT_OPEN_YET').toEqual([])
  })

  it('the address of a family opens one block in it, a line given where the block needs one', () => {
    expect(familyAddresses({ id: 'line-plan', families: ['S', 'XL'], url: '#brief?b=line-plan&line=<line>' })).toEqual([
      { family: 'S', address: '#brief?b=line-plan@S&line=10-cockpit' }, { family: 'XL', address: '#brief?b=line-plan@XL&line=10-cockpit' }])
    expect(parseBriefHash('#brief?b=plan-changed@S').ignored).toBe(1)
  })

  // 2026-12-08, SDK capability alignment (owner_said 2f575735): every line's conclusion in one format.
  it('every line\'s conclusion keeps the conclusion format, and draws the Interface line or is listed as not yet', () => {
    expect(LINE_CONCLUSIONS.map(conclusionFault).filter(Boolean)).toEqual([])
    const ids = LINE_CONCLUSIONS.map(b => b.id)
    expect(ids.filter(id => !CONCLUSION_FORMAT.includes(id) && !NOT_FORMAT_YET.includes(id)), 'a new conclusion: draw the Interface line and add it to CONCLUSION_FORMAT').toEqual([])
    expect(NOT_FORMAT_YET.filter(id => CONCLUSION_FORMAT.includes(id) || !ids.includes(id)), 'drawn now or gone: take it out of NOT_FORMAT_YET').toEqual([])
    expect(CONCLUSION_FORMAT.filter(id => !ids.includes(id)), 'CONCLUSION_FORMAT names no such conclusion').toEqual([])
  })

  it('a conclusion without a hero, a summary part or a hero card fails', () => {
    const sum = { main: 'n', say: 's', state: 'clear', exceptions: 'e', chart: 'none', reads: [], size: 'hero' as const }
    expect(conclusionFault({ id: 'x-conclusion', families: ['S', 'M'], summary: sum })).toBe('x-conclusion: needs S and L or XL')
    expect(conclusionFault({ id: 'x-conclusion', families: ['S', 'XL'] })).toBe('x-conclusion: no summary')
    expect(conclusionFault({ id: 'x-conclusion', families: ['S', 'L'], summary: { ...sum, say: ' ' } })).toBe('x-conclusion: summary says no say')
    expect(conclusionFault({ id: 'x-conclusion', families: ['S', 'L'], summary: { ...sum, size: 'm' } })).toBe('x-conclusion: its card is m, not hero')
    expect(conclusionFault({ id: 'x-conclusion', families: ['S', 'L'], summary: sum })).toBeNull()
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
