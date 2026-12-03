// @vitest-environment jsdom
// The city units it builds parse SVG with DOMParser (bifrost-ui stable pin, 2026-12-03).
import { describe, expect, it } from 'vitest'
import { TOWN_LANDMARKS } from '@bifrost/ui/city/library/towns'
import { processBuilding, processKey, processRoom, processSlots, type ProcessWorks } from '@bifrost/ui/city/units/processRoom'
import { rowsDrawn, STANDARD_PARTS } from '@bifrost/ui/city/library/dictionary'
import { rulesBroken } from '@bifrost/ui/city/rules'
const items = Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, inputs: ['platform', 'ui'] }))
const works: ProcessWorks = { kind: 'shipping', source: '/api/v1/delivery/pipelines', items }
const elements = (svg: string) => (svg.match(/<(?:polygon|path|rect|line|circle|ellipse|text)\b/g) ?? []).length

// 2026-12-02 City 外观重做：Assembly/Audit/Workshop 必须是有墙面、屋顶细节的 kit 贴图，Audit 不再画无数据的针表。
describe('workplace landmarks', () => {
  it.each(['integration-hall', 'measuring-office', 'workshop'])('%s has complete detailed geometry, not a handful of blocks', kind => {
    const s = TOWN_LANDMARKS[kind]()
    const xml = new DOMParser().parseFromString(s.svg, 'image/svg+xml')
    expect(xml.querySelector('parsererror')).toBeNull()
    expect(s.svg).not.toMatch(/NaN|Infinity|undefined/)
    expect(elements(s.svg)).toBeGreaterThan(100)
    expect(s.width).toBe(268)
    expect(s.windows?.length).toBeGreaterThan(8)
  })
  it('audit identifies evidence storage and inspection, without a static gauge or numeric verdict', () => {
    const svg = TOWN_LANDMARKS['measuring-office']().svg
    expect(svg).toContain('EVIDENCE')
    expect(svg).not.toContain('<circle')
    expect([...new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text')].map(t => t.textContent)).toEqual(['EVIDENCE'])
  })
})

// 2026-12-02 City 外观重做：Delivery 的 dock、Verification 的 gantry 数量来自已安装流水线；箱数来自其 repos。
describe('data-driven process standard parts', () => {
  it.each(['shipping', 'inspection'] as const)('%s repeats exactly the read parts and uses its dictionary entry', kind => {
    const { out, ids } = rowsDrawn(() => processBuilding({ ...works, kind }, 4, 4, '#527f96'))
    expect((out.svg.match(/data-process-bay=/g) ?? [])).toHaveLength(5)
    expect(ids).toContain(`process.${kind}`)
    expect(processBuilding({ ...works, kind, items: [] }, 4, 4, '#527f96').svg).not.toContain('data-process-bay=')
    expect(processRoom(kind, items[0]).svg).toContain(`data-process-bay="${kind}"`)
  })
  it('counts installed identities exactly instead of offering a capacity ruler', () => {
    expect(STANDARD_PARTS().filter(m => m.id.startsWith('process.'))).toEqual([])
  })
  it('shows missing input inventory as unknown and never fabricates crates', () => {
    expect(processRoom('inspection', { id: 'ci', inputs: null }).svg).toContain('INPUTS NOT READ')
    expect(processRoom('inspection', { id: 'ci', inputs: [] }).svg).toContain('0 INPUTS')
    expect((processRoom('inspection', items[0]).svg.match(/data-process-input=/g) ?? [])).toHaveLength(2)
    expect(rowsDrawn(() => processRoom('inspection', items[0])).ids).toContain('process.inputs')
  })
  it('keeps part dimensions on rotated plots and explicitly labels what does not fit', () => {
    for (const [w, d] of [[4, 4], [4, 8], [8, 4], [8, 8]]) {
      const slots = processSlots(w, d, 100)
      expect(slots.every(([x, y]) => x >= 0 && y >= 0 && x + 0.85 < w && y + 0.85 < d)).toBe(true)
      const sprite = processBuilding({ ...works, items: Array.from({ length: 100 }, (_, i) => ({ id: String(i), inputs: null })) }, w, d, '#527f96', 'night')
      expect(sprite.svg).toContain('INSIDE')
      expect(sprite.svg).not.toMatch(/NaN|Infinity/)
    }
  })
  it('invalidates textures when the inventory changes', () => {
    expect(processKey(works)).not.toBe(processKey({ ...works, items: items.slice(1) }))
    expect(processKey(works)).not.toBe(processKey({ ...works, kind: 'inspection' }))
    expect(processKey(works)).not.toBe(processKey({ ...works, items: [{ id: 'p0', inputs: null }] }))
  })
  it('rejects made-up sources and duplicate process identities', () => {
    const tree = { id: 'town', kind: 'town', shape: '8x8', label: '', question: '', dashboard: null, children: [], processes: { ...works, source: 'guessed', items: [items[0], items[0]] } }
    expect(rulesBroken({ tree } as never).join(' ')).toMatch(/building.*read source.*unique/)
  })
})
