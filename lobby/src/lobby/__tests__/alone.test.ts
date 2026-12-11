import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

/*
 * The Lobby and the Console are two applications (sdk-audit m_01M9H1VK8D; order.md, row 4): no file of either takes in
 * one of the other's. This folder is the Lobby's and console/ the Console's, so a file of either may name one outside
 * its folder only where it is bifrost-ui's, which is beside the repository.
 */
const LOBBY = fileURLToPath(new URL('../../../', import.meta.url)), CONSOLE = resolve(LOBBY, '../console')
const all = (dir: string): string[] => readdirSync(dir).flatMap(x => { const p = join(dir, x); return ['node_modules', 'dist', '__tests__', 'test'].includes(x) ? [] : statSync(p).isDirectory() ? all(p) : [p] })
/** What a file names that is not in its application's folder. */
const outside = (root: string) => all(root).filter(f => /\.(?:m?tsx?|css|json|html)$/.test(f) && !/package-lock|\.test\./.test(f)).flatMap(f =>
  [...readFileSync(f, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|@import\s+|@source\s+|import\.meta\.glob(?:<[^(]*>)?\(\s*|new URL\(|"file:)['"]?(\.{1,2}\/[^'"\n]+)['"]/g)].map(([, said]) => relative(root, resolve(dirname(f), said))).filter(to => to.startsWith('..')).map(to => `${relative(root, f)} takes in ${to}`))

it('the Lobby takes in no file but its own and bifrost-ui', () => {
  expect(all(LOBBY).length).toBeGreaterThan(250)
  expect(outside(LOBBY).filter(x => !/ takes in \.\.\/\.\.\/bifrost-ui(\/|$)/.test(x))).toEqual([])
})
it('the Console takes in none of the Lobby', () => { expect(outside(CONSOLE).filter(x => / takes in \.\.\/lobby(\/|$)/.test(x))).toEqual([]) })
// m_01M9HKPEEY (2026-12-10): a script of the Console's walked the Lobby's files by a path it joined.
it('neither names a path to the other’s files', () => {
  const named = (root: string, other: string) => all(root).filter(f => /\.(?:m?tsx?|mjs|sh)$|package\.json$/.test(f) && !/\.test\./.test(f) && new RegExp(`['"\`/ ]\\.\\./${other}/`).test(readFileSync(f, 'utf8'))).map(f => relative(root, f))
  expect([named(CONSOLE, 'lobby'), named(LOBBY, 'console')]).toEqual([[], []])
})
