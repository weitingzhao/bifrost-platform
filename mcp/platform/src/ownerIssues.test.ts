import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getOwnerIssues, recordOwnerIssues, type RuntimeDeps } from './runtimeTools.js'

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

// 11-station S0 baseline 12-05: a domain's whole list ran past the tool output limit; the list is brief by default.
describe('get_owner_issues', () => {
  const asked = async (input: Parameters<typeof getOwnerIssues>[0]) => {
    const paths: string[] = []
    const d = { get: async (p: string) => { paths.push(p); return {} } } as unknown as RuntimeDeps
    await getOwnerIssues(input, d)
    return paths[0]
  }
  it('asks for the brief list, sorted and cut', async () => {
    assert.equal(await asked({ to: 'station', sort: 'last_at', limit: 1 }), '/api/v1/agentrt/owner-issues?to=station&sort=last_at&limit=1&brief=1')
  })
  it('asks for one issue whole', async () => {
    assert.equal(await asked({ issue: 'ISSUE-7', to: 'plan' }), '/api/v1/agentrt/owner-issues?issue=ISSUE-7')
  })
  // Control: full keeps the whole answer the Console reads.
  it('full asks for every issue whole', async () => {
    assert.equal(await asked({ full: true, archived: true }), '/api/v1/agentrt/owner-issues?archived=1')
  })
})
