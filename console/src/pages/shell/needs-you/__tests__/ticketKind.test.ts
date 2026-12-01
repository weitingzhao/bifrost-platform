// 2026-11-23 (LAW-6), 箭10 ruled the screen: tickets for a change of law and tickets for
// executive work no longer share one queue on Command. The kind comes from the data (a request's action, a
// question's owner_duty), never from a title; a question without a duty is an action marked "kind not declared".
import { describe, expect, it } from 'vitest'
import { approvalKind, kindSummary, questionKind, splitApprovals, splitQuestions, waitingKinds } from '@/pages/shell/needs-you/ticketKind'

describe('ticket kind', () => {
  // 2026-12-01 Console audit item 14: the page kept its own list (law_amend only) and filed owner_decision cards as
  // actions; the kind is now the track the platform sets on each card.
  it('files a law-track card under laws and a daily card under actions', () => {
    expect(approvalKind({ track: 'law' })).toBe('law')
    expect(approvalKind({ track: 'daily' })).toBe('action')
    const { laws, actions } = splitApprovals([{ track: 'law' }, { track: 'law' }, { track: 'daily' }])
    expect([laws.length, actions.length]).toEqual([2, 1])
  })
  it('reads a question by its owner duty, and says when the source did not declare one', () => {
    expect(questionKind({ owner_duty: 'goal' })).toEqual({ kind: 'law', declared: true })
    expect(questionKind({ owner_duty: 'rule' })).toEqual({ kind: 'law', declared: true })
    expect(questionKind({ owner_duty: 'irreversible' })).toEqual({ kind: 'action', declared: true })
    expect(questionKind({})).toEqual({ kind: 'action', declared: false })
    // A title that sounds like law does not make it one: only the declared field counts.
    expect(splitQuestions([{ owner_duty: undefined }, { owner_duty: 'rule' }]).laws).toHaveLength(1)
  })
  it('counts each kind apart, and an unread count is "?", never 0', () => {
    expect(kindSummary(2, 5)).toBe('2 laws · 5 actions waiting')
    expect(kindSummary(1, 1)).toBe('1 law · 1 action waiting')
    expect(kindSummary(null, 3)).toBe('? laws · 3 actions waiting')
    // 2026-11-24 箭10: sign-offs are their own kind, said apart; unread is "?".
    expect(kindSummary(0, 0, 6)).toBe('0 laws · 0 actions · 6 sign-offs waiting')
    expect(kindSummary(1, 0, null)).toBe('1 law · 0 actions · ? sign-offs waiting')
  })
})

// 2026-11-24 箭10: every view's frame says "N laws · M actions" from the same numbers as the page; a list that could
// not be read makes its side "?" (null), never 0.
describe('waitingKinds', () => {
  const base = { approvalsKnown: true, questionsKnown: true, runtimeCount: 1, decide: [{ track: 'law' as const }], terminal: [], check: [{ track: 'daily' as const }], openQuestions: [{ owner_duty: 'goal' }, {}] }
  it('counts laws and actions from the lists, the runtime cards among the actions', () => {
    expect(waitingKinds(base)).toEqual({ laws: 2, actions: 3 })
  })
  it('says not read when a list it needs was not read', () => {
    expect(waitingKinds({ ...base, approvalsKnown: false })).toEqual({ laws: null, actions: null })
    expect(waitingKinds({ ...base, runtimeCount: null })).toEqual({ laws: 2, actions: null })
  })
})
