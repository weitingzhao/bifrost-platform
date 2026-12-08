import { describe, expect, it } from 'vitest'
import { FOUNDATION_DOMAINS, FOUNDATION_LINE, FOUNDATION_NOT_SERVED, foundationBlock } from '../foundationBlocks'
import type { BriefSources } from '../briefCells'
import { parseBriefHash } from '../briefSpec'
import { briefPlan } from '../briefText'

// Source: SDK visibility plan 2026-12-07 §2.2 and §3 (Foundation's blocks: two faces, an off-map reading on each).
const light = (value: string, why = 'w') => ({ value, why })
const row = (id: string, alive = 'good') => ({ id, overall: alive, alive: light(alive, '2 short of replicas'), interfaces: light('good'), boundary: light('good'), fresh: light('good') })
const pair = (from: string, to: string, unregistered = 0, wrong_way = false) => ({ kind: 'import', from, to, imports: 2, prod_imports: 2, test_imports: 1, events: 0, registered: 2 - unregistered, unregistered, wrong_way })
const status = (alive = 'good', refs: unknown = [pair('assembly', 'plan'), pair('delivery', 'verification', 1)]) => ({
  ok: true as const,
  data: {
    version: 1, domains: [row('foundation', alive), row('assembly'), row('delivery', 'bad')], references: refs, references_to_base: 338,
    inventory: [{ repo: 'bifrost-platform', measured: true, total: 10, on_map: 8, off_map: 2, gap: 0, entries: 2, commit: 'c' }],
    off_map_by_domain: { unclaimed: 3 },
  },
})
const src = (o: Record<string, unknown>) => o as unknown as BriefSources

describe('foundation blocks', () => {
  it('takes its line and domains from the registry', () => {
    expect(FOUNDATION_LINE).toBe('0-foundation-decouple')
    expect(FOUNDATION_DOMAINS).toEqual(['foundation', 'assembly'])
  })

  it('opens alone, as a card, and reads what it needs', () => {
    for (const hash of ['#brief?b=foundation-conclusion', '#brief?b=foundation-conclusion@S', '#brief?b=foundation-walls@M']) {
      const plan = briefPlan(parseBriefHash(hash))
      expect(plan.foundationStatus, hash).toBe(true)
    }
    expect(briefPlan(parseBriefHash('#brief?b=foundation-conclusion')).capabilities).toBe(true)
  })

  it('counts only its own domains\' lights and the pairs that touch them', () => {
    const b = foundationBlock('foundation-conclusion', src({ foundationStatus: status('problem') }))
    expect(b.card!.main).toMatchObject({ value: '1', unit: 'not good' })
    expect(b.card!.state).toBe('watch')
    expect(b.lead).toContain('foundation alive problem: 2 short of replicas')
    expect(b.lead).toContain('walls hold')
    expect(b.lead).not.toContain('delivery')
  })

  it('says the same off-map numbers on the card and in the table, and lists what no read serves', () => {
    const b = foundationBlock('foundation-conclusion', src({ foundationStatus: status() }))
    const off = '2 files of bifrost-platform on no row · 3 off-map entries nobody claimed'
    expect(b.card!.side).toEqual(['Interface: not read', `Off the map: ${off}.`])
    expect(b.rows.find(r => r[0]!.text === 'Off the map')![1]!.text).toBe(off)
    expect(b.card!.owed).toEqual(FOUNDATION_NOT_SERVED.map(x => x.what))
    expect(b.rows.some(r => r[0]!.text === 'Opens')).toBe(false)
    const read = { ok: true as const, data: { lines: [{ seat: '0-foundation-decouple', domains: ['foundation'], counts: { routes: 85, tools: 32, actions: 5, events: 5, storage: 2, flagged: 4 } }] } }
    const withCaps = foundationBlock('foundation-conclusion', src({ foundationStatus: status(), capabilities: read }))
    expect(withCaps.card!.side![0]).toBe('Interface: 85 routes · 32 MCP tools · 5 actions · 4 flagged')
    expect(b.card!.main.value).toBe('0')
  })

  it('shows the assembly bypass total and its domains, unmeasured when the readout has no point', () => {
    const evaluation = { ok: true as const, data: { readings: [
      { name: 'server_assembly_bypass', value: 7, unit: 'count' },
      { name: 'server_assembly_bypass', labels: { domain: 'plan' }, value: 5 },
      { name: 'server_assembly_bypass', labels: { domain: 'approvals' }, value: 2 },
    ] } }
    const b = foundationBlock('foundation-conclusion', src({ foundationStatus: status(), evaluation }))
    const cell = b.rows.find(r => r[0]!.text === 'Assembly bypass')![1]!
    expect(cell).toMatchObject({ text: '7 server imports past */assembly (aim 0)', sub: 'plan 5 · approvals 2', tone: 'down' })
    const none = foundationBlock('foundation-conclusion', src({ foundationStatus: status(), evaluation: { ok: true, data: { readings: [{ name: 'server_assembly_bypass', value: null, note: 'the map has kept no status yet' }] } } }))
    expect(none.rows.find(r => r[0]!.text === 'Assembly bypass')![1]!).toMatchObject({ tone: 'muted', title: 'the map has kept no status yet' })
  })

  it('is unknown, never 0, when a read gave nothing', () => {
    const none = foundationBlock('foundation-conclusion', src({}))
    expect(none.card!.state).toBe('unmeasured')
    expect(none.card!.main.value).toBe('unknown')
    expect(none.card!.side!).toEqual(['Interface: not read', expect.stringContaining('not measured')])
    const walls = foundationBlock('foundation-walls', src({ foundationStatus: status('good', null) }))
    expect(walls.card!.state).toBe('unmeasured')
    expect(walls.empty).toContain('domain graph was not measured')
  })

  it('puts a broken pair first and says why', () => {
    const b = foundationBlock('foundation-walls', src({ foundationStatus: status('good', [pair('assembly', 'plan'), pair('foundation', 'delivery', 0, true), pair('delivery', 'verification', 1)]) }))
    expect(b.rows.map(r => r[0]!.text)).toEqual(['foundation → delivery', 'assembly → plan'])
    expect(b.card!.main).toMatchObject({ value: '1', unit: 'of 2 pairs broken' })
    expect(b.card!.exceptions[0]).toMatchObject({ text: 'foundation → delivery', aside: 'up the tiers' })
  })
})
