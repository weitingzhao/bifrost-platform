import { parseBriefHash } from '../briefSpec'
import { describe, expect, it } from 'vitest'
import { UI_BLOCKS, UI_PRESETS } from '../blockRegistry'

/*
 * One "SDK" on Bifrost's pages: the SDK's own page, top right (its product, version and score). What Bifrost made with
 * the SDK is its plugin, so no widget or page of Bifrost's says SDK in its title or its asks (sdk-audit m_01M9KY8A86,
 * the Owner mixed the two up, 12-11).
 */
type Named = { id: string; name?: string | null; tab?: string | null; ask?: readonly string[] }
export const saysSdk = (xs: readonly Named[]): string[] =>
  xs.flatMap(x => [x.name, x.tab, ...(x.ask ?? [])].filter((s): s is string => !!s && /\bSDK\b/.test(s)).map(s => `${x.id}: ${s}`))

describe('only the SDK page says SDK', () => {
  it('no widget of the host says SDK in its title, tab or asks', () => {
    expect(saysSdk(UI_BLOCKS as readonly Named[])).toEqual([])
  })
  it('no page of the host says SDK in its name or asks', () => {
    expect(saysSdk(UI_PRESETS as readonly Named[])).toEqual([])
  })
  it('the check fails on one planted', () => {
    expect(saysSdk([...UI_BLOCKS as readonly Named[], { id: 'planted', name: 'SDK', ask: ['SDK 覆盖全了吗'] }])).toEqual(['planted: SDK', 'planted: SDK 覆盖全了吗'])
  })
  it('the old ids still lead to the renamed widgets', () => {
    const was = new Map(UI_BLOCKS.flatMap(b => (b.was ?? []).map(x => [x, b.id] as const)))
    for (const x of ['conclusion', 'read-times', 'alignment', 'layer-sources', 'layer-reads', 'layer-blocks', 'layer-assembly', 'layer-code', 'rules', 'orders']) expect(was.get(`sdk-${x}`)).toBe(`plugin-${x}`)
  })
  it('preset=plugin opens the Plugin page, and preset=sdk, its old id, opens the same', () => {
    expect(parseBriefHash('#brief?preset=plugin').preset).toBe('plugin')
    expect(parseBriefHash('#brief?preset=sdk').preset).toBe('plugin')
    expect(UI_PRESETS.find(p => p.id === 'plugin')?.name).toBe('Plugin')
  })
})
