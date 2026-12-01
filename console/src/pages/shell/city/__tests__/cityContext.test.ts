import { afterEach, describe, expect, it } from 'vitest'
import { cityContext, forgetCityReads, noteDevices, noteLaneLines } from '../cityContext'

// 2026-12-01, the shared context (cockpit/ui-console/shared-context-design.md): City reads its own address into the
// scope and focus the other views share, and opens a context the others give it; what it has not read travels as from=.
afterEach(() => forgetCityReads())

describe("City's shared-context adapter", () => {
  it('reads the district as the scope, a building or device as the focus, a picked line as the focus line', () => {
    expect(cityContext.toContext('#city?at=delivery')).toEqual({ scope: 'delivery' })
    expect(cityContext.toContext('#city?at=delivery/releases')).toEqual({ scope: 'delivery', focus: { kind: 'building', id: 'releases' } })
    expect(cityContext.toContext('#city?at=compute/ubt-k3s-04')).toEqual({ scope: 'compute', focus: { kind: 'node', id: 'ubt-k3s-04' } })
    expect(cityContext.toContext('#city?sel=local_514e47d1-8e7d')).toEqual({ focus: { kind: 'line', id: 'local_514e47d1-8e7d' } })
    expect(cityContext.toContext('#city?look=ledger&at=lineage')).toEqual({ scope: 'lineage' })
    expect(cityContext.toContext('#status?domain=lineage')).toEqual({})
  })

  it('opens a line picked on the Lines card, and a lane on its line once the lineage read says whose it is', () => {
    expect(cityContext.hrefFor({ focus: { kind: 'line', id: 'local_a' } })).toEqual({ href: '#city?sel=local_a', shown: true })
    expect(cityContext.hrefFor({ scope: 'delivery', focus: { kind: 'lane', id: 'Iabc' } })).toEqual({ href: '#city?at=delivery', shown: false })
    noteLaneLines([{ session: 'local_a', repos: [{ commits: [{ change_id: 'Iabc' }] }] }])
    expect(cityContext.hrefFor({ scope: 'delivery', focus: { kind: 'lane', id: 'Iabc' } })).toEqual({ href: '#city?sel=local_a', shown: true })
  })

  it("opens a device's building once City has read it; else the hardware district, the device travelling as from=", () => {
    expect(cityContext.hrefFor({ focus: { kind: 'node', id: 'ubt-k3s-04' } })).toEqual({ href: '#city?at=compute', shown: false })
    noteDevices(['ubt-k3s-04'])
    expect(cityContext.hrefFor({ focus: { kind: 'node', id: 'ubt-k3s-04' } })).toEqual({ href: '#city?at=compute/ubt-k3s-04', shown: true })
  })

  it('opens a scope as its district; a letter is not shown here', () => {
    expect(cityContext.hrefFor({ scope: 'lineage' })).toEqual({ href: '#city?at=lineage', shown: true })
    expect(cityContext.hrefFor({ scope: 'lineage', focus: { kind: 'letter', id: 'm1' } })).toEqual({ href: '#city?at=lineage', shown: false })
    expect(cityContext.hrefFor({ focus: { kind: 'step', id: 's' } })).toEqual({ href: '#city', shown: false })
    expect(cityContext.hrefFor({})).toBeNull()
  })
})

// 2026-12-01, 箭10: City reads the live seat roster (the one Agents reads) instead of saying it is not served; a seat's
// thread becomes the session the lineage names.
import { rosterOfSeats } from '../useCityContent'
describe('the seat roster as the Lines cards take it', () => {
  it("names each seat's line by its session, keeps its domains, and keeps a seat nobody sits", () => {
    expect(rosterOfSeats({ seats: [
      { seat: '0-foundation-decouple', thread: 'thread:local_c00f', kind: 'owner', domain: 'foundation', also_domains: ['plan'] },
      { seat: 'codex-owner-td287', thread: 'codex-01a204b7', kind: 'temporary', domain: 'compute', harness: 'codex' },
      { seat: 'empty', domain: null },
    ] })).toEqual([
      { id: '0-foundation-decouple', kind: 'owner', domain_id: 'foundation', session: 'local_c00f', also_domain_ids: ['plan'] },
      { id: 'codex-owner-td287', kind: 'temporary', domain_id: 'compute', harness: 'codex', session: 'codex-01a204b7' },
      { id: 'empty', kind: 'temporary', domain_id: null },
    ])
  })
})
