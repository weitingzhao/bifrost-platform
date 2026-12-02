import { describe, expect, it } from 'vitest'
import { buildingsOf, roleOf } from '../districtBuildings'
import { domainTree } from '../domainPlaces'
import type { DomainHoldings } from '../domainOwns'
import type { MapStatus } from '../domainsPanel'
import { counterRooms, routesByPackage } from '../counters'

const holding = (contract: DomainHoldings['contract'] = {}): DomainHoldings => ({
  id: 'foundation', packages: [], groups: [], paths: [], workloads: [], contract,
  buildings: [{ id: 'runtime', packages: ['pkg/agentrt/eventlog', 'pkg/agentrt/recordsapi'] }],
})
// Fixture package paths are synthetic: these tests read contract data, never backend source files.
// 2026-12-02 City 盘点：store；catalog/domain foundation 在 e4f4a0d3a 的 shared_storage 给出表、owner 包和写入口。
const storage = { table: 'agentrt.event', owner: 'pkg/agentrt/eventlog', write: 'eventlog.Append only; codeguard TestLedgerTablesAreWrittenByTheirPackagesOnly' }
const status = { version: 1, domains: [{ id: 'foundation', overall: 'good' }] } as MapStatus

describe('catalog evidence chooses a building picture', () => {
  it('draws the shared-storage writer as a store, keeping service rooms, traffic and state', () => {
    const h = holding({ shared_storage: [storage], request_response: [
      { method: 'GET', path: '/records', handler: 'pkg/agentrt/recordsapi.Read' },
    ] })
    const routes = routesByPackage({ foundation: h }, { perMin: new Map([['GET /records', 2]]), failPerMin: new Map() })
    const b = domainTree(status, null, '', { foundation: h }, routes, 'requests').children[0].children[0]
    expect(b.role).toBe('store')
    expect(b.state).toBe('online')
    expect(b.flow).toEqual({ perMin: 2, source: 'requests' })
    expect(b.children).toHaveLength(2)
    expect(b.children.find(r => r.question.includes('recordsapi'))?.picture).toBeDefined()
    expect(domainTree(status, null, '', { foundation: h }).children[0].children[0].role).toBe('store')
  })

  // 2026-12-02 City 盘点：store 的反例；领域 tables/workloads、相似包名和不完整 shared_storage 都不是写表证据。
  it('leaves unsupported roles unclaimed and requires an exact writer package and full storage contract', () => {
    const h = { ...holding(), tables: [{ path: 'agentrt.event' }], workloads: [{ path: 'data/cron-worker' }] }
    for (const shared_storage of [undefined, {}, [null], [storage.table], [{ ...storage, write: '' }], [{ ...storage, table: '' }], [{ ...storage, owner: `${storage.owner}/helper` }]]) {
      h.contract = { shared_storage }
      expect(roleOf(h.buildings![0].packages, new Map(), h)).toBeUndefined()
    }
    expect(roleOf(['pkg/gate', 'pkg/worker', 'pkg/library'], new Map(), h)).toBeUndefined()
    const routes = new Map([['pkg/agentrt/recordsapi', [{}]]])
    expect(roleOf(h.buildings![0].packages, routes, h)).toBe('service')
  })

  // 2026-12-02 City 盘点：service；真实 request_response handler catalog.DomainRoute.ServeHTTP 带接收器，仍属于 catalog 包。
  it('assigns receiver methods and plain functions to their package, retaining both counter kiosks', () => {
    const h = holding({ request_response: [
      { method: 'GET', path: '/api/v1/catalog/domain', handler: 'pkg/catalog.DomainRoute.ServeHTTP' },
      { method: 'GET', path: '/api/v1/catalog/tasks', handler: 'pkg/catalog.HandleTasks' },
    ] })
    h.buildings = [{ id: 'map', packages: ['pkg/catalog'] }]
    const routes = routesByPackage({ foundation: h }, { perMin: null, failPerMin: null })
    expect([...routes.keys()]).toEqual(['pkg/catalog'])
    expect(routes.get('pkg/catalog')).toHaveLength(2)
    const b = domainTree(status, null, '', { foundation: h }, routes).children[0].children[0]
    expect(b.role).toBe('service')
    expect(b.children).toHaveLength(1)
    expect(b.children[0].picture).toBeDefined()
  })

  // 2026-12-02 City 盘点：site；catalog/domain buildings[].other 是服务端折叠证据，即使客户端未溢出也应画施工地标。
  it('shows a server-folded building as a site without dropping its packages, counters or flow', () => {
    const h = holding({ request_response: [{ method: 'GET', path: '/records', handler: 'pkg/agentrt/recordsapi.Read' }] })
    h.buildings = [{ ...h.buildings![0], id: 'other', other: true }]
    const routes = routesByPackage({ foundation: h }, { perMin: null, failPerMin: null })
    const [b] = buildingsOf(h, 'unread', pkgs => counterRooms(pkgs, routes, 'unread'), () => ({ perMin: null, source: 'requests' }), () => 'service')
    expect(b.landmark).toBe('site')
    expect(b.role).toBeUndefined()
    expect(b.children).toHaveLength(2)
    expect(b.flow).toEqual({ perMin: null, source: 'requests' })
    expect(b.state).toBe('unread')
    h.buildings[0].other = false
    expect(buildingsOf(h, 'unread')[0].landmark).toBeUndefined()
  })
})
