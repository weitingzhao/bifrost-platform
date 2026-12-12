import { describe, expect, it } from 'vitest'
import { MODULES } from '../blockModules'
import type { BlockModule } from '../blockModule'
import { blockSource } from '../blockSource'
import { moduleSourceReads } from '../briefReadList'
import { readBriefSources } from '../briefText'
import { parseBriefHash } from '../briefSpec'
import { READ_TIMES_SOURCE } from '../readTimesBlocks'

/*
 * sdk-widget-shell/I36: a block file declares its own sources, and a new source touches no framework file. The
 * framework reads each one when a page asks a block that needs it, on both faces, and never otherwise.
 */

const modules = MODULES as unknown as BlockModule[]
const declared = modules.flatMap(m => (m.sources ?? []).map(s => ({ m, s })))
const fake = (): Pick<BlockModule, 'ids' | 'sources'> => ({
  ids: ['x-one', 'x-two'],
  sources: [blockSource<number>({ name: 'x-count', label: 'x count', path: '/api/v1/x', engine: { group: 'infra', name: 'x', params: {} }, parse: b => Number(b), for: ['x-two'], page: { staleTime: 1000 } })],
})

describe('block sources', () => {
  it('are declared by at least one module, each name once', () => {
    expect(declared.length).toBeGreaterThan(0)
    const names = declared.map(d => d.s.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('each read only through the engine (ZONE-2), and each for names blocks that exist', () => {
    const ids = new Set(modules.flatMap(m => m.ids as readonly string[]))
    for (const { m, s } of declared) {
      expect(s.engine.group, s.name).toBeTruthy()
      for (const id of s.for ?? m.ids) expect(ids.has(id), `${s.name}: ${id}`).toBe(true)
    }
  })

  it('refuse a name that is not kebab-case', () => {
    expect(() => blockSource({ name: 'Read_Times', label: 'x', path: '/x', engine: { group: 'g', name: 'n', params: {} }, parse: b => b, page: { staleTime: 1 } })).toThrow(/kebab-case/)
  })

  it('are read when the page asks a block in for (a block, a card or a full form), and not otherwise', () => {
    const on = (spec: { blocks: string[]; cards?: string[]; full?: string[] }) => moduleSourceReads(spec as never, [fake()]).map(r => [r.key, r.on])
    expect(on({ blocks: ['x-two'] })).toEqual([['src:x-count', true]])
    expect(on({ blocks: [], cards: ['x-two'] })).toEqual([['src:x-count', true]])
    expect(on({ blocks: [], full: ['x-two'] })).toEqual([['src:x-count', true]])
    expect(on({ blocks: ['x-one'] })).toEqual([['src:x-count', false]])
    const [r] = moduleSourceReads({ blocks: ['x-two'] } as never, [fake()])
    expect(r!.page.key).toEqual(['brief', 'src', 'x-count'])
    expect(r!.engine).toEqual({ group: 'infra', name: 'x', params: {} })
  })

  it('reach the text face: a failed read is a reason the block can say, never absent', async () => {
    const { sources } = await readBriefSources(parseBriefHash('#brief?b=plugin-read-times'), () => Promise.reject(new Error('HTTP 503')))
    const r = READ_TIMES_SOURCE.of(sources)
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.reason).toMatch(/read times/)
  })

  it('say why when the page never read them', () => {
    expect(READ_TIMES_SOURCE.of({ evaluation: { ok: true, data: { readings: [] } } } as never)).toEqual({ ok: false, reason: 'read times: not read for this page' })
  })
})
