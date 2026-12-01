import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clauseText, getLawMaintenance, getLaws, type RuntimeDeps } from './runtimeTools.js'

const LAW = { code: 'LAW-6', state: '现行', version: 4, text: '能撤就不批。\n一、第一款。\n五、他睡觉时不建单。\n六、第六款。' }

function deps(status: unknown): RuntimeDeps {
  return {
    get: async (p: string) => (p.endsWith('/laws') ? { laws: [LAW] } : status),
  } as unknown as RuntimeDeps
}

// LAW-1 十 (答), 2026-12-01: an Agent asks one clause and gets its text and landing in one call.
describe('get_laws clause', () => {
  it('answers a clause with its text and its landing', async () => {
    const st = { laws_landing: { list: [{ id: 'LAW-6.5', kinds: { answer: 1 }, where: ['answer x.go:1'] }] } }
    for (const c of ['LAW-6.5', 'LAW-6 五']) {
      const r = (await getLaws({ clause: c }, deps(st))) as Record<string, unknown>
      assert.equal(r.clause, 'LAW-6.5')
      assert.equal(r.text, '五、他睡觉时不建单。')
      assert.deepEqual((r.landing as { where: string[] }).where, ['answer x.go:1'])
    }
  })

  // Control for the case above: a clause the law does not have is an error, not another clause's text.
  it('refuses a clause the law does not have', async () => {
    const r = (await getLaws({ clause: 'LAW-6.9' }, deps({}))) as Record<string, unknown>
    assert.match(String(r.error), /no clause 9/)
    assert.equal(clauseText('一句话的法', 0), '一句话的法')
  })
})

// LAW-20 四 s-living, 2026-12-01: interpretations and precedents are counted from the memory store's by_clause.
describe('get_law_maintenance', () => {
  it('counts interpretations and precedents from the memory readings', async () => {
    const d = { get: async (p: string) => (p.endsWith('/laws/maintenance') ? { day30: { versions: 0, interpretations: 'unmeasured' } }
      : { by_clause: { 'LAW-6.5': { interpretation: 2, precedent: 1 }, 'LAW-1.4': { interpretation: 1 } } }) } as unknown as RuntimeDeps
    const r = (await getLawMaintenance(d)) as { day30: { interpretations: { total: number; clauses: number } } }
    assert.equal(r.day30.interpretations.total, 4)
    assert.equal(r.day30.interpretations.clauses, 2)
  })

  // Control for the case above: without the memory readings the platform's own value stays.
  it('keeps the platform value when the memory readings fail', async () => {
    const d = { get: async (p: string) => { if (p.endsWith('/laws/maintenance')) return { day30: { interpretations: 'unmeasured' } }; throw new Error('down') } } as unknown as RuntimeDeps
    const r = (await getLawMaintenance(d)) as { day30: { interpretations: string } }
    assert.equal(r.day30.interpretations, 'unmeasured')
  })
})
