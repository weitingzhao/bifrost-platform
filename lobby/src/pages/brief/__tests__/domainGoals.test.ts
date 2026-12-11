import type { Widget } from 'bifrost-sdk/agents'
import { describe, expect, it } from 'vitest'
import { GOALS } from '../domainGoals'

/* sdk-audit m_01M9K7W3EW, 3: what Fast leaves out is counted from what delivery/unreleased gives, never from CI right now's words. */
const fast = GOALS.ci!.claims[0]!.takes_in as (w: (id: string) => Widget | undefined) => { n: number; says: string } | undefined
const now = (x: Partial<Widget>) => () => ({ id: 'ci-now', kind: 'now', domain: 'ci', name: 'x', value: '', unit: '', say: '', ...x }) as Widget
const p = (repo: string, env: string, n: number, waited = 2 * 86_400, release = false) => ({ repo, deliverable: `${repo}-${env}`, env, n, at_least: false, waited, release })

describe('what Fast leaves out', () => {
  it('is the changes behind a day and more, each repository once where it is furthest behind; Trade PROD, waiting for its release, is not counted', () => {
    const x = fast(now({ facts: { behind: [p('bifrost-trade-core', 'stg', 5), p('bifrost-trade-core', 'prod', 9, 86_400, true), p('bifrost-research', 'prod', 3), p('bifrost-research', 'stg', 2), p('bifrost-api', 'stg', 4, 600)] } }))
    expect(x?.n).toBe(8)
    expect(x?.says).toMatch(/^8 changes .* \(trade-core 5, research 3\)/)
  })
  it('is not known where CI right now gives no such numbers: its words changing turn it to nothing, not to 0', () => {
    expect(fast(now({ rows: [{ text: 'trade-core 5 behind', aside: '' }] }))).toBeUndefined()
    expect(fast(() => undefined)).toBeUndefined()
  })
  it('read in part, none behind proves nothing', () => {
    expect(fast(now({ dark: true, facts: { behind: [] } }))).toBeUndefined()
    expect(fast(now({ dark: true, facts: { behind: [p('bifrost-research', 'prod', 3)] } }))?.n).toBe(3)
  })
})
