import { describe, expect, it } from 'vitest'
import { processPanel, processWorks, withProcesses, type PipelineRead } from '../processes'
import { buildingsOf } from '../districtBuildings'
import { domainTree, styleOf } from '../domainPlaces'
import type { DomainHoldings } from '../domainOwns'
import { rulesBroken } from '@bifrost/ui/city/rules'

const holding = (id: string, pkg: string): DomainHoldings => ({ id, packages: [], groups: [], paths: [], workloads: [], buildings: [{ id: 'works', packages: [pkg] }] })
const inventory: PipelineRead = { data: { reachability: 'ok', generated_at: '2026-12-02T23:47:36Z', pipelines: [
  { name: 'ci-platform', kind: 'ci', repos: ['platform', 'ui'] },
  { name: 'ci-infra', kind: 'ci' },
  { name: 'deliver-platform', kind: 'deliver', repos: ['platform'] },
  { name: 'deliver-empty', kind: 'deliver', repos: [] },
  { name: 'ci-name-only' }, { name: 'build-tool', kind: 'build', repos: ['tool'] },
] } }

// 2026-12-02 City 外观重做：Delivery/Verification 以 pipelines.kind/repos 为证据；不按名字猜用途或运行状态。
describe('installed pipeline rooms', () => {
  it('uses the server classification and distinguishes missing inputs from no declared inputs', () => {
    expect(processWorks('verification', inventory)?.items).toEqual([{ id: 'ci-platform', inputs: ['platform', 'ui'] }, { id: 'ci-infra', inputs: null }])
    expect(processWorks('delivery', inventory)?.items[1].inputs).toEqual([])
    expect(processWorks('audit', inventory)).toBeUndefined()
  })
  it('retains default buildings when unread, failed, unreachable or no matching package is mapped', () => {
    const h = holding('delivery', 'api/internal/delivery'), bs = buildingsOf(h, 'online')
    for (const read of [{}, { ...inventory, error: new Error('offline') }, { data: { ...inventory.data!, reachability: 'error' } }]) {
      expect(withProcesses(bs, h, read)).toEqual(bs)
      expect(JSON.stringify(processPanel('delivery', read))).toContain('not read')
    }
    expect(withProcesses(bs, holding('delivery', 'another-package'), inventory)).toEqual(bs)
  })
  it.each([['delivery', 'api/internal/delivery', 'shipping'], ['verification', 'api/internal/unitwatch', 'inspection']])('adds %s inventory to its real owner, preserving existing rooms and flow', (id, pkg, kind) => {
    const h = holding(id, pkg)
    const existing = { id: 'package', kind: 'room' as const, shape: '4x4' as const, label: 'Package', question: '', dashboard: null, children: [] }
    const bs = buildingsOf(h, 'online', () => [existing], () => ({ perMin: 5, source: '/api/requests' }))
    const out = withProcesses(bs, h, inventory)[0]
    expect(out.processes?.kind).toBe(kind)
    expect(out.children[0]).toBe(existing)
    expect(out.flow).toEqual(bs[0].flow)
    expect(out.children.slice(1)).toHaveLength(2)
    expect(out.children[1].question).toContain('Execution state not read')
    expect(out.children[1].state).toBeUndefined()
    expect(bs[0].children).toHaveLength(1)
  })
  it('bounds rooms, retains every excess name and keeps the full inventory on the card', () => {
    const h = holding('verification', 'api/internal/unitwatch')
    const many = { data: { ...inventory.data!, pipelines: Array.from({ length: 35 }, (_, i) => ({ name: `ci-${i}`, kind: 'ci', repos: [`repo-${i}`] })) } }
    const tree = domainTree({ domains: [{ id: 'verification', overall: 'good' }] } as never, null, '', { verification: h }, undefined, '', {}, null, many)
    expect(rulesBroken({ tree })).toEqual([])
    const b = tree.children[0].children[0]
    expect(b.children).toHaveLength(16)
    expect(b.processes?.items).toHaveLength(35)
    expect(b.children.at(-1)?.question).toContain('ci-34')
    expect(JSON.stringify(processPanel('verification', many))).toContain('repo-34')
  })
  it('does not discard existing rooms to make room for new inventory', () => {
    const h = holding('delivery', 'api/internal/delivery')
    const bs = buildingsOf(h, 'online', () => Array.from({ length: 16 }, (_, i) => ({ id: `r${i}`, kind: 'room', shape: '4x4', label: '', question: '', dashboard: null, children: [] })))
    expect(withProcesses(bs, h, inventory)).toEqual(bs)
    expect(processPanel('delivery', inventory)).toHaveLength(1)
  })
  // 2026-12-02 City 外观重做：Assembly 的真实包为 integration/planwiring/server，原先未认领落到通用方块。
  it('binds Assembly to the integration hall without inventing appearances for unclaimed domains', () => {
    expect(styleOf('assembly')).toBe('integration-hall')
    expect(styleOf('owner')).toBeUndefined()
    expect(styleOf('ui')).toBeUndefined()
  })
})
