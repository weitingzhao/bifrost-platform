import { describe, expect, it } from 'vitest'
import { parseBriefHash } from '../briefSpec'
import { buildBlocks, type BriefSources } from '../briefModel'
import { briefCards, blocksBesideCards } from '../briefCards'

// PROD 12-06 15:53 CT (CoS m_01M96NNFFT ①): the ledger-line read timed out and the plan page drew only its head,
// "Brief · 0 system", with no word of what failed. The page now draws the plan block, which names the read.
describe('a plan page whose ledger was not read', () => {
  const src = { ledger: { ok: false, reason: 'engine timeout' }, evaluation: { ok: false, reason: 'not asked' } } as unknown as BriefSources

  it('draws the plan block saying the ledger was not read, not a blank page', () => {
    const spec = parseBriefHash('#brief?preset=plan&line=10-cockpit&goal=G2')
    const built = buildBlocks(spec, src)
    expect(briefCards(spec, built)).toBeNull()
    const shown = blocksBesideCards(spec, built)
    expect(shown.map(b => b.id)).toContain('line-plan')
    expect(shown.find(b => b.id === 'line-plan')!.empty).toBe('ledger not read: engine timeout')
  })
})
