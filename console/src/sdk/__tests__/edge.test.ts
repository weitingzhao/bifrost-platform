import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/*
 * m_01M9GDEWAK (2026-12-10): the engine stands apart. It takes in nothing from outside its folder but react and its
 * icons; what it stands on is handed to it at its start (host.ts, page.ts).
 */
const SDK = join(__dirname, '..')
const FILES = readdirSync(SDK, { recursive: true, encoding: 'utf8' }).filter(f => /\.(tsx?|mjs|css)$/.test(f) && !f.startsWith('__tests__'))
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
