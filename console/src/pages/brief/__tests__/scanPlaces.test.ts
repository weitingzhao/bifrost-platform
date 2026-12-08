import { describe, expect, it } from 'vitest'
import type { BriefSources, Reading } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { owedBlock } from '../owedBlocks'
import { readScanPlaces, scanPlacesOneOf, scanPlacesPath } from '../scanPlaces'

// 2026-12-08, 10-cockpit/I113 (task m_01M9A8222803): the owed page's scan rows said a count and a repository, never
// where; GET /readings/law-scan/places (platform 526f4e9eb) lists the places.

const NOW = Date.parse('2026-12-08T12:00:00Z')
const scan = (name: string, value: number): Reading =>
  ({ name, value, status: 'ok', unit: 'count', labels: { by_repo: `bifrost-platform ${value}` }, definition: { version: '3', rule: 'A stock: days do not add up.' } })
const place = (i: number) => ({ repo: 'bifrost-platform', file: `console/src/a${i}.ts`, line: 10 + i, target: 'hardcoded-id', owner: 'ui', commit: 'abcdef1234567' })
const src = (over: Partial<BriefSources>): BriefSources => ({
  evaluation: { ok: true, data: { readings: [scan('law_scan_ui_hardcoded_ids', 7)] } },
  debt: { ok: true, data: { measured: true, domains: ['ui'], entries: [] } },
  ...over,
})
const cells = (b: ReturnType<typeof owedBlock>) => (b.card?.table?.rows ?? []).map(r => r.cells.map(c => c.text).join('|'))

describe('the places behind a scan row', () => {
  it('asks the route by scan and window', () => {
    expect(scanPlacesPath('law_scan_ui_hardcoded_ids', 7)).toBe('/api/v1/readings/law-scan/places?scan=ui_hardcoded_ids&days=7')
  })

  it('lists the first five as repo/file:line, then how many more', () => {
    const data = { law_scan_ui_hardcoded_ids: { ok: true as const, places: [0, 1, 2, 3, 4, 5].map(place), count: 7, truncated: false } }
    const b = owedBlock('owed-list', parseBriefHash('#brief?preset=owed&line=10-cockpit'), src({ scanPlaces: { ok: true, data } }), null, NOW)
    const rows = cells(b)
    // The row writes file:line alone, so a narrow cell keeps them; its title keeps the whole path (390, 12-08).
    expect(rows).toContain('|↳ a0.ts:10|ui||hardcoded-id')
    expect(b.card?.table?.rows.find(r => r.cells?.[1]?.text.includes('a0.ts'))?.cells[1]?.title).toContain('bifrost-platform/console/src/a0.ts:10')
    expect(rows.some(r => r.includes('a5.ts'))).toBe(false)
    expect(rows).toContain('|+2 more places|||')
    expect(String(b.rows[b.rows.length - 1]![4]!.text)).toContain('at bifrost-platform/console/src/a0.ts:10')
  })

  it('says unknown when the places were not read, never an empty list', () => {
    const b = owedBlock('owed-list', parseBriefHash('#brief?preset=owed&line=10-cockpit'), src({ scanPlaces: { ok: false, reason: 'HTTP 404' } }), null, NOW)
    expect(cells(b)).toContain('|places: unknown|||')
    const one = scanPlacesOneOf({ status: 'unmeasured', note: 'no record in the window', places: [] })
    expect(one).toEqual({ ok: false, why: 'unmeasured: no record in the window' })
  })

  it('reads each scan on its own: one that fails is that scan\'s reason', async () => {
    const got = await readScanPlaces(['law_scan_debt', 'law_scan_words'], 1, async path => {
      if (path.includes('scan=debt')) throw new Error('HTTP 500')
      return { status: 'ok', places: [place(1), { file: 'x' }], repos: [{ count: 3, truncated: true }] }
    })
    expect(got.law_scan_debt).toEqual({ ok: false, why: 'HTTP 500' })
    expect(got.law_scan_words).toMatchObject({ ok: true, count: 3, truncated: true })
    expect((got.law_scan_words as { places: unknown[] }).places).toHaveLength(1)
  })
})
