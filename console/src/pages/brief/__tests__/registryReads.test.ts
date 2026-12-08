// 2026-12-07, widget contract 4 (bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets; the MCP line's review m_01M99J160F,
// part 2 item 2): a block's registered reads are what its code reads, never a path copied by hand. Found then:
// ci-needs-owner said /api/v1/approvals/requests while ownerBlocks.ts reads /api/v1/approvals?status=pending, and
// ci-issues said /api/v1/artifacts?kind=brief while briefNotes.ts reads /api/v1/agentrt/artifacts.
//
// Each #brief block's address is opened through the text face (briefTextFromPlatform, what get_brief runs) with a
// platform that records every path and answers nothing. A registered read must be among them: its path, and for an
// evaluation reading each of its name= values. A read the text face does not make for that address but the page does
// sits in registryReadsBaseline.json, which may only shrink (each is a place where the page and the text face read
// apart: review item 1). A block drawn outside #brief (a scene) is held to paths its code names as a literal.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { briefTextFromPlatform } from '../briefText'
import BASELINE from './registryReadsBaseline.json'

/** A path and the reading names it asks for (name=a,b), the <line> placeholder filled the way the test fills it. */
export function splitRead(read: string): { path: string; names: string[] } {
  const [path, query = ''] = read.replace(/<line>/g, LINE).split('?')
  const names = new URLSearchParams(query).getAll('name').flatMap(n => n.split(',')).filter(Boolean)
  return { path: path.replace(/\/$/, ''), names }
}

const LINE = 'x-line'

/** Every path the text face asks the platform for when it opens this address. */
async function requested(url: string): Promise<string[]> {
  const seen: string[] = []
  const no = (p: string) => {
    seen.push(p)
    return Promise.reject(new Error('HTTP 503'))
  }
  await briefTextFromPlatform(parseBriefHash(url.replace(/<line>/g, LINE)), no, 0, no)
  return [...new Set(seen)]
}

/** The registered reads of a block its code does not make: why each, keyed "<id> <read>". */
export function readFaults(id: string, reads: readonly string[], asked: readonly string[]): string[] {
  const got = asked.map(splitRead)
  const paths = new Set(got.map(g => g.path))
  const names = new Set(got.flatMap(g => g.names))
  return reads.flatMap(r => {
    const { path, names: want } = splitRead(r)
    if (!paths.has(path)) return [`${id} ${r}`]
    const missing = want.filter(n => !names.has(n))
    return missing.length ? [`${id} ${r} (names ${missing.join(', ')})`] : []
  })
}

const SRC = fileURLToPath(new URL('../../..', import.meta.url))

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) return n === '__tests__' || n === 'node_modules' ? [] : sources(p)
    return /\.tsx?$/.test(n) ? [p] : []
  })
}

/** Every /api/v1 path the code names as a literal (the start of a string or template), tests left out. */
const LITERALS = new Set(sources(SRC).flatMap(p => [...readFileSync(p, 'utf8').matchAll(/['`"](\/api\/v1\/[A-Za-z0-9_/.-]*)/g)].map(m => m[1].replace(/\/$/, ''))))

describe('the registry says what the code reads (widget contract 4)', () => {
  it('a #brief block reads what it registers, beyond the baseline; the baseline holds only faults still there', async () => {
    const now: string[] = []
    for (const b of UI_BLOCKS.filter(b => b.url.startsWith('#brief'))) now.push(...readFaults(b.id, b.reads, await requested(b.url)))
    const base = new Set(BASELINE as string[])
    expect(now.filter(f => !base.has(f)), 'registered reads the code does not make: write what the code reads').toEqual([])
    expect([...base].filter(f => !now.includes(f)), 'fixed: remove these from registryReadsBaseline.json').toEqual([])
  })

  it('a block drawn outside #brief registers only paths its code names', () => {
    const faults = UI_BLOCKS.filter(b => !b.url.startsWith('#brief')).flatMap(b =>
      b.reads.map(splitRead).filter(r => !LITERALS.has(r.path.replace(`/${LINE}`, ''))).map(r => `${b.id} ${r.path}`))
    expect(faults).toEqual([])
  })

  it('catches a copied path and a reading name the code does not ask for', () => {
    const asked = ['/api/v1/approvals?status=pending', '/api/v1/readings/evaluation?days=7&name=ci_failures%2Cci_queue_p50_seconds&compare=1']
    expect(readFaults('x', ['/api/v1/approvals', '/api/v1/readings/evaluation?name=ci_failures'], asked)).toEqual([])
    expect(readFaults('x', ['/api/v1/approvals/requests'], asked)).toEqual(['x /api/v1/approvals/requests'])
    expect(readFaults('x', ['/api/v1/readings/evaluation?name=ci_runs'], asked)).toEqual(['x /api/v1/readings/evaluation?name=ci_runs (names ci_runs)'])
    expect(readFaults('x', ['/api/v1/agentrt/ledger/lines/<line>'], [`/api/v1/agentrt/ledger/lines/${LINE}?days=7`])).toEqual([])
  })
})
