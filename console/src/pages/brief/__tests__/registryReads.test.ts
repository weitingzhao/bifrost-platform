// 2026-12-07, widget contract 4 (bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets; the MCP line's review m_01M99J160F,
// part 2 item 2): a block's registered reads are generated from what its code reads, never copied by hand. Found
// then: ci-needs-owner said /api/v1/approvals/requests while ownerBlocks.ts reads /api/v1/approvals?status=pending,
// and ci-issues said /api/v1/artifacts?kind=brief while briefNotes.ts reads /api/v1/agentrt/artifacts.
//
// Each block is opened alone, at every address that opens it (#brief?b=<id>@<family> for each family it declares,
// contract 7; b=<id> and b=<id>@s), through the text face
// (briefTextFromPlatform, what get_brief runs), with a platform that records every path and answers nothing. Every
// path it asked for (an evaluation reading as one ?name= each; the line as <line>) must be registered. A read the
// code makes only after another answered (unreleased per repository after released, a line's tasks once the roster
// names its session) is not asked of a platform that answers nothing: the registry may keep it when the code names
// its path as a literal, and nothing else. To write them: WRITE_READS=1 npx vitest run
// src/pages/brief/__tests__/registryReads.test.ts.
// A summary's reads sit within its block's. A block drawn outside #brief (a scene) is held to paths its code names
// as a literal.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, type RegisteredBlock } from '../blockRegistry'
import { parseBriefHash } from '../briefSpec'
import { briefTextFromPlatform } from '../briefText'

const LINE = 'x-line'

/** A requested path in the registry's form: query left out but for an evaluation reading's names, one entry each. */
export function registryForm(path: string): string[] {
  const [p, query = ''] = path.split('?')
  const bare = p.replace(/\/$/, '').replace(`/${LINE}`, '/<line>')
  if (bare === '/health') return []
  if (bare !== '/api/v1/readings/evaluation') return [bare]
  const names = new URLSearchParams(query).getAll('name').flatMap(n => n.split(',')).filter(Boolean)
  return names.length ? names.map(n => `${bare}?name=${n}`) : [bare]
}

/** The addresses that may open a block alone: one per family it declares, its full form and its card. */
export function aloneAddresses(b: Pick<RegisteredBlock, 'id' | 'url' | 'families'>): string[] {
  const line = b.url.includes('<line>') ? `&line=${LINE}` : ''
  return [...b.families.map(f => `@${f}`), '', '@s'].map(at => `#brief?b=${b.id}${at}${line}`)
}

/** Sections opened only with their page's part= (contract 7 not there yet for them): the test reads nothing for them,
 *  and fails when one opens alone, so the list only shrinks. */
const NOT_ALONE = ['ci-glance', 'ci-worse', 'ci-pipelines', 'ci-trend', 'ci-flow', 'ci-failed-steps', 'plan-goal', 'plan-candidates', 'plan-changed']

/** What opening the block alone asks the platform for, in the registry's form, sorted; null when no address opens it. */
async function readsOf(b: RegisteredBlock): Promise<string[] | null> {
  const out = new Set<string>()
  let opened = false
  for (const address of aloneAddresses(b)) {
    const spec = parseBriefHash(address)
    if (spec.ignored || (spec.blocks.length === 0 && !spec.cards?.length)) continue
    opened = true
    const no = (p: string) => {
      for (const r of registryForm(p)) out.add(r)
      return Promise.reject(new Error('HTTP 503'))
    }
    await briefTextFromPlatform(spec, no, 0, no)
  }
  return opened ? [...out].sort() : null
}

const REGISTRY = fileURLToPath(new URL('../../../../ui-blocks.json', import.meta.url))

/** The registry's text with one block's first reads array replaced, the rest of the file as it was. */
export function withReads(text: string, id: string, reads: readonly string[]): string {
  const at = text.indexOf(`"id": "${id}"`)
  const start = text.indexOf('"reads": [', at)
  const end = text.indexOf(']', start)
  const indent = text.slice(text.lastIndexOf('\n', start) + 1, start)
  const body = reads.length ? `\n${reads.map(r => `${indent}  ${JSON.stringify(r)}`).join(',\n')}\n${indent}` : ''
  return `${text.slice(0, start)}"reads": [${body}${text.slice(end)}`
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
  it('a block registers what it reads opened alone, and keeps only later reads its code names', async () => {
    const wrong: string[] = []
    const closed: string[] = []
    let text = readFileSync(REGISTRY, 'utf8')
    for (const b of UI_BLOCKS.filter(b => b.kind !== 'scene')) {
      const reads = await readsOf(b)
      if (reads == null) {
        closed.push(b.id)
        continue
      }
      const later = b.reads.filter(r => !reads.includes(r) && LITERALS.has(r.split('?')[0].replace('/<line>', '')))
      const want = [...new Set([...reads, ...later])].sort()
      if (JSON.stringify([...b.reads].sort()) === JSON.stringify(want)) continue
      wrong.push(b.id)
      text = withReads(text, b.id, want)
    }
    if (process.env.WRITE_READS && wrong.length) writeFileSync(REGISTRY, text)
    expect(closed, 'blocks no address opens alone (contract 7): a block that opens now leaves NOT_ALONE').toEqual(NOT_ALONE)
    expect(wrong, 'reads differ from the code: WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryReads.test.ts').toEqual([])
  })

  it("a summary's reads sit within its block's", () => {
    // A summary may name an evaluation reading bare when its block reads names of it.
    const within = (r: string, reads: readonly string[]) => reads.includes(r) || (!r.includes('?') && reads.some(x => x.startsWith(`${r}?`)))
    const out = UI_BLOCKS.flatMap(b => (b.summary?.reads ?? []).filter(r => !within(r, b.reads)).map(r => `${b.id} ${r}`))
    expect(out).toEqual([])
  })

  it('a block drawn outside #brief registers only paths its code names', () => {
    const faults = UI_BLOCKS.filter(b => b.kind === 'scene').flatMap(b =>
      b.reads.map(r => r.split('?')[0].replace(/\/$/, '')).filter(p => !LITERALS.has(p.replace('/<line>', ''))).map(p => `${b.id} ${p}`))
    expect(faults).toEqual([])
  })

  it('writes the registry form and rewrites one block only', () => {
    expect(registryForm(`/api/v1/agentrt/ledger/lines/${LINE}?days=7`)).toEqual(['/api/v1/agentrt/ledger/lines/<line>'])
    expect(registryForm('/api/v1/readings/evaluation?days=7&name=ci_failures%2Cci_runs&compare=1')).toEqual([
      '/api/v1/readings/evaluation?name=ci_failures', '/api/v1/readings/evaluation?name=ci_runs'])
    expect(registryForm('/health')).toEqual([])
    const text = '{\n  "blocks": [\n    {\n      "id": "a",\n      "reads": [\n        "/x"\n      ]\n    },\n    {\n      "id": "b",\n      "reads": []\n    }\n  ]\n}\n'
    expect(withReads(text, 'b', ['/y', '/z'])).toBe('{\n  "blocks": [\n    {\n      "id": "a",\n      "reads": [\n        "/x"\n      ]\n    },\n    {\n      "id": "b",\n      "reads": [\n        "/y",\n        "/z"\n      ]\n    }\n  ]\n}\n')
    expect(withReads(text, 'a', [])).toContain('"id": "a",\n      "reads": []')
  })
})
