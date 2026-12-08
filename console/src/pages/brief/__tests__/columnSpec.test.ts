import { describe, expect, it } from 'vitest'
import { colAttrs, colOf } from '../BriefPage'
import type { Block } from '../briefModel'

// 2026-12-07, widget contract check B (ui-engine, platform f8a706826): brief.css named blocks for their column widths
// ([data-block='line-plan'] td:nth-child(1) …, 47 rules). Each block now declares its columns (Block.cols) and the
// table carries them as data attributes; this holds the mapping the generic rules read.
const block = (cols: Block['cols']): Block => ({ id: 'needs-owner', title: '', columns: ['What', 'Asked by', 'Waiting'], rows: [], source: '', cols })

describe('a block\'s declared columns', () => {
  it('become width, fold and clip attributes', () => {
    const b = block([{ width: '44%', narrow: '40%', role: 'text', wrap: 'any' }, undefined, { wrap: 'nowrap', narrowWrap: 'normal', clip: 'all' }])
    expect(colAttrs(b, 0)).toEqual({ 'data-w': '', 'data-wn': '', 'data-wrap': 'any', style: { '--cw': '44%', '--cwn': '40%' } })
    expect(colAttrs(b, 1)).toEqual({})
    expect(colAttrs(b, 2)).toEqual({ 'data-wrap': 'nowrap', 'data-wrap-n': 'normal', 'data-clip': 'all' })
  })
  it('take their role from the block; the first column is always the entity', () => {
    const b = block([{ role: 'text' }, { role: 'text' }])
    expect([colOf(b, 0), colOf(b, 1), colOf(b, 2)]).toEqual(['entity', 'text', 'num'])
  })
})
