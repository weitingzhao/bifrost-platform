import type { EngineRead } from '../engineReads'
import { describe, expect, it } from 'vitest'
import { SDK_RULE_LIST, sdkRulesBlock } from '../sdkRulesBlock'
import { GRID } from '../sdkGrid'
import { parseBriefHash } from '../briefSpec'
import { EVAL_NAMES_PER_READ, evaluationRead, seriesRead } from '../briefReadList'
import type { BriefSources, Reading } from '../briefCells'

// 2026-12-08, the Owner's review of the SDK page (drift found by the system, counted, stopped): every rule of the SDK
// standard with what holds it, the frame, the daily scan or nothing, and the drift each scanned rule reads now.

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b=plugin-rules')
const sources = (readings: Reading[] | null) => ({ evaluation: readings ? { ok: true, data: { readings } } : { ok: false, reason: 'readings: HTTP 502' } }) as BriefSources
const r = (scan: string, value: number | null): Reading => ({ name: `law_scan_ui_${scan}`, value, ...(value == null ? { note: 'no law.scan.recorded for this scan in the window' } : {}) })

describe('plugin-rules', () => {
  it('names a guard for every rule: a test for the frame, a reading for the scan, the gap for the rest', () => {
    for (const x of SDK_RULE_LIST) {
      if (x.held === 'scan') expect(x.reading).toMatch(/^(law_scan_ui_|map_standard_)/)
      else expect(x.guard).not.toBe('')
    }
    expect(new Set(SDK_RULE_LIST.map(x => x.id)).size).toBe(SDK_RULE_LIST.length)
  })

  // 2026-12-08, the Owner's second review: a measure needs a frame first. plugin-rules is the Standard question alone;
  // whether a thing is connected to the layer above (events seen, widgets registered) is Connected, on the layer blocks.
  it('holds only rules of how a thing is made, each under its layer; the connected checks are not rules', () => {
    const connected = GRID.flatMap(l => l.wired.map(c => c.reading))
    expect(SDK_RULE_LIST.filter(x => x.reading && connected.includes(x.reading))).toEqual([])
    expect(new Set(SDK_RULE_LIST.map(x => x.layer))).toEqual(new Set(['sources', 'reads', 'blocks', 'assembly', 'code']))
  })

  it('counts the measured rules that drift, the biggest first, and says what nothing checks', () => {
    const b = sdkRulesBlock('plugin-rules', spec, sources([r('api_direct', 395), r('api_imports', 272), r('layer_unset', 53), r('hardcoded_ids', 0), r('block_standard', null)]), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '3 of 4', unit: 'drifting', aside: 'of the rules measured' } })
    expect(b.card!.exceptions.map(e => e.aside)).toEqual(['395 files', '272 files', '53 blocks'])
    expect(b.card!.legend!.map(p => [p.label, p.value])).toEqual([['Frame', 6], ['Drifting', 3], ['Probe, no number yet', 10], ['Nothing checks', 2]])
    // The table: what drifts first, then what nothing checks, then what is not measured, then what holds.
    const held = b.rows.map(row => row[1]!.text)
    expect(held.slice(0, 3)).toEqual(['daily scan', 'daily scan', 'daily scan'])
    expect(held.slice(3, 5)).toEqual(['nothing', 'nothing'])
    expect(b.rows.at(-1)![3]).toMatchObject({ text: '0 by construction' })
    expect(b.rows.find(row => row[2]!.text === 'law_scan_ui_block_standard')![3]!.text).toContain('probe unknown to the platform')
  })

  // 2026-12-08 evening, the Owner: the share, not a count of rules, so the card adds up with the SDK card's Standard.
  it('says the share that keeps the rules over every file and block they checked, once the scan sends its wholes', () => {
    const w = (scan: string, value: number, of: number): Reading => ({ name: `law_scan_ui_${scan}`, value, labels: { of: String(of), rule: '2' } })
    const b = sdkRulesBlock('plugin-rules', spec, sources([w('api_direct', 92, 1003), w('api_imports', 209, 816), w('hardcoded_ids', 0, 1093)]), now)
    expect(b.card!.main).toMatchObject({ value: '89.7%', unit: 'keep the rules', aside: '2611 of 2912 · 2 of 3 rules drifting · 11 not in the sum' })
  })

  // 2026-12-09 01:00 CT on PROD: the SDK card left the three rule 1 records out (old scan, no total) while this card
  // counted them as 3 of 7 rules drifting, 395 "files" that were lines: the Standard column and this card disagreed.
  it('a reading counted under another rule version of the scan is no drift and in no sum, as on the SDK card', () => {
    const old = (scan: string, value: number, rule = '1'): Reading => ({ name: `law_scan_ui_${scan}`, value, labels: { rule } })
    const b = sdkRulesBlock('plugin-rules', spec, sources([old('api_direct', 395), old('api_imports', 272, '1, 2'), old('layer_unset', 53), r('hardcoded_ids', 0)]), now)
    expect(b.card!.main).toMatchObject({ value: '0 of 1', unit: 'drifting' })
    expect(b.card!.exceptions).toEqual([])
    const cell = b.rows.find(row => row[2]!.text === 'law_scan_ui_api_direct')![3]!
    expect(cell.text).toBe('395 places · old scan')
    expect(cell.title).toContain("counted by the scan's rule 1, main has 2")
  })

  it('a failed read says why and draws no drift', () => {
    const b = sdkRulesBlock('plugin-rules', spec, sources(null), now)
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: readings: HTTP 502' })
    expect(b.rows.every(row => row[3]!.text === '–')).toBe(true)
  })
})

// 2026-12-08: the SDK page asked 17 reading names; the engine's bus read takes 16 and, given more, read the whole
// readout past its timeout. A longer list is read in parts of 16 and joined.
describe('an evaluation read of more names than the engine takes', () => {
  it('reads in parts of 16 and joins the readings in the order asked', async () => {
    const names = Array.from({ length: 17 }, (_, i) => `r${i}`)
    const def = evaluationRead(7, names, true)
    expect(def.run).toBeDefined()
    const asked: string[] = []
    const body = await def.run!(async r => { const p = (r as EngineRead).params; asked.push(p.name!); return { window: {}, readings: p.name!.split(',').map(name => ({ name, value: 1 })) } })
    expect(asked).toEqual([names.slice(0, EVAL_NAMES_PER_READ).join(','), 'r16'])
    expect(def.parse(body).readings.map(r => r.name)).toEqual(names)
    expect(evaluationRead(7, names.slice(0, 16), true).run).toBeUndefined()
  })

  it('fails, never joins, when the parts answer different windows; the per-day read is split the same way', async () => {
    const names = Array.from({ length: 20 }, (_, i) => `r${i}`)
    let n = 0
    const get = async (r: EngineRead | string) => ({ window: { to: n++ ? '2026-12-09' : '2026-12-08' }, readings: (r as EngineRead).params.name!.split(',').map(name => ({ name, value: 1 })) })
    await expect(evaluationRead(7, names, false).run!(get)).rejects.toThrow('different windows')
    const asked: string[] = []
    await seriesRead(7, names).run!(async r => { asked.push((r as EngineRead).params.series!); return { window: {}, readings: [] } })
    expect(asked).toEqual(['day', 'day'])
  })
})
