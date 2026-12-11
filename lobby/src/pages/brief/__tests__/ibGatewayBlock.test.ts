import { describe, expect, it } from 'vitest'
import { ibGatewayBlock, ibGatewayOf, IB_GATEWAY_SOURCE } from '../ibGatewayBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 0-foundation-decouple/I69: ib-gateway. ANSWER has the shape PROD gave at 13:28 CT (one of two slots
// connected), the account ids left out. The others are made from it.

const now = Date.parse('2026-12-09T19:30:00Z')
const spec = parseBriefHash('#brief?b=ib-gateway')
const key = `src:${IB_GATEWAY_SOURCE.name}` as const
const host = { slot: 'host', status: 'connected', connected: true, reachability: 'ok' }
const secondary = { slot: 'secondary', status: 'reconnecting', connected: false, reachability: 'degraded', detail: 'still trying to connect: no route to its host (errno 113)' }
const ANSWER = {
  reachable: true, reachability: 'degraded', mode: 'live', redis_reachability: 'ok',
  deployment: { namespace: 'data', name: 'ib-gateway', ready: '1/1', mode: 'live', reachability: 'ok', detail: 'deployment ready' },
  slots: [host, secondary],
}
const block = (body: unknown | null) => ibGatewayBlock('ib-gateway', spec, { evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'IB gateway: HTTP 502' } : { ok: true, data: ibGatewayOf(body) } } as unknown as BriefSources, now)

describe('ib-gateway', () => {
  it('only the host slot is to hold a session; the others are set aside, with the record and why it does not connect, and not a fault', () => {
    const b = block(ANSWER)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '1/2', unit: 'slots connected', tone: 'idle' }, say: 'the host slot holds its session; secondary is set aside 2026-11-12 (Owner, mem_01M8YB78PKDHQPRRQC6APP96N9); still trying to connect: no route to its host (errno 113)', met: { good: 1, of: 1 } })
    expect(b.card?.fault).toBeUndefined()
    expect(b.card?.exceptions).toMatchObject([{ key: 'idle', text: 'slot secondary', aside: 'reconnecting' }])
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([['Gateway', 'ok', '1/1 · live'], ['Its Redis', 'ok', '–'], ['Slot host', 'connected', '–'], ['Slot secondary', 'reconnecting', 'set aside 2026-11-12 (Owner, mem_01M8YB78PKDHQPRRQC6APP96N9); still trying to connect: no route to its host (errno 113)']])
  })

  it('every slot connected and the platform says ok: clear', () => {
    const b = block({ ...ANSWER, reachability: 'ok', slots: [host, { ...secondary, connected: true, status: 'connected' }] })
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '2/2', tone: 'done' }, exceptions: [] })
  })

  it('no slot connected, or the gateway down, is red', () => {
    expect(block({ ...ANSWER, slots: [secondary] }).card).toMatchObject({ state: 'watch', main: { value: '0/1', tone: 'you' } })
    const down = block({ ...ANSWER, reachability: 'fail', deployment: { ...ANSWER.deployment, reachability: 'fail' } })
    expect(down.card).toMatchObject({ main: { tone: 'you' } })
    expect(down.card?.exceptions[0]).toMatchObject({ key: 'you', text: 'gateway deployment', aside: 'fail' })
  })

  it('never shows account content', () => {
    const b = block({ ...ANSWER, account_snapshot: 'SNAPSHOT', slots: [{ ...host, account_id: 'ACCT' }] })
    expect(JSON.stringify(b)).not.toMatch(/SNAPSHOT|ACCT/)
  })

  it('a failed read is unmeasured, with the reason and no rows', () => {
    const b = block(null)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'unmeasured', main: { value: '–' }, say: 'read failed: IB gateway: HTTP 502' })
  })

  it('refuses an answer it cannot read', () => {
    expect(() => ibGatewayOf([])).toThrow(/not one object/)
    expect(() => ibGatewayOf({ error: 'redis unreachable' })).toThrow('redis unreachable')
    expect(() => ibGatewayOf({ reachability: 'ok' })).toThrow(/no reachability or slots/)
    expect(() => ibGatewayOf({ reachability: 'ok', slots: [{ slot: 'host' }] })).toThrow(/a slot without/)
  })
})
