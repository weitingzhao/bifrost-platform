import { describe, expect, it } from 'vitest'
import { OPEN_MAX, briefHash, opensInPlace, parseBriefHash, toggleOpen } from '../briefSpec'
import { briefText } from '../briefText'
import { buildBlocks } from '../briefModel'
import type { BriefSources } from '../briefCells'

/*
 * 2026-12-07, Foundation 地图's design for card pages (asked while the map group was tried on 5194): a click opens a
 * card's own block table in place, under its row; at most two at once, a third closes the oldest; the address keeps
 * which are open (open=), so a reload or a shared link shows the same; the text face writes them too. Boards (plan,
 * ci) do not open in place (决定 2026-12-06). These cases hold the address, the toggle and the text face.
 */

const MAP = '#brief?preset=map&line=0-2-catalog'

describe('open= on a page of cards', () => {
  it('keeps the cards opened, oldest first, and writes them back', () => {
    const s = parseBriefHash(`${MAP}&open=map-domains,map-checks`)
    expect(s.open).toEqual(['map-domains', 'map-checks'])
    expect(s.ignored).toBe(0)
    expect(briefHash(s)).toBe(`${MAP}&open=map-domains,map-checks`)
    // None open: nothing written, no field.
    const none = parseBriefHash(MAP)
    expect(none.open).toBeUndefined()
    expect(briefHash(none)).toBe(MAP)
  })

  it('leaves out a card not on the page, and keeps at most OPEN_MAX', () => {
    const s = parseBriefHash(`${MAP}&open=map-domains,ci-rhythm,map-checks,map-inventory`)
    expect(s.ignored).toBe(1)
    expect(s.open).toHaveLength(OPEN_MAX)
    expect(s.open).toEqual(['map-checks', 'map-inventory'])
  })

  it('boards do not open in place: plan and ci', () => {
    const ci = parseBriefHash('#brief?preset=ci&open=ci-rhythm')
    expect(opensInPlace(ci)).toBe(false)
    expect(ci.open).toBeUndefined()
    expect(ci.ignored).toBe(1)
    expect(opensInPlace(parseBriefHash('#brief?preset=plan&line=3-4-verify-release-ci'))).toBe(false)
    expect(opensInPlace(parseBriefHash('#brief?preset=station'))).toBe(true)
    expect(opensInPlace(parseBriefHash('#brief?b=map-domains'))).toBe(false)
  })

  it('a click opens, again closes, a third closes the oldest', () => {
    expect(toggleOpen([], 'map-domains')).toEqual(['map-domains'])
    expect(toggleOpen(['map-domains'], 'map-domains')).toEqual([])
    expect(toggleOpen(['map-domains', 'map-checks'], 'map-off-map')).toEqual(['map-checks', 'map-off-map'])
    expect(toggleOpen(['map-domains', 'map-checks'], 'map-domains')).toEqual(['map-checks'])
  })

  it('the text face writes the opened blocks after the cards, in the order opened', () => {
    const s = parseBriefHash(`${MAP}&open=map-checks,map-domains&as=text`)
    const src = { evaluation: { ok: true, data: { readings: [] } }, mapStatus: { ok: false, reason: 'HTTP 503' }, mapPool: { ok: false, reason: 'HTTP 503' }, mapIndex: { ok: false, reason: 'HTTP 503' }, mapOffPool: { ok: false, reason: 'HTTP 503' } } as BriefSources
    const text = briefText(s, buildBlocks(s, src), 'Read Dec 7, 1:00 PM CT · the last 7 whole days')
    const opened = text.slice(text.indexOf('## Opened under the cards'))
    expect(opened).not.toBe(text)
    expect(opened.indexOf('## Class checks')).toBeGreaterThan(0)
    expect(opened.indexOf('## Domain lights')).toBeGreaterThan(opened.indexOf('## Class checks'))
    // Without open= there is no such part.
    const plain = parseBriefHash(`${MAP}&as=text`)
    expect(briefText(plain, buildBlocks(plain, src), 'Read Dec 7, 1:00 PM CT')).not.toContain('Opened under the cards')
  })

  // 2026-12-07, Foundation 地图's check of 986c54b41: as=text cut the opened domain lights at 12 rows ("+2 more rows"),
  // so an agent never saw owner and ui. An opened table is written whole.
  it('the text face writes an opened table whole', () => {
    const light = (value: string) => ({ value, why: value })
    const ids = Array.from({ length: 14 }, (_, i) => `d${String(i).padStart(2, '0')}`)
    const status = { version: 1, domains: ids.map(id => ({ id, overall: 'good', alive: light('good'), interfaces: light('good'), boundary: light('good'), fresh: light('good') })), checks: [], inventory: [] }
    const s = parseBriefHash(`${MAP}&open=map-domains&as=text`)
    const src = { evaluation: { ok: true, data: { readings: [] } }, mapStatus: { ok: true, data: status }, mapPool: { ok: false, reason: 'HTTP 503' }, mapIndex: { ok: false, reason: 'HTTP 503' }, mapOffPool: { ok: false, reason: 'HTTP 503' } } as BriefSources
    const opened = briefText(s, buildBlocks(s, src), 'Read Dec 7, 1:00 PM CT').split('## Opened under the cards')[1]!
    expect(opened).toContain('d13')
    expect(opened).not.toContain('more row')
  })
})
