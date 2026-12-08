import { describe, expect, it } from 'vitest'
import { briefHash, parseBriefHash } from '../briefSpec'
import { kindOf, reporterOf, viewHref } from '../headWhere'
import { briefCards } from '../briefCards'
import { UI_PRESETS } from '../blockRegistry'
import type { CardSummary } from '../cards/cardTypes'

// 2026-12-08, task m_01M9A68V24 (Widget shell line, Owner 12-08): a widget opened from a summary had only the lobby
// to go back to, and a block's own range (area-base) could only ride on line=, which made the head name a line.

describe('widget breadcrumb and block scope', () => {
  it('reads scope= as the block\'s own range, not a line', () => {
    const s = parseBriefHash('#brief?b=line-capabilities&scope=area-base')
    expect(s.ignored).toBe(0)
    expect(s.scope).toBe('area-base')
    expect(reporterOf(s)).toBeNull()
    expect(briefHash(s)).toContain('scope=area-base')
  })

  it('leads a widget back to the summary it came from', () => {
    const k = kindOf(parseBriefHash('#brief?b=line-capabilities&from=architecture'))
    expect(k?.level).toBe('widget')
    expect(k?.up).toEqual({ name: 'Architecture', href: UI_PRESETS.find(p => p.id === 'architecture')!.url })
    expect(kindOf(parseBriefHash('#brief?b=line-capabilities&from=foundation'))?.up?.name).toBe('Foundation')
  })

  it('falls back to the first preset that lists the block, and ignores an unknown from=', () => {
    const s = parseBriefHash('#brief?b=line-capabilities&from=nope')
    expect(s.ignored).toBe(1)
    expect(s.from).toBeUndefined()
    expect(kindOf(s)?.up?.name).toBe('Architecture')
  })

  it('gives a preset page\'s card links from=', () => {
    // map: a preset with no plan cards, so it builds without a line's ledger.
    const s = parseBriefHash('#brief?preset=map')
    const card = { id: 'map-off-map', title: 'Off the map', href: '#brief?b=map-off-map' } as unknown as CardSummary
    const out = briefCards(s, [{ id: 'map-off-map', card } as never], Date.now())
    expect(out?.cards.find(c => c.id === 'map-off-map')?.href).toBe('#brief?b=map-off-map&from=map')
  })
})

// 2026-12-08, task m_01M9A7DXAD (Widget shell line, Owner 12-08): as=text had no way in from a widget's head and no
// way back from the text.
describe('page and text views of one address', () => {
  it('goes to the text and back to the same view', () => {
    const page = parseBriefHash('#brief?b=line-capabilities&line=0-2-catalog')
    const text = viewHref(page, 'text')
    expect(text).toContain('as=text')
    const back = parseBriefHash(viewHref(parseBriefHash(text), 'page'))
    expect(back.as).toBe('page')
    expect(briefHash(back)).toBe(briefHash(page))
  })
})
