import { describe, expect, it } from 'vitest'
import { agentReadsOf, readViewReadsBy, readerOf } from '../plugged'

// The SDK's own Agent reads, from the Lobby's record (sdk-audit 1.0 F): the agents' reads alone, the Console's left out.
describe('what agents read of the Lobby', () => {
  it('is the platform’s count of blocks read, by each agent, without the Console’s', () => {
    const window = { from: '2026-12-05T06:00:00Z', to: '2026-12-12T06:00:00Z', days: 7 }
    const row = (block: string, harness: string, value: number | null) => ({ name: 'brief_block_reads', labels: { block, harness }, value })
    expect(agentReadsOf({ window, readings: [row('a', 'claude', 5000), row('b', 'claude', 514), row('a', 'codex', 10), row('a', 'console', 27836), row('c', 'codex', null), { name: 'console_page_views', labels: { page: 'x', format: 'page' }, value: 9 }] }))
      .toEqual({ by: { claude: 5514, codex: 10 }, ...window })
  })
  it('waits for the page to hand its reader in, where the page is; elsewhere does not wait', async () => {
    expect(await readerOf(false)).toBeNull()
    const waited = readerOf(true, 2000), reader = async () => ({ window: { from: '', to: '', days: 7 }, readings: [] })
    setTimeout(() => readViewReadsBy(reader), 20)
    expect(await waited).toBe(reader)
  })
})
