import { describe, expect, it } from 'vitest'
import { counted, readFile, reading } from './zone2DirectReads'

// 2026-12-05, 10-cockpit/I28: the count of Console direct platform reads was a hand-run grep that also counted
// engine-wired files' fallbacks; the reading now tells the two apart in code.
describe('zone2DirectReads', () => {
  it('counts a literal /api/v1/ read, not a write, not the exempt long poll', () => {
    const text = [
      "const r = await viewerRead('Workforce', '/api/v1/catalog/workforce', signal)",
      "await authedFetch('Rule', `/api/v1/agentrt/rules/${id}`, { method: 'POST', body })",
      "r = await authedFetch('Said stream', `/api/v1/agentrt/said-stream?${q}`, {})",
      "const x = '/api/v1/not/a/call'",
    ].join('\n')
    expect(readFile('api/workforce.ts', text)).toEqual({ file: 'api/workforce.ts', kind: 'direct', lines: [1] })
  })

  it('marks a file that also reads through the engine as engine-wired', () => {
    const text = "return readThroughEngine('bus', 'states', q, () => serverFetch('/api/v1/bus/states'))"
    expect(readFile('a.ts', text)?.kind).toBe('engine-wired')
  })

  // Positive control for the first case: a file with no direct read is not listed at all.
  it('lists nothing for a file with no direct read, and skips tests', () => {
    expect(readFile('b.ts', "readEngine('/engine/v1/live')")).toBeNull()
    expect([counted('src/a.ts'), counted('src/a.test.ts'), counted('src/__tests__/a.ts'), counted('src/a.css')]).toEqual([true, false, false, false])
  })

  it('sums files and lines by kind', () => {
    const r = reading([{ file: 'b', kind: 'direct', lines: [1, 2] }, { file: 'a', kind: 'engine-wired', lines: [3] }, { file: 'c', kind: 'direct', lines: [4] }])
    expect([r.direct_files, r.direct_lines, r.wired_files, r.wired_lines]).toEqual([2, 3, 1, 1])
    expect(r.files.map(f => f.file)).toEqual(['b', 'c', 'a'])
  })
})
