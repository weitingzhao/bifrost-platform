import { describe, expect, it, vi } from 'vitest'
import '../widgetModules'
import { UI_BLOCKS } from '../blockRegistry'
import { CHECKS_HOLD_MS, agreementsOf, reportOf } from '../check/checks'
import { checkOnce, compare, lineOf, spoiledLine } from '../check/sourceCheck'
import type { Way } from '../check/way'
import { trustOf } from '../trust'
import saved from './saved/widget-readings.json'

// Asked 2026-12-10 (task m_01M9F7A070114YYS5KY566QTTF): every widget's number against its source by the hour, worked
// out apart from the widget's code; spoiling one widget's number makes its answer No and its trust Wrong.
vi.useFakeTimers({ toFake: ['Date'], now: saved.taken_at })

const NOW = saved.taken_at
const reads = saved.reads as Record<string, unknown>
const get = async (p: string) => { if (reads[p] == null) throw new Error('HTTP 503'); return structuredClone(reads[p]) }
const way: Way = { reads: [], pairs: (_, line) => [{ what: 'n', said: Number(/^(\d+)/.exec(line)?.[1] ?? NaN) || null, source: 7 }] }

describe('one widget against its source', () => {
  it('agrees, differs, or is not told', () => {
    expect(compare('7 stopped.', way, [], NOW)).toEqual({ agrees: true, say: 'n 7' })
    expect(compare('8 stopped.', way, [], NOW)).toEqual({ agrees: false, say: 'n: 8 here, 7 at its source' })
    expect(compare('Nothing.', way, [], NOW).agrees).toBeNull()
    expect(compare('7 stopped.', { ...way, pairs: () => [{ what: 'n', said: 7, source: null }] }, [], NOW).agrees).toBeNull()
  })
  it('a way that says yes to a wrong number is no check', () => {
    expect(compare('7 stopped.', { reads: [], pairs: () => [{ what: 'n', said: 7, source: 7 }] }, [], NOW)).toMatchObject({ agrees: null, say: 'its check cannot tell a wrong number' })
    expect(compare('7 stopped.', { reads: [], pairs: () => { throw new Error('x') } }, [], NOW).agrees).toBeNull()
    expect(spoiledLine('7 of 9, 1,204 in all')).toBe('8 of 10, 2,205 in all')
  })
})

describe('the saved readings', async () => {
  const rows = await checkOnce(get, NOW)
  const yes = rows.filter(r => r.agrees === true)
  it('are checked, each widget once', () => {
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length)
    expect(yes.length).toBeGreaterThan(10)
  })
  it('one widget\'s number spoiled: its answer is No and its trust is Wrong, the others stay', async () => {
    for (const { id } of yes) {
      const now = await checkOnce(get, NOW, undefined, w => (w.id === id ? spoiledLine(lineOf(w)) : lineOf(w)), new Set([id, yes[0]!.id]))
      expect([id, now.find(r => r.id === id)?.agrees]).toEqual([id, false])
    }
    const id = yes[0]!.id, report = reportOf({ checked_at: new Date(NOW).toISOString(), widgets: rows.map(r => (r.id === id ? { ...r, agrees: false, say: '2 here, 1 at its source' } : r)) })
    const t = trustOf({ id, value: '1' } as never, UI_BLOCKS.find(b => b.id === id)!, { now: NOW, agrees: agreementsOf(report, NOW + 60_000) }, {})
    expect([t.wrong, t.score, t.answers[2]!.yes]).toEqual([true, 0, false])
  })
  it('an answer more than two hours old is none', () => {
    const r = { checked_at: new Date(NOW).toISOString(), widgets: [{ id: 'a', agrees: true, say: '' }] }
    expect([agreementsOf(r, NOW + CHECKS_HOLD_MS).size, agreementsOf(r, NOW + CHECKS_HOLD_MS + 1).size, agreementsOf({ checked_at: '', widgets: [] }, NOW).size]).toEqual([1, 0, 0])
  })
})
