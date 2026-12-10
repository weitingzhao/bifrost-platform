import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * m_01M9GDEWAK (2026-12-10): the engine stands apart. It takes in nothing from outside its folder but react and its
 * icons; what it stands on is handed to it at its start (host.ts, page.ts). And it is come into by its two doors alone
 * (m_01M9GKD8HV): index.ts, and agents/index.ts where there is no page.
 */
const SDK = join(__dirname, '..')
const FILES = readdirSync(SDK, { recursive: true, encoding: 'utf8' }).filter(f => /\.(tsx?|mjs|css)$/.test(f) && !/^__tests__|node_modules/.test(f))
const LENT = /^(node:.*|vite|(react|react-dom|lucide-react)(\/.*)?)$/
/** Every file or package a file takes in: import, export from, import(), require, vite's glob, @import, url(). */
const takesIn = (code: string): string[] => [...code.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:\bfrom|\bimport|\brequire|@import|import\.meta\.glob(?:<[^>]*>)?)\s*\(?\s*\[?\s*(['"`])([^'"`]+)\1|\burl\(\s*['"]?([^'")]+)/g)].map(m => (m[2] ?? m[3])!)

describe('the engine', () => {
  it.each(FILES)('%s takes in nothing from outside its folder', f => {
    const depth = f.split('/').length - 1
    const out = takesIn(readFileSync(join(SDK, f), 'utf8')).filter(x => !/^(#|data:)/.test(x) && !LENT.test(x) && !(x.startsWith('./') || (x.startsWith('../') && x.match(/\.\.\//g)!.length <= depth)))
    expect(out).toEqual([])
  })
  it('would be found taking one in, however it is written', () => {
    expect(takesIn("import { a } from '../pages/x'\nexport * from \"@/api/y\"\nconst z = await import(`../z`)\nimport '@bifrost/ui/style.css'\nimport.meta.glob<{ d: 1 }>('../w/*.ts')")).toEqual(['../pages/x', '@/api/y', '../z', '@bifrost/ui/style.css', '../w/*.ts'])
    expect(takesIn("@import '../a.css'; b { background: url(../c.png) }")).toEqual(['../a.css', '../c.png'])
  })
})

/** The classes a file's markup wears, as far as they are written out in it. */
const worn = (code: string): string[] => [...code.matchAll(/className=(?:"([^"]*)"|\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\})/g)].flatMap(m => (m[1] != null ? [m[1]] : [...m[2]!.matchAll(/'([^']*)'|`([^`]*)`/g)].map(x => x[1] ?? x[2]!))).flatMap(x => x.replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)).filter(Boolean)
describe('its looks', () => {
  // The sample showed it (2026-12-10): a class of the Console's does nothing where there is no Console.
  it('it wears no class but those of its own styles', () => {
    const own = new Set(FILES.filter(f => f.endsWith('.css')).flatMap(f => [...readFileSync(join(SDK, f), 'utf8').matchAll(/\.([a-z][\w-]*)/gi)].map(m => m[1])))
    const all = FILES.filter(f => f.endsWith('.tsx')).flatMap(f => worn(readFileSync(join(SDK, f), 'utf8')).map(c => [f, c] as const))
    expect(all.length).toBeGreaterThan(100)
    expect(all.filter(([, c]) => !own.has(c))).toEqual([])
    expect(worn("<i className=\"a b\" /><i className={x ? 'c' : `d ${y} e`} />")).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
})

/** What of the engine a file outside it takes in, but by a door. */
const past = (file: string, code: string): string[] => takesIn(code).filter(x => x.startsWith('.') || x.startsWith('@/')).map(x => (x.startsWith('@/') ? join(dirname(SDK), x.slice(2)) : resolve(dirname(file), x)))
  .filter(x => x.startsWith(`${SDK}/`)).map(x => x.slice(SDK.length + 1)).filter(x => !/^(agents\/)?index(\.ts)?$/.test(x))
/** The files of the system round it: all that lies beside its folder. */
const HOUSE = join(SDK, ...(basename(dirname(SDK)) === 'src' ? ['..', '..'] : ['..']))
const ROUND = readdirSync(HOUSE, { withFileTypes: true }).filter(d => !/^(node_modules|dist|public|\.)/.test(d.name)).flatMap(d => (d.isDirectory() ? readdirSync(join(HOUSE, d.name), { recursive: true, encoding: 'utf8' }).map(f => join(HOUSE, d.name, f)) : [join(HOUSE, d.name)])).filter(f => /\.(tsx?|mts|mjs)$/.test(f) && !f.startsWith(`${SDK}/`))

describe('its doors', () => {
  it('no file outside takes in anything else of it', () => {
    expect(ROUND.length).toBeGreaterThan(0)
    expect(ROUND.flatMap(f => past(f, readFileSync(f, 'utf8')).map(x => `${f.slice(HOUSE.length + 1)}: sdk/${x}`))).toEqual([])
  })
  it('one that did would be found', () => {
    const at = join(SDK, '..', 'pages', 'a.ts')
    expect(past(at, "import { x } from '../sdk/scope'\nimport '../sdk'\nimport { y } from '../sdk/agents/index'\nconst z = import('@/sdk/agents/calls')")).toEqual(['scope', 'agents/calls'])
  })
  it('the agents’ has no page in it: nothing it reaches takes in react or a style', () => {
    const seen = new Set<string>(), todo = [join(SDK, 'agents/index.ts')], out: string[] = []
    for (let f; (f = todo.pop());) {
      if (seen.has(f)) continue
      seen.add(f)
      const code = readFileSync(f, 'utf8').replace(/^(?:import|export) type [^\n]*$/gm, '')
      for (const x of takesIn(code)) {
        if (!x.startsWith('.')) { if (/^(react|lucide)/.test(x)) out.push(`${f.slice(SDK.length + 1)}: ${x}`); continue }
        const at = resolve(dirname(f), x)
        if (/\.css$/.test(x)) out.push(`${f.slice(SDK.length + 1)}: ${x}`)
        else { const real = [at, `${at}.ts`, `${at}.tsx`].find(y => { try { readFileSync(y); return true } catch { return false } }); if (real?.endsWith('.tsx')) out.push(real); else if (real) todo.push(real) }
      }
    }
    expect(seen.size).toBeGreaterThan(10)
    expect(out).toEqual([])
  })
})
