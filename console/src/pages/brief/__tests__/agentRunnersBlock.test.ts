import { describe, expect, it } from 'vitest'
import { agentRunnersBlock, agentRunnersOf, AGENT_RUNNERS_SOURCE } from '../agentRunnersBlock'
import { parseBriefHash } from '../briefSpec'
import type { BriefSources } from '../briefCells'

// 2026-12-09, 6-compute: agent-runners made by scripts/ui-blocks/new_block.py --source --shape object (Brief spec 3b).
// ANSWER is the PROD answer of get_agent_bridge, 2026-12-09 06:40Z.

const now = Date.parse('2026-12-08T18:00:00Z')
const spec = parseBriefHash('#brief?b=agent-runners')
const key = `src:${AGENT_RUNNERS_SOURCE.name}` as const
const ANSWER = {
  generated_at: '2026-12-09T06:40:28.765811Z',
  remediation_runner: { url: 'http://192.168.10.50:8783', role: 'primary', status: 'ok', version: '70bc83f6e75e', service: 'operator-plane' },
  runners: [
    { url: 'http://192.168.10.50:8783', role: 'primary', status: 'ok', version: '70bc83f6e75e', service: 'operator-plane' },
    { url: 'http://192.168.10.52:8783', role: 'standby', status: 'ok', version: '70bc83f6e75e', service: 'operator-plane' },
  ],
  platform_mcp: { server_name: 'mcp-server-platform', server_version: '0.1.0', tool_count: 151, implemented_count: 151, agent_tool_count: 32, transport: 'stdio', script_path: 'mcp/platform/src/index.ts' },
}
const STANDBY_DOWN = { ...ANSWER, runners: [ANSWER.runners[0], { ...ANSWER.runners[1], status: 'unreachable: dial tcp 192.168.10.52:8783: connect: no route to host' }] }
const sources = (body: unknown | null) => ({ evaluation: { ok: true, data: { readings: [] } }, [key]: body == null ? { ok: false, reason: 'agent runners: HTTP 502' } : { ok: true, data: agentRunnersOf(body) } }) as unknown as BriefSources

describe('agent-runners', () => {
  it('one row per runner, and the card is clear when every runner says ok', () => {
    const b = agentRunnersBlock('agent-runners', spec, sources(ANSWER), now)
    expect(b.rows.map(r => r.map(c => c.text))).toEqual([
      ['192.168.10.50:8783', 'primary', 'ok', '70bc83f6e75e'],
      ['192.168.10.52:8783', 'standby', 'ok', '70bc83f6e75e'],
    ])
    expect(b.card).toMatchObject({ state: 'clear', main: { value: '2/2', unit: 'runners up' }, say: 'all 2 answer ok; primary 192.168.10.50:8783', exceptions: [] })
  })

  it('a runner that does not say ok turns the card to watch and names it', () => {
    const b = agentRunnersBlock('agent-runners', spec, sources(STANDBY_DOWN), now)
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '1/2' }, say: '1 of 2 not ok' })
    expect(b.card?.exceptions).toEqual([{ key: 'you', text: '192.168.10.52:8783 (standby)', aside: 'unreachable: dial tcp 192.168.10.52:8783: connect: no route to host', href: '#brief?b=agent-runners' }])
  })

  it('no runner listed is watch, not clear', () => {
    const b = agentRunnersBlock('agent-runners', spec, sources({ ...ANSWER, runners: [] }), now)
    expect(b.rows).toEqual([])
    expect(b.card).toMatchObject({ state: 'watch', main: { value: '0' } })
  })

  it('a failed read says why, with no rows', () => {
    const b = agentRunnersBlock('agent-runners', spec, sources(null), now)
    expect(b.rows).toEqual([])
    expect(b.empty).toBe('agent runners not read: agent runners: HTTP 502')
    expect(b.card).toMatchObject({ state: 'unmeasured', say: 'read failed: agent runners: HTTP 502' })
  })

  it('refuses what is not one object, and an answer that says it could not look', () => {
    expect(() => agentRunnersOf([ANSWER])).toThrow(/not one object/)
    expect(() => agentRunnersOf({ error: 'cannot list backups' })).toThrow('cannot list backups')
    expect(() => agentRunnersOf({ platform_mcp: {} })).toThrow(/no runners list/)
    expect(() => agentRunnersOf({ runners: ['x'] })).toThrow(/runner #1/)
  })
})
