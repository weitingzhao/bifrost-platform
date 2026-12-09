import { describe, expect, it } from 'vitest'
import { CI_NOW, READY_QUEUE_SOURCE, WINDOW_SOURCE, ciNow, ciNowBlock } from '../ciNowBlock'
import { sourceKey } from '../blockSource'
import { UI_PRESETS } from '../blockRegistry'
import { bandsOf } from '../BandsView'
import { parseBriefHash, briefHash } from '../briefSpec'
import type { BriefSources } from '../briefModel'

const AT = '2026-12-09T23:00:00Z'
const ok = (data: unknown) => ({ ok: true as const, data })
const runs = (pipeline: string, list: unknown[] = []) => ok({ pipeline, generated_at: AT, runs: list })
function src(over: Record<string, unknown> = {}): BriefSources {
  const all: Record<string, unknown> = { [sourceKey(READY_QUEUE_SOURCE.name)]: ok({ as_of: AT, repos: [] }), [sourceKey(WINDOW_SOURCE.name)]: ok({ open: false, queue: [] }) }
  for (const s of CI_NOW.sources!) if (!(sourceKey(s.name) in all)) all[sourceKey(s.name)] = runs(`bifrost-${s.name.replace('ci-now-', '')}`)
  return { ...all, ...over } as unknown as BriefSources
}
const queue = ok({ as_of: AT, repos: [{ repo: 'bifrost-platform', waiting: [
  { branch: 'ready/a', head: 'aaaaaaaaaa', title: 'A', state: 'ci_running', pushed_at: '2026-12-09T22:50:00Z' },
  { branch: 'ready/b', head: 'bbbbbbbbbb', title: 'B', state: 'ci_green', pushed_at: '2026-12-09T22:30:00Z' },
] }] })

describe('CI right now', () => {
  it('puts each thing at one step, a branch in CI not queued a second time, the longest wait first', () => {
    const s = src({ [sourceKey(READY_QUEUE_SOURCE.name)]: queue, [sourceKey('ci-now-ci-platform')]: runs('bifrost-ci-platform', [{ name: 'r1', revision: 'aaaaaaaaaa', start_time: '2026-12-09T22:54:00Z' }, { name: 'r0', start_time: '2026-12-09T22:00:00Z', completion_time: '2026-12-09T22:10:00Z' }]),
      [sourceKey('ci-now-deliver-platform')]: runs('bifrost-deliver-platform', [{ name: 'd1', revision: 'cccccccccccc', start_time: '2026-12-09T22:57:00Z' }]) })
    const m = ciNow(s)
    expect(m.queued.map(g => [g.what, g.wait])).toEqual([['platform · b', 1800]])
    expect(m.ci.map(g => [g.what, g.wait])).toEqual([['platform · a', 360]])
    expect(m.releasing.map(g => g.what)).toEqual(['platform STG · ccccccccc'])
    const c = ciNowBlock('ci-now', parseBriefHash('#brief?b=ci-now'), s).card!
    expect(c.main).toMatchObject({ value: '3', aside: 'longest so far 30m, platform · b' })
    expect(c.gauge).toBeUndefined()
  })

  it('names a source not read, and reads no zero from it (LAW-8)', () => {
    const none = src()
    expect(ciNowBlock('ci-now', parseBriefHash('#brief?b=ci-now'), none).card!).toMatchObject({ state: 'clear', main: { value: '0' } })
    const bad = src({ [sourceKey('ci-now-ci-infra')]: { ok: false, reason: 'HTTP 503' } })
    const c = ciNowBlock('ci-now', parseBriefHash('#brief?b=ci-now'), bad).card!
    expect(c).toMatchObject({ state: 'unmeasured', main: { value: '–' } })
    expect(c.notMeasured![0]).toContain('infra')
  })
})

// 2026-12-09, owner_said aeb2ae4c: a page is read by the kind of question, and a widget is in one kind only.
describe('CI/CD bands', () => {
  it('opens Now, Health, Build, Debt, each card in one band, and the address keeps the band picked', () => {
    const p = UI_PRESETS.find(x => x.id === 'ci')!
    expect(p.groups!.map(g => g.kind)).toEqual(['now', 'health', 'build', 'debt'])
    const all = p.groups!.flatMap(g => g.blocks)
    expect(new Set(all).size).toBe(all.length)
    expect([...all].sort()).toEqual(p.blocks.filter(b => b !== 'ci-conclusion').sort())
    const spec = parseBriefHash('#brief?preset=ci&band=debt')
    expect(spec).toMatchObject({ band: 'debt', ignored: 0 })
    expect(briefHash(spec)).toContain('band=debt')
    expect(bandsOf(spec, [])!).toHaveLength(4)
    expect(bandsOf(parseBriefHash('#brief?preset=bus'), [])).toBeNull()
  })
})
