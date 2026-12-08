import { describe, expect, it } from 'vitest'
import { SDK_LAYERS, businessGap, sdkLayerBlock } from '../sdkLayerBlocks'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources, Reading } from '../briefCells'

// Origin: 2026-12-08, the Owner asked whether the SDK page shows the whole system is covered (sdk-widget-shell/I15,
// Brief spec 5a): one card per layer reads wired of all and the orphans, the conclusion how many layers are whole.
// The three cases every block keeps: read, not measured (never 0), a failed read (LAW-8).

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b=sdk-conclusion')
const sources = (readings: Reading[] | null) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' } }) as BriefSources
const r = (name: string, value: number | null, of?: number): Reading => ({ name: `law_scan_ui_${name}`, value, ...(of != null ? { labels: { of: String(of) } } : {}), ...(value == null ? { note: 'no law.scan.recorded for this scan in the window' } : {}) })
const every = (orphans: number) => SDK_LAYERS.flatMap(l => l.parts.map(p => ({ name: p.reading, value: orphans, labels: { of: '10' } }) as Reading))

describe('sdk layers', () => {
  it('a layer card reads wired of all, the orphans as exceptions linked to their places', () => {
    const b = sdkLayerBlock('sdk-layer-sources', spec, sources([r('events_unseen', 44, 54)]), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '10 / 54', unit: 'event types a block sees' }, say: '44 orphans in sources.' })
    expect(b.card!.exceptions[0]).toMatchObject({ text: '44 event types', aside: 'no block sees', href: '/api/v1/readings/law-scan/places?scan=ui_events_unseen' })
    expect(b.rows[0]!.map(c => c.text)).toEqual(['Sources', 'event types a block sees', '10 of 54', '44', 'no block sees'])
  })

  it('a reading with no of shows its orphans and says the total is not read', () => {
    const b = sdkLayerBlock('sdk-layer-assembly', spec, sources([r('skills_dangling', 0)]), now)
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '0', unit: 'skill addresses name nothing' } })
    expect(b.rows[0]![2]!.text).toBe('total not read')
  })

  it('a layer with no record is not measured, never 0', () => {
    const b = sdkLayerBlock('sdk-layer-reads', spec, sources([r('routes_no_block', null)]), now)
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    expect(b.rows[0]!.map(c => c.text)).toContain('not measured')
  })

  it('the conclusion counts the whole layers and names the Interface line', () => {
    const b = sdkLayerBlock('sdk-conclusion', spec, sources(every(0).map((x, i) => (i === 0 ? { ...x, value: 3 } : x))), now)
    expect(b.card).toMatchObject({ size: 'hero', state: 'watch', main: { value: '3 of 4', unit: 'layers whole' } })
    expect(String(typeof b.card!.side![0] === 'string' ? b.card!.side![0] : b.card!.side![0]!.text)).toMatch(/^Interface/)
    expect(b.card!.legend!.map(p => p.shown)).toEqual(['3 orphans', '0 orphans', '0 orphans', '0 orphans'])
    expect(sdkLayerBlock('sdk-conclusion', spec, sources(every(0)), now).card).toMatchObject({ state: 'clear', main: { value: '4 of 4' } })
  })

  it('the conclusion before any record is unmeasured, and a failed read says why', () => {
    expect(sdkLayerBlock('sdk-conclusion', spec, sources([]), now).card).toMatchObject({ state: 'unmeasured', main: { value: 'unknown' } })
    const b = sdkLayerBlock('sdk-layer-blocks', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('readings not read: readings: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: readings: HTTP 502' })
  })

  // The Owner's order step 3 (12-08): the business domains with no summary show on the SDK page; each builds its own.
  it('names the business domains with no summary of their own', () => {
    expect(businessGap([])).toEqual({ summaries: 0, without: ['Trade', 'Research'] })
    expect(businessGap([{ id: 'trade', name: 'Trade', owner: 'trade', group: 'domain' }, { id: 'ci', name: 'CI', owner: 'ui', group: 'interface' }])).toEqual({ summaries: 1, without: ['Research'] })
    const b = sdkLayerBlock('sdk-conclusion', spec, sources(every(0)), now)
    expect(b.rows.at(-1)!.map(c => c.text)).toEqual(['Business', 'domains with a summary', '0 of 2', '2', 'no summary: Trade, Research'])
    expect(b.card!.side!.at(-1)).toBe('Business domains: 0 summaries; Trade, Research have none (each domain builds its own)')
  })
})
