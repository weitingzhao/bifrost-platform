import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { ERROR_BODY_MAX_CHARS, isRefusal, jsonResult, platformGet, platformPost, resetClientCacheForTests } from './platformClient.js'
import { pause, signalScope } from './toolContext.js'

// MCP line review 2026-12-07 (platformClient.ts): no request had a timeout or followed the tool call's
// cancel, error bodies went whole into errors, and a refused write came back as a successful call.
describe('platformClient requests', () => {
  const originalFetch = globalThis.fetch
  const keys = ['PLATFORM_API_URL', 'PLATFORM_OPERATOR_TOKEN', 'PLATFORM_TOKEN_ENV_KEY'] as const
  const saved: Record<string, string | undefined> = {}
  let seen: Array<AbortSignal | null | undefined>

  beforeEach(() => {
    for (const k of keys) saved[k] = process.env[k]
    process.env.PLATFORM_API_URL = 'http://192.168.10.100:30876'
    process.env.PLATFORM_OPERATOR_TOKEN = 'test-operator-not-a-real-token'
    delete process.env.PLATFORM_TOKEN_ENV_KEY
    resetClientCacheForTests()
    seen = []
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
  })

  it('gives every request a signal', async () => {
    globalThis.fetch = (async (_u: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.signal)
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    await platformGet('/api/v1/health')
    assert.ok(seen[0] instanceof AbortSignal)
  })

  it('stops a request when the tool call is cancelled', async () => {
    globalThis.fetch = ((_u: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as typeof fetch
    const call = new AbortController()
    const got = signalScope(call.signal, () => platformGet('/api/v1/slow'))
    call.abort(new Error('client cancelled'))
    await assert.rejects(got, /client cancelled/)
  })

  it('clips a long error body', async () => {
    globalThis.fetch = (async () => new Response('x'.repeat(ERROR_BODY_MAX_CHARS * 3), { status: 500 })) as typeof fetch
    await assert.rejects(platformGet('/api/v1/broken'), (err: Error) => {
      assert.ok(err.message.length < ERROR_BODY_MAX_CHARS + 200, `message is ${err.message.length} chars`)
      assert.match(err.message, /HTTP 500/)
      assert.match(err.message, /\(6000 chars\)$/)
      return true
    })
  })

  it('answers an unmapped write with isError', async () => {
    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch
    const body = await platformPost('/api/v1/nowhere/at-all', {})
    assert.ok(isRefusal(body))
    assert.equal(jsonResult(body).isError, true)
    assert.equal((body as { error?: string }).error, 'unmapped write')
  })

  it('keeps a card for the Owner as a plain result', async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).includes('/classify')) return new Response('{}', { status: 404 })
      if (String(url).endsWith('/api/v1/approvals')) return new Response('{"id":"apr-1","status":"pending"}', { status: 201 })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const body = await platformPost('/api/v1/gitops/apps/bifrost-platform-stg/sync', {})
    assert.equal(isRefusal(body), false)
    assert.equal(jsonResult(body).isError, undefined)
  })

  it("gives the action's own answer when the policy covered it and the platform ran it", async () => {
    const ran = (status: number, body: string) => (async (url: string | URL | Request) => {
      if (String(url).includes('/classify')) return new Response('{}', { status: 404 })
      if (String(url).endsWith('/api/v1/approvals')) return new Response(body, { status, headers: { 'X-Bifrost-Ran-Directly': 'policy-1' } })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    globalThis.fetch = ran(200, '{"env":"prod","applied":[66]}')
    const body = await platformPost('/api/v1/agentrt/migrations/run', { commit: 'a'.repeat(40) })
    assert.equal(isRefusal(body), false)
    assert.equal(jsonResult(body).isError, undefined)
    assert.deepEqual((body as { applied?: number[] }).applied, [66])
    globalThis.fetch = ran(409, '{"error":"no STG delivery of the commit"}')
    const failed = await platformPost('/api/v1/agentrt/migrations/run', { commit: 'a'.repeat(40) })
    assert.equal(jsonResult(failed).isError, true)
    assert.equal((failed as { error?: string }).error, 'no STG delivery of the commit')
  })

  it('answers a 403 from the approvals route with isError', async () => {
    globalThis.fetch = (async (url: string | URL | Request) => {
      if (String(url).includes('/classify')) return new Response('{}', { status: 404 })
      if (String(url).endsWith('/api/v1/approvals')) return new Response('{"error":"role viewer cannot ask"}', { status: 403 })
      return new Response('{}', { status: 200 })
    }) as typeof fetch
    const body = await platformPost('/api/v1/gitops/apps/bifrost-platform-stg/sync', {})
    assert.equal(jsonResult(body).isError, true)
  })
})

describe('pause', () => {
  it('ends early with the reason when the call is cancelled', async () => {
    const call = new AbortController()
    const p = pause(60_000, call.signal)
    call.abort(new Error('gone'))
    await assert.rejects(p, /gone/)
  })

  it('waits as setTimeout outside a tool call', async () => {
    const t = Date.now()
    await pause(20, undefined)
    assert.ok(Date.now() - t >= 15)
  })
})
