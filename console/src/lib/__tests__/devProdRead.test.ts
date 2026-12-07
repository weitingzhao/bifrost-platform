// 10-cockpit/I45 (Owner 12-06 ~20:15 CT, owner_said session local_716b8924): a page change had to reach PROD to be
// confirmed; the local Console reads PROD in a read-only mode instead. These pin that it never forwards a write and
// signs only with the viewer token's file.
import { describe, expect, it } from 'vitest'
import { allowed, prodRead, tokenFrom } from '../../../devProdRead'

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
