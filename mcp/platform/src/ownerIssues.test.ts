import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { recordOwnerIssues, type RuntimeDeps } from './runtimeTools.js'

const ISSUE = { issue: 'ISSUE-39', title: 't', action: 'enforce', status: 'in_force', evidence: ['m1'], times: 1,
  first_at: '2026-11-20T00:00:00Z', last_at: '2026-11-20T00:00:00Z', laws: ['LAW-7'] }

// 2026-12-01: the legislation line wrote issues with the collection hook's token and auto mode refused it as
// unauthorized; record_owner_issues posts as the calling thread instead.
describe('record_owner_issues', () => {
  it('posts the issues as the calling thread', async () => {
    const sent: unknown[] = []
    const d = { fellBack: () => false, send: async (m: string, p: string, b: unknown) => { sent.push([m, p, b]); return { recorded: 1 } } } as unknown as RuntimeDeps
    const r = (await recordOwnerIssues({ issues: [ISSUE] }, d)) as { recorded: number }
    assert.equal(r.recorded, 1)
    assert.deepEqual(sent, [['POST', '/api/v1/agentrt/owner-issues', { issues: [ISSUE] }]])
  })

  // Control for the case above: without a session id nothing is sent.
  it('refuses without a session id', async () => {
    let called = false
    const d = { fellBack: () => true, send: async () => { called = true } } as unknown as RuntimeDeps
    const r = (await recordOwnerIssues({ issues: [ISSUE] }, d)) as { error: string }
    assert.equal(r.error, 'no session id')
    assert.equal(called, false)
  })
})
