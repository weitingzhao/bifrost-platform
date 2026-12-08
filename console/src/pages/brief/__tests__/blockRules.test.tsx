// Provenance: sdk-widget-shell/I19 (task m_01M9BPVRNECVYV36A7356F1R0K, 2026-12-08): sdk-map-ui measured the text
// face of line-capabilities at 7.4 KB, about 2.6 KB of it the same definitions on every read. A block's rules go in
// one pointer line unless the address asks for them whole (rules=1), and fold with the notes on the page.
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type Block, briefDigest, rulesWithReadings } from '../briefModel'
import { briefHash, parseBriefHash } from '../briefSpec'
import { BlockView } from '../BriefPage'

const fake: Block = {
  id: 'line-capabilities',
  title: 'What each line opens',
  columns: ['Line', 'Routes'],
  rows: [[{ text: '0-2-catalog' }, { text: '46' }]],
  notes: ['3 lines: not read here'],
  rules: ['A route counts once per line, under the line that owns its domain.', 'Names are the seat ids of charters/seats.yaml.'],
  source: 'GET /api/v1/capabilities',
}

describe('block rules in the text face', () => {
  it('says one line pointing at the rules when the address does not ask for them', () => {
    const spec = parseBriefHash('#brief?b=line-capabilities&as=text')
    expect(spec.rules).toBe(false)
    const text = briefDigest('head', [fake], 12, spec.rules)
    expect(text).toContain('rules: 2 lines, read whole with #brief?b=line-capabilities&rules=1 (get_brief rules=true)')
    expect(text).not.toContain('A route counts once per line')
    // After the notes, as the task asks.
    expect(text.indexOf('rules: 2 lines')).toBeGreaterThan(text.indexOf('note: 3 lines'))
  })

  it('gives every rule whole with rules=1, and the address keeps it', () => {
    const spec = parseBriefHash('#brief?b=line-capabilities&rules=1&as=text')
    expect(spec.rules).toBe(true)
    expect(briefHash(spec)).toContain('rules=1')
    const text = briefDigest('head', [fake], 12, spec.rules)
    expect(text).toContain('rule: A route counts once per line, under the line that owns its domain.')
    expect(text).toContain('rule: Names are the seat ids of charters/seats.yaml.')
    expect(text).not.toContain('read whole with')
  })

  it('adds nothing for a block with no rules', () => {
    expect(briefDigest('head', [{ ...fake, rules: undefined }], 12, false)).not.toContain('rules:')
  })
})

describe('block rules on the page', () => {
  it('folds every rule under How it is measured, after the notes', () => {
    render(<BlockView block={fake} days={7} />)
    const fold = screen.getByText(/How it is measured/).closest('details')!
    const lines = [...fold.querySelectorAll('p')].map(p => p.textContent)
    expect(lines.indexOf('3 lines: not read here')).toBeGreaterThanOrEqual(0)
    expect(lines.indexOf('A route counts once per line, under the line that owns its domain.')).toBeGreaterThan(lines.indexOf('3 lines: not read here'))
    expect(lines).toContain('Names are the seat ids of charters/seats.yaml.')
  })
})

describe('rules carry no reading', () => {
  it('passes rules with no number the block shows', () => {
    expect(rulesWithReadings(fake)).toEqual([])
  })

  it('catches a rule that repeats a number from a cell or a figure (positive control)', () => {
    const slipped = { ...fake, figures: [{ value: '128', label: 'tools' }], rules: ['46 routes are counted here.', 'Of 128 tools, each counts once.', 'A route counts once.'] }
    expect(rulesWithReadings(slipped)).toEqual(['46 routes are counted here.', 'Of 128 tools, each counts once.'])
  })

  it('reads no number in a path or an address (sdk-map-ui 12-08: the 1 of /api/v1 matched a cell)', () => {
    const paths = { ...fake, figures: [{ value: '1', label: 'gaps' }, { value: '3', label: 'lines' }], rules: ['Routes under /api/v1/agentrt count for the agent runtime.', 'See https://ops.bifrost.lan/#brief?days=1 for the window.', 'A share of 3/5 is a ratio, not a path.'] }
    // The ratio still counts: only a slash followed by a letter starts a path.
    expect(rulesWithReadings(paths)).toEqual(['A share of 3/5 is a ratio, not a path.'])
  })
})
