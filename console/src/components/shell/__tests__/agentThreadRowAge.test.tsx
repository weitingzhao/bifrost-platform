import '@testing-library/jest-dom/vitest'
import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import type { AgentThread } from '@/api/agentThreads'
import { formatSeconds } from '@/api/agentThreads'
import { AgentThreadRow } from '../AgentThreadRow'

// 2026-12-02 (Lines review): a thread without in_turn_seconds read "in turn NaNd NaNh"; a missing duration is unknown.
it('says unknown for a duration the platform did not give, never NaN', () => {
  expect(formatSeconds(undefined)).toBe('unknown')
  expect(formatSeconds(Number.NaN)).toBe('unknown')
  const thread = { thread: 't1', session: 's1', status: 'in_turn', at: '2026-12-02T22:00:00Z', last_event: 'Stop' } as unknown as AgentThread
  render(<ul><AgentThreadRow thread={thread} /></ul>)
  const row = document.querySelector('[data-agent-thread="t1"]') as HTMLElement
  expect(row).not.toHaveTextContent('NaN')
  expect(row).toHaveTextContent('in turn unknown')
})
