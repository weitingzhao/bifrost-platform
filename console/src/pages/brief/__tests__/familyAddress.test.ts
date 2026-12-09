import { describe, expect, it } from 'vitest'
import { briefCards } from '../briefCards'
import type { Block } from '../briefModel'
import { briefHash, parseBriefHash } from '../briefSpec'

// 2026-12-07, widget contract point 7 (MCP/skill widget review, item 5: 30 of 72 blocks could not be opened by address):
// b=<id>@<family> opens one block alone in that family; a family the block does not declare is counted as ignored.
describe('b=<id>@<family>', () => {
  it('draws a card in the family the address names and writes it back', () => {
    const spec = parseBriefHash('#brief?b=compute-conclusion@M')
    expect([spec.cards, spec.drawIn, spec.ignored]).toEqual([['compute-conclusion'], { 'compute-conclusion': 'M' }, 0])
    expect(briefHash(spec)).toBe('#brief?b=compute-conclusion@M')
  })
  it('keeps @s as the card in its own family', () => {
    const spec = parseBriefHash('#brief?b=compute-conclusion@s')
    expect([spec.cards, spec.drawIn]).toEqual([['compute-conclusion'], undefined])
  })
  it('ignores a family the block does not declare and keeps its own', () => {
    const spec = parseBriefHash('#brief?b=map-off-map@XL')
    expect([spec.cards, spec.drawIn, spec.ignored]).toEqual([['map-off-map'], undefined, 1])
  })
  it('opens ci-runs as a card at S and at XL, and its table bare', () => {
    // 2026-12-09, block standard v2.0: ci-runs works its own card out; a block that did not bring one takes the default S face.
    const s = parseBriefHash('#brief?b=ci-runs@S')
    expect([s.cards, s.cardOnly, s.blocks]).toEqual([['ci-runs'], ['ci-runs'], ['ci-runs']])
    const block: Block = { id: 'ci-runs', title: 'CI runs', columns: ['Pipeline'], rows: [[{ text: 'ci-platform' }]], source: '' }
    expect(briefCards(s, [block])?.cards.map(c => [c.id, c.family])).toEqual([['ci-runs', 'S']])
    const xl = parseBriefHash('#brief?b=ci-runs@XL')
    expect([xl.cards, xl.blocks]).toEqual([['ci-runs'], ['ci-runs']])
    expect(parseBriefHash('#brief?b=ci-runs').cards).toBeNull()
  })
  it('sets the named family on the card the block worked out', () => {
    const spec = parseBriefHash('#brief?b=compute-conclusion@L')
    const card = { id: 'compute-conclusion', name: 'Compute', scope: '', at: null, every: '', href: '', source: 'system' as const, size: 's' as const, family: 'S' as const, exceptions: [], main: { value: '1' }, say: '', state: 'clear' as const }
    const block = { id: 'compute-conclusion', title: 'Compute', columns: [], rows: [], source: '', card } as unknown as Block
    expect(briefCards(spec, [block])?.cards[0].family).toBe('L')
  })
  // 2026-12-07, widget shell line's check of every block at every family: nine sections drawn inside the CI page or
  // line-plan (opened by part=) could not be opened by b=<id>.
  // 2026-12-09: the plan's sections plan-goal, plan-candidates and plan-changed are cards now (b=plan-goal@S); a CI
  // section is still opened as its page and has no S face.
  it('opens a section as its page with part=, and its S as its own card', () => {
    const xl = parseBriefHash('#brief?b=ci-worse@XL')
    expect([xl.blocks, xl.ciPart, xl.ignored]).toEqual([['ci-highlights', 'ci-runs', 'ci-duration', 'ci-queue', 'ci-failures'], ['worse'], 0])
    expect(briefHash(parseBriefHash('#brief?b=line-plan&line=10-cockpit&part=goal'))).toBe('#brief?b=line-plan&line=10-cockpit&part=goal')
    expect(parseBriefHash('#brief?b=plan-changed@S&line=10-cockpit').cards).toEqual(['plan-changed'])
    // A CI section is a block too (ciSections.ts): its S opens its own card, its bare address and XL the page.
    const s = parseBriefHash('#brief?b=ci-worse@S')
    expect([s.cards, s.ciPart, s.ignored]).toEqual([['ci-worse'], null, 0])
    expect(parseBriefHash('#brief?b=ci-worse').ciPart).toEqual(['worse'])
  })
  // 2026-12-07, UI 秘书 for 10-cockpit/I110 (Owner wants an API/MCP/widget review window, owner_said 1b2960fe): a
  // preset with plain: S draws its blocks that have no summary in the default S face; the presets without it are drawn as before.
  it('a preset with plain: S takes its plain blocks as default S cards, one without it is drawn as before', () => {
    const arch = parseBriefHash('#brief?preset=architecture&line=10-cockpit')
    expect(arch.cards).toEqual(expect.arrayContaining(['services-tools', 'lines-plan', 'ci-conclusion', 'map-conclusion']))
    expect([arch.ignored, arch.cardOnly.includes('services-tools')]).toEqual([0, true])
    expect(briefHash(arch)).toBe('#brief?preset=architecture&line=10-cockpit')
    const station = parseBriefHash('#brief?preset=station')
    expect([station.cards, station.ignored]).toEqual([['station-conclusion', 'station-desk', 'station-doorbell', 'station-hints', 'station-lines', 'services-current', 'services-reach', 'services-gaps', 'station-law-text', 'services', 'services-can', 'services-lines', 'services-users', 'services-outcomes'], 0])
  })
})

