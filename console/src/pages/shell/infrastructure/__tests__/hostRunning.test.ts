import { describe, expect, it } from 'vitest'
import type { LineageResponse } from '@/api/lineage'
import { hostRunning } from '../hostRunning'

// Hosts › Operator plane shows what a Mac runs against main (LANE-UIDESIGN, 2026-12-03): the runner reports a sha12
// version (PROD bridge read: primary ce4f45c0536f) and the lineage graph lists main newest first.

const c = (sha: string, subject = `s ${sha}`) => ({ sha: sha.padEnd(40, '0'), subject, at: '2026-12-03T15:00:00Z' })
const lineage = (main: string[]): LineageResponse => ({ generated_at: '2026-12-03T16:00:00Z', since: '', days: 14, reachability: 'ok', threads: [], coverage: [], releases: [], errors: [],
  graph: [{ repo: 'bifrost-platform', default: 'main', main: main.map(s => c(s)), branches: [], markers: [] }] })

describe('hostRunning', () => {
  it('counts the commits main has on top of the running one', () => {
    const r = hostRunning('ce4f45c0536f', lineage(['d3ea38a6dd98', '4f0bf512b000', 'ce4f45c0536f', 'b728d6777d72']))
    expect(r.kind === 'found' && [r.behind, r.commit.sha.slice(0, 12), r.head.sha.slice(0, 12)]).toEqual([2, 'ce4f45c0536f', 'd3ea38a6dd98'])
  })

  it('is up to date when it runs the head', () => {
    const r = hostRunning('CE4F45C0536F', lineage(['ce4f45c0536f']))
    expect(r.kind === 'found' && r.behind).toBe(0)
  })

  it('says older than the window instead of a count when main in the window lacks it', () => {
    expect(hostRunning('abcdef123456', lineage(['d3ea38a6dd98'])).kind).toBe('older')
  })

  it('does not match a version that is not a commit, nor guess without the graph', () => {
    expect(hostRunning('dev', lineage(['de0000000000'])).kind).toBe('unknown')
    expect(hostRunning(undefined, lineage(['d3ea38a6dd98'])).kind).toBe('unknown')
    expect(hostRunning('ce4f45c0536f', undefined).kind).toBe('unknown')
    expect(hostRunning('ce4f45c0536f', { ...lineage([]), graph: undefined }).kind).toBe('unknown')
  })
})
