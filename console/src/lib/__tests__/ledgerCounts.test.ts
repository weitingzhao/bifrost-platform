// 10-cockpit/I41 (S18, Owner 12-06: the back end counts, the page reads): the probe that lists the lines of console/src
// still counting ledger entries or taking a share of them; target 0.
import { describe, expect, it } from 'vitest'
import { ledgerCounts, linesOf } from '../ledgerCounts'

const reads = "import { barOf } from './planView'\n"
describe('the ledger counts probe', () => {
  it('finds a count by a ledger field and a worked-out percent in a file that reads the ledger', () => {
    const found = linesOf('pages/brief/x.ts', `${reads}const n = rows.filter(r => r.d.delivered).length\nconst p = Math.round((a / b) * 100)\n`)!
    expect(found.map(f => [f.line, f.kind])).toEqual([[2, 'count'], [3, 'percent']])
  })
  it('counts the ledger\'s stage words, not an order group\'s stage', () => {
    expect(linesOf('pages/brief/x.ts', `${reads}const v = es.filter(e => e.stage === 'shipped_verifying').length\n`)!).toHaveLength(1)
    expect(linesOf('pages/brief/x.ts', `${reads}const n = groups.filter(g => g.stage === st).reduce((a, g) => a + g.rows.filter(r => r.key === k).length, 0)\n`)!).toHaveLength(0)
  })
  // Negative controls: comments, files that do not read the ledger, tests and the CI-only files are not counted.
  it('leaves out comments, files that do not read the ledger, tests and the CI readings', () => {
    expect(linesOf('pages/brief/x.ts', `${reads}// rows.filter(r => r.done).length\n`)).toEqual([])
    expect(linesOf('pages/other.ts', 'const n = rows.filter(r => r.done).length\n')).toBeNull()
    const r = ledgerCounts([
      { file: 'pages/brief/__tests__/x.test.ts', text: `${reads}rows.filter(r => r.done).length` },
      { file: 'pages/brief/briefModel.ts', text: `${reads}Math.round((a / b) * 100)` },
    ])
    expect(r).toEqual({ files: 0, lines: 0, found: [] })
  })
})
