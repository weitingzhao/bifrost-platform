import { describe, expect, it } from 'vitest'
import { Briefcase, User, Wrench } from 'lucide-react'
import { HUE_FLOOR, domainHue, domainHues, faceOf, ringOf, roleIcon } from '../crewFace'
import type { Person } from '@/pages/shell/crew/crewModel'

// Design delivered AgentTile and SignalBars (bifrost-ui 3c23fc23, 0.103.0) on the Console line's spec of 2026-12-03:
// domain hue tint, role icon, state ring, dashed outline when the model is not known, the model's rung as bars.
const person = (over: Partial<Person>): Person => ({
  seat: 's', kind: 'owner', addresses: [], awake: { value: 'awake' }, doing: null, domainId: 'compute', domainName: 'Compute',
  name: 'Compute', depth: 0, live: null, status: null, asksWaiting: [], asksOut: [], lastSign: null, ...over,
} as Person)

describe('crew face', () => {
  it('gives a domain the same hue every time and no domain none', () => {
    expect(domainHue('compute')).toBe(domainHue('compute'))
    expect(domainHue('compute')).not.toBe(domainHue('audit'))
    expect(domainHue('compute')! >= 0 && domainHue('compute')! < 360).toBe(true)
    expect(domainHue('')).toBeUndefined()
    // 2026-12-04, design review on STG 03a0ddc3e: the No domain group (outside) took hue 95, a yellow near warn.
    expect(domainHue('outside')).toBeUndefined()
    expect(domainHues(['outside', 'plan']).has('outside')).toBe(false)
    // 2026-12-04, design review of 93464cfd3: a hashed hue in the red or amber band read as a fail or warn tint.
    for (const id of ['plan', 'audit', 'compute', 'delivery', 'console', 'coordination', 'legislation', 'memory', 'research', 'trade', 'x', 'yy', 'zzz'])
      expect(domainHue(id)! >= HUE_FLOOR && domainHue(id)! < 360).toBe(true)
  })
  it('draws the role, the ring from the live turn, and a model not reported as unknown', () => {
    expect(roleIcon({ kind: 'owner', standing: 'department', harness: 'claude' })).toBe(Briefcase)
    expect(roleIcon({ kind: 'temporary', harness: 'codex' })).toBe(Wrench)
    expect(roleIcon({ kind: 'owner', harness: 'human' })).toBe(User)
    // 2026-12-04, design review on PROD b59855866: a state not read drew no ring, the same as asleep (ui 0.104.0 ring).
    expect([ringOf('run'), ringOf('warn'), ringOf('unknown'), ringOf(undefined)]).toEqual(['run', 'warn', 'unknown', 'none'])
    const silent = faceOf(person({ harness: 'claude' }))
    expect(silent).toMatchObject({ unknown: true, tier: null, label: 'Compute · model not known' })
  })
  it('takes the bars from the model the session reported; a human has no model and is not unknown', () => {
    const f = faceOf(person({ harness: 'claude', live: { model: 'claude-opus-5-5' } as Person['live'] }))
    expect(f.unknown).toBe(false)
    expect(f.tier).toMatchObject({ vendor: 'claude', rung: 3, of: 4 })
    expect(f.label).toContain('Compute · ')
    expect(faceOf(person({ harness: 'human', name: 'Owner' }))).toMatchObject({ unknown: false, tier: null, label: 'Owner' })
  })
})

// 2026-12-04, design review on STG b59855866: hashed hues bunched in 120–155, so four domains read as one colour.
it('domain hues by order stay apart and out of red and amber', () => {
  const ids = ['owner-x', 'foundation', 'legislation', 'lineage', 'ci', 'plan', 'audit', 'delivery', 'console', 'compute', 'memory', 'research']
  const hues = domainHues(['', 'none', ...ids, 'plan'])
  expect([...hues.keys()]).toEqual(ids)
  const hs = [...hues.values()]
  for (const h of hs) expect(h >= HUE_FLOOR && h < 360).toBe(true)
  const sorted = [...hs].sort((a, b) => a - b)
  const gaps = sorted.slice(1).map((h, i) => h - sorted[i])
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(12)
  for (let i = 1; i < hs.length; i++) expect(Math.abs(hs[i] - hs[i - 1])).toBeGreaterThanOrEqual(30)
})

