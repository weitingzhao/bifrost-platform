import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COLOURS, type Theme, wrongWith } from 'bifrost-sdk'
import { THEMES } from '../themes'
import { type Look, coloursOf } from '../tokens'
import tron from '../tron.theme'

/* A look's colours are bifrost-ui's, so the menu cannot judge them; they are judged here, as the page would have them. */

const SRC = path.resolve(__dirname, '../../../..')
const css = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const SHEETS = [path.join(SRC, 'pages/brief/brief.css'), path.join(process.env.BIFROST_UI_DIR ?? path.resolve(SRC, '../../../bifrost-ui'), 'src/styles/ops-look.css')].map(css)
/** A token in one look: the last word of the sheets on it, the more exact rule over the less. */
function token(name: string, { mode, style }: Look): string {
  let best: { n: number; v: string } | undefined
  for (const t of SHEETS) for (const m of t.matchAll(/(:root[^{}]*)\{([^{}]*)\}/g)) {
    const at = m[1]!.trim(), v = new RegExp(`(?:^|[;\\s])${name}:\\s*([^;]+)`).exec(m[2]!)?.[1]?.trim()
    if (!v || /[ ,]/.test(at)) continue
    const asks = [...at.matchAll(/\[data-([\w-]+)(?:='(\w+)')?\]/g)]
    if (!asks.every(a => (a[1] === 'ops-theme' ? !a[2] || a[2] === mode : a[1] === 'ops-style' ? !a[2] || a[2] === style : false))) continue
    if (!best || asks.length >= best.n) best = { n: asks.length, v }
  }
  return best?.v ?? `${name} is said nowhere`
}

describe('the Console’s four looks', () => {
  const looks = THEMES.filter((t): t is Look => !!t.own)
  it('are four files', () => { expect(looks.map(t => `${t.mode} ${t.style}`).sort()).toEqual(['dark gradient', 'dark grayscale', 'light gradient', 'light grayscale']) })
  it.each(looks.map(t => [t.name, t] as const))('%s can be read', (_, t) => {
    const colours = Object.fromEntries(COLOURS.map(k => [k, token(/var\((--[\w-]+)\)/.exec(t.colours[k])![1]!, t)])) as Theme['colours']
    expect(wrongWith({ ...t, own: undefined, colours } as unknown as Theme)).toEqual([])
  })
})
describe('every other theme', () => {
  it.each(THEMES.filter(t => !t.own).map(t => [t.name, t] as const))('%s can be read', (_, t) => { expect(wrongWith(t)).toEqual([]) })
})

// A theme says its colours as CSS custom properties, the tokens it defines (sdk-audit m_01M9KPTFYD, code-health colours).
describe('a theme’s colours said as custom properties', () => {
  it('are read as the roles they name, every one of them', () => {
    expect(Object.keys(tron.colours).sort()).toEqual(Object.keys(THEMES.find(t => t.own)!.colours).sort())
    expect(tron.colours.ground).toMatch(/^#[0-9a-f]{6}$/)
  })
  it('say which role is not said, and which name is none', () => {
    expect(() => coloursOf('--ground: #000;\n--glow: #fff;')).toThrow(/--panel not said.*--glow is no role/)
  })
})
