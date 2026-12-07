// 10-cockpit/I45 (Owner 12-06 ~20:15 CT, owner_said session local_716b8924): a page change had to reach PROD to be
// confirmed; the local Console reads PROD in a read-only mode instead. These pin that it never forwards a write and
// signs only with the viewer token's file.
import { describe, expect, it } from 'vitest'
import { allowed, envelopeOf, noteMissing, timeless, pinLine, pinOf, prodRead, savedRead, snapshotUrl, tokenFrom } from '../../../devProdRead'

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

  // 2026-12-06 21:05 CT: with only the ledger from a snapshot, the round's Delivered card fell back to the line's (the
  // seats read answered 401). Snapshot mode answers every /api read from a save_engine_reads folder to a local engine.
  it('answers a saved read with its status and body, and nothing for a read the folder lacks', () => {
    const files: Record<string, string> = {
      '/s/index.json': JSON.stringify({ reads: { '/api/v1/agentrt/seats': { file: 'aaaaaaaaaaaaaaaaaaaaaaaa.json', status: 200 }, '/api/v1/x': { file: '../../etc/passwd', status: 200 } } }),
      '/s/aaaaaaaaaaaaaaaaaaaaaaaa.json': '{"seats":[]}',
    }
    const read = (f: string) => { if (!(f in files)) throw new Error('ENOENT'); return files[f] }
    expect(savedRead('/s', '/api/v1/agentrt/seats', read)).toEqual({ status: 200, body: '{"seats":[]}' })
    expect(savedRead('/s', '/api/v1/agentrt/tasks', read)).toBeNull()
    // Negative control: an index entry naming a file outside the hashed names is not followed.
    expect(savedRead('/s', '/api/v1/x', read)).toBeNull()
    expect(savedRead('/none', '/api/v1/agentrt/seats', read)).toBeNull()
  })
  // 2026-12-06 22:37 CT, the first snapshot run: the line note's read asks artifacts?since=<now − 90 d>, a new time each
  // load, so an exact match never hit.
  it('matches a read whose query carries a time computed on each load', () => {
    const files: Record<string, string> = {
      '/s/index.json': JSON.stringify({ reads: { '/api/v1/agentrt/artifacts?kind=brief&since=2026-09-08T04%3A36%3A55.544Z&limit=100': { file: 'bbbbbbbbbbbbbbbbbbbbbbbb.json', status: 200 } } }),
      '/s/bbbbbbbbbbbbbbbbbbbbbbbb.json': '[]',
    }
    const read = (f: string) => { if (!(f in files)) throw new Error('ENOENT'); return files[f] }
    expect(savedRead('/s', '/api/v1/agentrt/artifacts?kind=brief&since=2026-09-08T04%3A37%3A09.536Z&limit=100', read)?.body).toBe('[]')
    // Negative control: a parameter that is not a time still has to match.
    expect(savedRead('/s', '/api/v1/agentrt/artifacts?kind=note&since=2026-09-08T04%3A37%3A09.536Z&limit=100', read)).toBeNull()
    expect(timeless('/api/v1/lineage?days=2')).toBe('/api/v1/lineage?days=2')
  })
  it('lists a missing read once', () => {
    let text = ''
    const read = () => text
    const append = (_f: string, more: string) => { text += more }
    noteMissing('/s', '/api/v1/a', read, append)
    noteMissing('/s', '/api/v1/a', read, append)
    noteMissing('/s', '/api/v1/b?x=1', read, append)
    expect(text).toBe('/api/v1/a\n/api/v1/b?x=1\n')
  })
  it('sends only the engine\'s prefixes on in snapshot mode, to the local engine, and needs one', () => {
    const p = prodRead({ PROD_READ_TARGET: 'https://ops.example', PROD_READ_SNAPSHOT: '/s', PROD_READ_ENGINE: 'http://127.0.0.1:8796' })!
    expect(Object.keys(p.proxy!)).toEqual(['/engine', '/health'])
    expect(p.proxy!['/engine'].target).toBe('http://127.0.0.1:8796')
    expect(() => prodRead({ PROD_READ_SNAPSHOT: '/s' })).toThrow(/PROD_READ_ENGINE/)
  })
})
