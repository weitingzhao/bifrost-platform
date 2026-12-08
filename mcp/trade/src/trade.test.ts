import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, describe, it } from 'node:test'
import { DOMAINS, RETIRED_PREFIXES, checkTradePath } from './index.js'
import { ERROR_BODY_MAX_CHARS, tradeGet } from './tradeClient.js'

// MCP line, 2026-12-07 (foundation, for payload): the Trade MCP server had no test. Its domains mirror the
// registry, no tool reads a prefix TD-55 B2 removed, and a read has the platform server's timeout and cancel.

/** config/trade-api-domains.yaml, the fields this server mirrors (a flat list; no YAML library here). */
function registry(): { domains: { id: string; prefix: string; probe: string; process: string }[]; retired: string[] } {
  const text = readFileSync(new URL('../../../config/trade-api-domains.yaml', import.meta.url), 'utf8')
  const section = text.slice(text.indexOf('\ndomains:'), text.indexOf('\nretired_prefixes:'))
  const domains = section
    .split('\n  - ')
    .slice(1)
    .map((row) => {
      const field = (k: string) => row.match(new RegExp(`(?:^|\\n\\s*)${k}: (\\S+)`))?.[1] ?? ''
      return { id: field('id'), prefix: field('prefix'), probe: field('probe_path'), process: field('process') }
    })
  const retired = (text.match(/\nretired_prefixes: \[([^\]]*)\]/)?.[1] ?? '').split(',').map((s) => s.trim())
  return { domains, retired }
}

describe('the Trade MCP domains', () => {
  it('are the registry\'s domains, in its order', () => {
    const reg = registry()
    assert.equal(reg.domains.length, 6)
    assert.deepEqual(
      DOMAINS.map((d) => ({ id: d.id, prefix: d.prefix, probe: d.probe, process: d.process })),
      reg.domains,
    )
  })

  it('name the registry\'s retired prefixes, and no probe uses one', () => {
    assert.deepEqual([...RETIRED_PREFIXES], registry().retired)
    for (const d of DOMAINS) assert.equal((RETIRED_PREFIXES as readonly string[]).includes(d.prefix), false, d.id)
  })
})

describe('get_trade_api paths', () => {
  it('takes a path under a live prefix', () => {
    checkTradePath('/api/account/strategies/allocations')
    checkTradePath('/api/monitor/ops/health')
  })

  it('refuses a retired prefix, a control route and a path outside /api/', () => {
    for (const p of ['/api/trading/orders', '/api/ops/health', '/api/portfolio', '/api/docs?x=1']) assert.throws(() => checkTradePath(p), /TD-55 B2/, p)
    assert.throws(() => checkTradePath('/api/monitor/control/arm'), /control/)
    assert.throws(() => checkTradePath('/health'), /must start with \/api\//)
  })
})

describe('tradeGet', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  const hang = ((_u: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })) as typeof fetch

  it('stops when the tool call is cancelled', async () => {
    globalThis.fetch = hang
    const call = new AbortController()
    const got = tradeGet('/api/monitor/status', call.signal)
    call.abort(new Error('client cancelled'))
    await assert.rejects(got, /client cancelled/)
  })

  it('says so when the gateway does not answer in time', async () => {
    globalThis.fetch = hang
    await assert.rejects(tradeGet('/api/monitor/status', undefined, 20), /no answer in 0.02 s/)
  })

  it('puts a clipped error body in the error', async () => {
    globalThis.fetch = (async () => new Response('y'.repeat(ERROR_BODY_MAX_CHARS * 2), { status: 502 })) as typeof fetch
    await assert.rejects(tradeGet('/api/market/health'), (err: Error) => {
      assert.match(err.message, /HTTP 502 y+… \(4000 chars\)$/)
      return true
    })
  })
})
