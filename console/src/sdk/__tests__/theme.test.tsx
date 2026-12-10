import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COLOURS, ROLES, type Theme, rolesOf, styleOf, wrongWith } from '../theme'
import { chooseTheme, followRest, startThemes } from '../themes'

/* m_01M9GDEWAKNG6F95WHNS5HQ33T: one list of roles; a theme is one file, checked before it goes on. */

const good: Theme = { id: 'forest', name: 'Forest', mode: 'dark', colours: { ground: '#0a1410', panel: '#12201a', text: '#e6f2ea', accent: '#5fd39a', good: '#5fd39a', warn: '#e8c15a', bad: '#ff7d6b' } }
const but = (c: Partial<Theme['colours']>, t: Partial<Theme> = {}): Theme => ({ ...good, ...t, colours: { ...good.colours, ...c } })
const sheet = () => document.getElementById('sdk-theme')?.textContent ?? ''

describe('a theme', () => {
  it('is whole, and the rest is worked out of its seven colours', () => {
    expect(wrongWith(good)).toEqual([])
    expect(Object.keys(rolesOf(good)).sort()).toEqual([...ROLES].sort())
    for (const r of ROLES) expect(styleOf(good)).toContain(`--th-${r}:`)
    expect(rolesOf({ ...good, more: { corner: '0' } }).corner).toBe('0')
  })
  it('that cannot be read on its ground is refused, and says why', () => {
    expect(wrongWith(but({ text: '#3a4a40' })).join('; ')).toMatch(/text on its ground reads at \d\.\d to 1, and 4\.5 is asked/)
    expect(wrongWith(but({ panel: '#e6f2ea' })).join('; ')).toMatch(/text on its panel/)
  })
  it('whose good and bad a colour-blind reader cannot tell apart is refused', () => {
    expect(wrongWith(but({ good: '#8a9a4a', bad: '#c08a4a' })).join('; ')).toMatch(/good and bad look the same to a reader who sees no (red|green)/)
  })
  it('that lacks a part is refused, and says which', () => {
    const { bad: _, ...six } = good.colours
    expect(wrongWith({ ...good, colours: six as Theme['colours'] })).toEqual(['it has no colour for bad'])
    expect(wrongWith(but({ accent: 'green' }))).toEqual(['accent is not a colour written #rrggbb'])
    expect(wrongWith(but({}, { name: '', id: 'Two words' }))).toEqual(['it has no id', 'it has no name'])
    expect(wrongWith(but({}, { more: { hue: '1' } as Theme['more'] }))).toEqual(['there is no role called hue'])
  })
})

describe('the themes', () => {
  afterEach(() => document.getElementById('sdk-theme')?.remove())
  const dark = but({ ground: 'var(--background)' }, { id: 'dark', own: true }), light = but({ ground: 'var(--card)' }, { id: 'light', own: true })
  const tron = but({}, { id: 'tron' }), bad = but({ text: '#3a4a40' }, { id: 'mud', name: 'Mud' })

  it('the one kept is on, one chosen is kept, one that fails is not loaded', () => {
    const kept: string[] = []
    startThemes([dark, tron, bad, { ...tron, name: 'Again' }], { kept: () => 'mud', keep: t => kept.push(t.id), rest: () => 'dark' })
    expect(sheet()).toContain('var(--background)')
    chooseTheme('mud'); expect(kept).toEqual([])
    chooseTheme('tron'); expect(kept).toEqual(['tron'])
  })
  it('the page follows the look chosen elsewhere, unless it wears one of its own', () => {
    let rest = 'dark'
    startThemes([dark, light, tron], { kept: () => 'dark', keep: () => undefined, rest: () => rest })
    rest = 'light'; followRest(); expect(sheet()).toContain('var(--card)')
    chooseTheme('tron'); rest = 'dark'; followRest()
    // No page that wears it is open: the rest of the Console's pages keep their look.
    expect(sheet()).toContain('var(--background)')
  })
})

/** What the engine and the widgets are drawn in: roles, and no colour of their own. */
describe('a style asks for a role, never for a colour', () => {
  const src = path.resolve(__dirname, '..'), brief = path.resolve(src, '../pages/brief')
  // The widgets of the system it lies in, where it lies in one.
  const files = [src, path.join(brief, 'widgets')].filter(d => existsSync(d)).flatMap(d => readdirSync(d).filter(f => /\.(css|tsx?)$/.test(f)).map(f => path.join(d, f))).concat([path.join(brief, 'topBar.css')].filter(f => existsSync(f)))
  const NAMED = /(?:color|background|fill|stroke|border(?:-\w+)*|outline|shadow|flood-color|stop-color)\s*[:=]\s*[^;]*\b(white|black|red|green|blue|yellow|orange|gr[ae]y|silver|gold|purple|pink|cyan|teal|navy)\b/i
  it.each(files.filter(f => !/[\\/](theme|themes)\.ts$/.test(f)))('%s', f => {
    const t = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '')
    // What a mask lets through is no colour.
    const drawn = t.replace(/(?:-webkit-)?mask(?:-image)?:[^;}]*/g, '').replace(/url\("data:[^"]*"\)/g, '')
    const bare = f.endsWith('.css') ? drawn : drawn.match(/(?:style=\{\{[^}]*\}\}|(?:fill|stroke|color|stopColor)=(?:"[^"]*"|\{[^}]*\}))/g)?.join('\n') ?? ''
    expect(bare.match(/#[0-9a-f]{3,8}\b(?![^{}]*\{)|\b(?:rgba?|hsla?|oklch|oklab)\([^)]*\)/gi) ?? [], 'a colour').toEqual([])
    for (const line of bare.split('\n')) expect(NAMED.exec(line)?.[0] ?? null, 'a colour by its name').toBeNull()
    const asked = [...new Set([...drawn.matchAll(/var\((--[a-z][\w-]*)/g)].map(m => m[1]!))].filter(v => !v.startsWith('--th-'))
    // A length or a place, not a colour; and an agent's own mark.
    const own = new Set([...drawn.matchAll(/(--[a-z][\w-]*)['"]?\s*[:\]]/g)].map(m => m[1]!))
    expect(asked.filter(v => !own.has(v) && !['--gap', '--font-mono', '--agent-claude', '--agent-codex', '--tb-light', '--tb-glow', '--x', '--tabs'].includes(v))).toEqual([])
    for (const m of drawn.matchAll(/var\(--th-([a-z]+)/g)) expect(ROLES as readonly string[]).toContain(m[1])
  })
  it('and there are seven colours', () => { expect(COLOURS).toHaveLength(7) })
})
