import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lobbyAddress } from '@/lib/lobby'
import { elsewhere } from '../where'

/*
 * The Lobby and the Console are two applications (sdk-audit m_01M9H1VK8D, sign 3): no file of either takes in one of
 * the other's. A file is the Lobby's, the Console's, or neither's: what both may take in, and what takes in neither.
 */
const LOBBY = /^src\/(?:pages\/brief\/|lobby\/|api\/(?:brief\w+|readAges)\.ts$)/
/** Neither's: the platform's API, signing in, the plain parts, and the models of one reading both read. */
const NEITHERS = [
  /^src\/(?:api|hooks|lib|pwa|styles|components\/ui)\//,
  /^src\/components\/(?:UserMenu\.tsx|layout\/consoleLayoutV0Model\.ts|lineage\/lineagePalette\.ts)$/,
  /^src\/domains\/(?:delivery\/api\/deliveryTypes|foundation\/(?:backup\/types|bus\/busNerve|catalog\/api\/domainStatus|runtime-health\/(?:health|readValues))|plan\/readings\/runtimeWork)\.ts$/,
  /^src\/pages\/shell\/(?:ci\/(?:approvalReadingsModel|durationText)|infrastructure\/computeReadingsModel)\.ts$/,
]
const ofConsole = (f: string) => f.startsWith('src/') && !LOBBY.test(f) && !NEITHERS.some(r => r.test(f))

const all = (dir: string): string[] => readdirSync(dir).flatMap(x => { const p = `${dir}/${x}`; return statSync(p).isDirectory() ? (x === '__tests__' || x === 'test' ? [] : all(p)) : [p] })
const FILES = all('src').filter(f => /\.(?:tsx?|css)$/.test(f) && !/\.test\.|\.d\.ts$/.test(f))
/** The files one file takes in, types as well. */
function taken(f: string): string[] {
  return [...readFileSync(f, 'utf8').matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|@import\s+|import\.meta\.glob(?:<[^(]*>)?\(\s*)['"]([^'"\n]+)['"]/g)].flatMap(([, said]) => {
    const at = said.startsWith('@/') ? join('src', said.slice(2)) : said.startsWith('.') ? normalize(join(dirname(f), said)) : null
    const full = at && [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`, `${at}/index.tsx`].find(x => existsSync(x) && statSync(x).isFile())
    return full ? [full] : at ? [at] : []
  })
}
const pairs = (from: (f: string) => boolean, to: (f: string) => boolean) => FILES.filter(from).flatMap(f => taken(f).filter(to).map(t => `${f} takes in ${t}`))
const isLobby = (f: string) => LOBBY.test(f)

describe('the Lobby and the Console, two applications', () => {
  it('finds the files of both', () => {
    expect(FILES.filter(isLobby).length).toBeGreaterThan(100)
    expect(FILES.filter(ofConsole).length).toBeGreaterThan(300)
  })
  it('the Console takes in nothing of the Lobby', () => { expect(pairs(ofConsole, isLobby)).toEqual([]) })
  it('the Lobby takes in nothing of the Console', () => { expect(pairs(isLobby, ofConsole)).toEqual([]) })
  it('what both take in takes in nothing of the Lobby', () => { expect(pairs(f => !isLobby(f) && !ofConsole(f), isLobby)).toEqual([]) })
  it('what the Lobby is built of, as far as it reaches, has nothing of the Console', () => {
    const seen = new Set(['src/lobby/main.tsx']), next = [...seen]
    for (let f = next.pop(); f; f = next.pop()) if (existsSync(f) && /\.(?:tsx?|css)$/.test(f)) for (const t of taken(f)) if (!seen.has(t)) { seen.add(t); next.push(t) }
    expect(seen.size).toBeGreaterThan(150)
    expect([...seen].filter(ofConsole)).toEqual([])
  })
})

describe('an address of either, opened at the other', () => {
  const at = (pathname: string, search = '') => ({ pathname, search })
  it('leads from the Console to the same page of the Lobby', () => {
    expect(lobbyAddress('#brief?preset=ci&by=ci-chief', at('/', '?r=1'))).toBe('/lobby/?r=1#brief?preset=ci&by=ci-chief')
    expect(lobbyAddress('brief', at('/'))).toBe('/lobby/#brief')
    expect(['#you', '', '#briefing'].map(h => lobbyAddress(h, at('/')))).toEqual([null, null, null])
  })
  it('never goes round: what one sends on, the other keeps', () => {
    for (const h of ['#brief', '#brief?lead=now', '#you', '#delivery/runs?x=1']) expect(lobbyAddress(h, at('/')) != null).toBe(elsewhere(h) == null)
    expect(lobbyAddress('#brief', at('/lobby/'))).toBeNull()
  })
})
