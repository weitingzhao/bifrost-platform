import { describe, expect, it } from 'vitest'
import { headersOf } from '../../../../system'
import type { CardSummary } from '../cards/cardTypes'
import { engineReadAt } from '../engineReads'
import { first } from '../gives'
import { cardWidget } from '../widgets/card'

// sdk-audit's return of rows 5 and 6 (12-11, m_01M9HWTSMV): one thing said alike whoever asks it, and said whole.
describe('a thing asked as its widgets ask it', () => {
  it('sends the read’s own session in place of the caller’s, never both joined', () => {
    const h = headersOf({ authorization: 'Bearer x', 'x-bifrost-session': 'thread:local_a' }, { 'X-Bifrost-Session': 'owner-console' })
    expect(h.get('x-bifrost-session')).toBe('owner-console')
    expect(h.get('authorization')).toBe('Bearer x')
    expect(headersOf({ 'x-bifrost-session': 'thread:local_a' }).get('x-bifrost-session')).toBe('thread:local_a')
    expect(headersOf({ 'x-bifrost-session': 'thread:local_a' }, { 'x-bifrost-session': '' }).has('x-bifrost-session')).toBe(false)
  })
  it('is the engine read of its address, with what that read sends of its own', () => {
    expect(engineReadAt('/api/v1/questions?status=open')).toEqual({ group: 'agents', name: 'questions', params: { status: 'open' }, headers: { 'X-Bifrost-Session': 'owner-console' } })
    expect(engineReadAt('/api/v1/approvals')).toEqual({ group: 'agents', name: 'approvals', params: {} })
    expect(engineReadAt('/api/v1/nothing-of-the-engine')).toBeNull()
  })
})

describe('what a thing says of itself', () => {
  it('is cut at its first sentence, not at an abbreviation or inside brackets', () => {
    expect(first('One ledger entry by its id (<line>/<G|S|I|N|D|R><n>, e.g. 6-compute/I3). Returns it whole.')).toBe('One ledger entry by its id (<line>/<G|S|I|N|D|R><n>, e.g. 6-compute/I3).')
    expect(first('Wait for it. Then more.')).toBe('Wait for it.')
    expect(first('No full stop')).toBe('No full stop')
  })
})

describe('a card read with nothing in it to count', () => {
  const card = (say: string): CardSummary => ({ id: 'north-star', name: 'North star', at: '2026-12-11T06:25:00Z', main: { value: '–', unit: 'of 5 rungs reached' }, say, state: 'unmeasured', exceptions: [] }) as unknown as CardSummary
  it('is not measured, and not dark: it answered', () => {
    const w = cardWidget(card('No rung audited or linked to a ledger item yet.'), 'health')
    expect(w).toMatchObject({ value: '–', unit: 'not measured', met: undefined })
    expect(w.dark).toBeUndefined()
  })
  it('one whose reading did not answer is not read', () => {
    expect(cardWidget(card('read failed: HTTP 502'), 'health')).toMatchObject({ unit: 'not read', dark: true })
  })
})
