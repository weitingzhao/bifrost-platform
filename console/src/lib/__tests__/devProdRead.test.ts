// 10-cockpit/I45 (Owner 12-06 ~20:15 CT, owner_said session local_716b8924): a page change had to reach PROD to be
// confirmed; the local Console reads PROD in a read-only mode instead. These pin that it never forwards a write and
// signs only with the viewer token's file.
import { describe, expect, it } from 'vitest'
import { allowed, envelopeOf, pinLine, pinOf, prodRead, snapshotUrl, tokenFrom } from '../../../devProdRead'

describe('PROD read mode', () => {
  it('lets reads through to PROD and stops every write before it is forwarded', () => {
    expect(allowed('GET', '/engine/v1/agents?read=ledger-line&line=10-cockpit')).toBe(true)
    expect(allowed('HEAD', '/api/v1/agentrt/ledger/lines')).toBe(true)
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(allowed(m, '/api/v1/actions/run')).toBe(false)
    expect(allowed('POST', '/engine?x=1')).toBe(false)
  })
  // Negative control: the page's own files are not PROD's and are not guarded.
  it('leaves the local dev server\'s own paths alone', () => {
    expect(allowed('POST', '/src/main.tsx')).toBe(true)
    expect(allowed('POST', '/apiary')).toBe(true)
  })
  it('reads the viewer token from its file, trimmed, and nothing when no file is named or it cannot be read', () => {
    expect(tokenFrom('/x', () => ' abc \n')).toBe('abc')
    expect(tokenFrom(undefined, () => 'abc')).toBe('')
    expect(tokenFrom('/missing', () => { throw new Error('ENOENT') })).toBe('')
  })
  it('proxies the three prefixes to the PROD origin only when PROD_READ_TARGET is set', () => {
    expect(prodRead({})).toBeNull()
    const p = prodRead({ PROD_READ_TARGET: 'https://ops.example', PROD_READ_TOKEN_FILE: '/t' }, () => 'tok')!
    expect(Object.keys(p.proxy)).toEqual(['/api', '/engine', '/health'])
    expect(p.proxy['/engine'].target).toBe('https://ops.example')
    expect(p.signed).toBe(true)
    expect(prodRead({ PROD_READ_TARGET: 'https://ops.example' })!.signed).toBe(false)
  })
})

// ui-design, 12-06 (CoS m_01M9741FD4): the local page did not come up because the sibling bifrost-ui was older than
// the pin; the read mode says so when it starts.
describe('the bifrost-ui pin', () => {
  it('reads the pin from bifrost.units.yaml', () => {
    expect(pinOf('units:\n  bifrost-ui: {commit: 57b6d58b24ce0ec79888ed8287a156204ebd28e9, advance: stg}\n')).toBe('57b6d58b24ce0ec79888ed8287a156204ebd28e9')
    expect(pinOf('units: {}\n')).toBeNull()
  })
  it('says when the checkout is not the pin, and is quiet about a match', () => {
    expect(pinLine('57b6d58b24ce', '3e0f4b4aaaaa')).toMatch(/at 3e0f4b4aaaaa, the pin is 57b6d58b24ce/)
    expect(pinLine('57b6d58b24ce0ec7', '57b6d58b24ce0ec7')).toBe('bifrost-ui at the pin 57b6d58b24ce')
    expect(pinLine('57b6d58b24ce', null)).toMatch(/no checkout read/)
  })
})

// CoS m_01M974697A (5-approvals/I38 ledgerdiff -serve): the ledger's two reads come from a PROD snapshot server, no
// token, wrapped as the engine answers them.
describe('the ledger snapshot', () => {
  it('maps the engine\'s ledger reads to the snapshot server\'s paths, the other query kept', () => {
    expect(snapshotUrl('/engine/v1/agents?read=ledger-line&line=10-cockpit&days=7&done=all', 'http://127.0.0.1:8899/'))
      .toEqual({ read: 'ledger-line', url: 'http://127.0.0.1:8899/api/v1/agentrt/ledger/lines/10-cockpit?days=7&done=all' })
    expect(snapshotUrl('/engine/v1/agents?read=ledger-lines&days=7', 'http://s')).toEqual({ read: 'ledger-lines', url: 'http://s/api/v1/agentrt/ledger/lines?days=7' })
  })
  // Negative control: every other read goes where it went before.
  it('leaves every other read alone', () => {
    expect(snapshotUrl('/engine/v1/agents?read=tasks&for=x', 'http://s')).toBeNull()
    expect(snapshotUrl('/engine/v1/delivery?read=released', 'http://s')).toBeNull()
    expect(snapshotUrl('/engine/v1/agents?read=ledger-line', 'http://s')).toBeNull()
  })
  it('wraps the answer as the engine does, and an error as no data', () => {
    const ok = envelopeOf('ledger-line', 'http://s/ledger/lines/x', 200, { id: 'x' }, 'T')
    expect(ok).toMatchObject({ version: 1, model: 'agents:ledger-line', data: { id: 'x' }, evidence: [{ status: 200, outcome: 'ok' }] })
    expect(envelopeOf('ledger-line', 'u', 502, null, 'T')).toMatchObject({ data: null, evidence: [{ status: 502, outcome: 'error' }] })
  })
  it('turns on with the snapshot alone, keeping the usual local proxy', () => {
    const p = prodRead({ LEDGER_SNAPSHOT_TARGET: 'http://127.0.0.1:8899' })!
    expect(p.proxy).toBeNull()
  })
})
