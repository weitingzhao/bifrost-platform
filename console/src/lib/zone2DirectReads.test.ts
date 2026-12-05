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

  // 2026-12-05, Console line's I28 batch: bus/stream (the engine's /traffic carries it) and hardware.ts (keys into
  // captured engine answers) read as direct and could never reach zero.
  it('leaves out the bus stream and the hardware capture keys', () => {
    expect(readFile('a.ts', "const r = await serverFetch('/api/v1/bus/stream?x=1')")).toBeNull()
    expect(readFile('domains/owner/city/gen2/content/hardware.ts', "get('/api/v1/topology?env=prod')")).toBeNull()
    // 2026-12-05, #brief line: briefText.ts is MCP get_brief's text face and reachBlock's get is injected; neither is a view.
    expect(readFile('pages/brief/briefText.ts', "get('/api/v1/actions')")).toBeNull()
    expect(readFile('other.ts', "get('/api/v1/topology?env=prod')")?.lines).toEqual([1])
  })

  // 2026-12-05: seatRoster and letters switch to the engine with readEngine<T>( and engineServes, and read as direct.
  it('knows a generic readEngine call and an engineServes switch as engine-wired', () => {
    expect(readFile('a.ts', "if (engineServes(live, P)) return readEngine<X>(P)\nconst r = await viewerRead('S', '/api/v1/catalog/seats')")?.kind).toBe('engine-wired')
  })

  // 2026-12-05: patrol enable/trigger and harness grants write with method: on the next line and read as direct.
  it('knows a write whose method is on a following line', () => {
    expect(readFile('a.ts', "const r = await authedFetch('t', `/api/v1/patrol/trigger/${id}`, {\n  method: 'POST',\n})")).toBeNull()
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
