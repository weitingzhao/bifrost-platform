import { describe, expect, it } from 'vitest'
import { buildBlocks } from '../briefModel'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { missOf } from '../alignmentBlocks'

// 2026-12-08, BRIEF-SPEC 5k (Owner: aligning every line to a standard that keeps getting finer is long work and must be
// seen): the block groups law_scan_ui_block_standard's places by line and clause; its number is the reading's own.
const reading = (value: number | null, prev: number | null = null) => ({
  readings: [{ name: 'law_scan_ui_block_standard', value, prev, labels: { of: '603' }, ...(value == null ? { note: 'no record in the window' } : {}) }],
})
const place = (target: string) => ({ repo: 'bifrost-platform', file: 'lobby/ui-blocks.json', line: 1, target, owner: 'ui' })
const places = { ok: true, places: [
  place('11-station/station-services: ask-said'), place('11-station/station-services: tab'), place('11-station/station-skills: ask-said'),
  place('10-cockpit/cockpit-mail: own-card'), place('10-cockpit/cockpit-mail: big'),
], count: 5, truncated: false }
const src = (value: number | null, prev: number | null = null) =>
  ({ evaluation: { ok: true, data: reading(value, prev) }, alignmentPlaces: { ok: true, data: places } }) as unknown as BriefSources

describe('standard alignment', () => {
  it('reads the scanner\'s place names', () => {
    expect(missOf('8-5-ci-brief/ci-needs-owner: own-card')).toEqual({ line: '8-5-ci-brief', block: 'ci-needs-owner', clause: 'own-card' })
    expect(missOf('not a place')).toBeNull()
  })

  it('shows every line\'s misses, most first, with the move since the window before', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=plugin-alignment'), src(5, 9))
    expect(b!.rows.map(r => [r[0]!.text, r[1]!.text, r[2]!.text, r[3]!.text])).toEqual([
      ['11-station', '2', '3', 'ask-said 2, tab 1'],
      ['10-cockpit', '1', '2', 'big 1, own-card 1'],
    ])
    expect(b!.rows[0]![0]!.href).toBe('#brief?b=plugin-alignment&line=11-station')
    expect(b!.card!.main.value).toBe('5')
    expect(b!.card!.say).toMatch(/3 blocks miss part of the widget standard · 4 fewer than the window before/)
    expect(b!.card!.state).toBe('watch')
  })

  it('cut to a line, lists that line\'s blocks and the clauses each misses', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=plugin-alignment&line=11-station'), src(5))
    expect(b!.rows.map(r => r[3]!.text)).toEqual(['ask-said, tab', 'ask-said'])
    expect(b!.card!.main.value).toBe('3')
  })

  it('says not measured when the scan has sent nothing, never 0', () => {
    const [b] = buildBlocks(parseBriefHash('#brief?b=plugin-alignment'), src(null))
    expect(b!.card!.state).toBe('unmeasured')
    expect(b!.card!.say).toMatch(/no record in the window/)
  })
})
