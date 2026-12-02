import { describe, expect, it } from 'vitest'
import { identityOf } from '@/api/platformIdentity'
import { daemonDeclared } from '@/api/environmentRegistry'

// 2026-12-02, hardcoded items 23 / 24 / 35 / 6: PROD platform 0ccaaaf8 serves on GET /health its repo, namespace,
// console_host and preview_origins, and on GET /api/v1/environments each environment's stoppable and (when set)
// daemon_workloads. The Console reads these instead of its own copies; a field missing or malformed is null, said so.
describe('the platform\'s identity from /health', () => {
  it('takes each field when it is there and well formed', () => {
    const id = identityOf({ repo: 'bifrost-platform', namespace: 'bifrost-platform-stg', console_host: 'OPS.bifrost.lan', preview_origins: ['https://a.ops.bifrost.lan', 'not an origin', 'https://b.ops.bifrost.lan/path', 7] })
    expect(id).toEqual({ read: true, error: null, repo: 'bifrost-platform', namespace: 'bifrost-platform-stg', consoleHost: 'ops.bifrost.lan', previewOrigins: ['https://a.ops.bifrost.lan'] })
  })

  it('leaves out what an older platform does not give', () => {
    expect(identityOf({ status: 'ok' })).toEqual({ read: true, error: null, repo: null, namespace: null, consoleHost: null, previewOrigins: null })
  })
})

describe('the Trade daemon panel\'s declared workloads', () => {
  const reg = [{ id: 'stg', label: 'STG', daemon_workloads: ['daemon', 'account-sync'] }, { id: 'prod', label: 'PROD' }]
  it('shows a workload only when the registry declares it, and says why otherwise', () => {
    expect(daemonDeclared('stg', 'daemon', reg, true)).toEqual({ declared: true, why: '' })
    expect(daemonDeclared('prod', 'daemon', reg, true)).toEqual({ declared: false, why: 'daemon workloads not declared' })
    expect(daemonDeclared('stg', 'other', reg, true).why).toBe("not among STG's declared daemon workloads")
    expect(daemonDeclared('stg', 'daemon', [], false).why).toBe('registry not read')
  })
})
