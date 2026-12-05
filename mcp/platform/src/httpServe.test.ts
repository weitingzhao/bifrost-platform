import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SharedTransport, refusal } from './httpServe.js'
import { bifrostSessionId } from './sessionId.js'
import { harnessOf } from './toolContext.js'

// Origin: 事故 2026-12-05, every session started its own nine stdio servers (about 170 supervisors on the laptop);
// one shared server answers them all, so each call must run as the session that made it, and two sessions'
// request ids (each numbers from 0) must not cross.
async function shared(): Promise<{ url: URL; transport: SharedTransport; http: Server; gate: { open: () => void } }> {
  const server = new McpServer({ name: 't', version: '0' })
  let release: () => void = () => {}
  const gate = { open: () => release() }
  server.tool('who', {}, async () => ({ content: [{ type: 'text', text: `${bifrostSessionId({}, () => 'host')} ${harnessOf({})}` }] }))
  server.tool('hold', {}, async (_a, extra) => {
    await new Promise<void>((resolve) => {
      release = resolve
      extra.signal.addEventListener('abort', () => resolve())
    })
    return { content: [{ type: 'text', text: 'held' }] }
  })
  const transport = new SharedTransport()
  await server.connect(transport)
  const http = createServer((req, res) => void transport.handle(req, res))
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`)
  return { url, transport, http, gate }
}

const client = async (url: URL, thread?: string): Promise<Client> => {
  const c = new Client({ name: 'c', version: '0' })
  const headers: Record<string, string> = thread ? { 'X-Bifrost-Session': thread } : {}
  await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }))
  return c
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text

test('a shared server answers each session as itself, with request ids kept apart', async () => {
  const { url, http } = await shared()
  const [a, b, none] = await Promise.all([client(url, 'local_a'), client(url, 'local_b'), client(url)])
  const calls = await Promise.all([a, b, a, b, none].map((c) => c.callTool({ name: 'who', arguments: {} })))
  assert.deepEqual(calls.map(text), ['local_a claude', 'local_b claude', 'local_a claude', 'local_b claude', 'host other'])
  await Promise.all([a.close(), b.close(), none.close()])
  http.close()
})

test('a cancelled or abandoned call leaves nothing in flight', async () => {
  const { url, transport, http } = await shared()
  const c = await client(url, 'local_a')
  const ac = new AbortController()
  const held = c.callTool({ name: 'hold', arguments: {} }, undefined, { signal: ac.signal }).catch((e: Error) => e.message)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(transport.inFlight(), 1)
  ac.abort()
  assert.match(String(await held), /abort/i)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(transport.inFlight(), 0)
  await c.close()
  http.close()
})

test('only loopback is served, and never a browser', () => {
  assert.equal(refusal({ headers: { host: '127.0.0.1:8801' } }), undefined)
  assert.equal(refusal({ headers: { host: 'localhost:8801' } }), undefined)
  assert.equal(refusal({ headers: { host: '127.0.0.1:8801', origin: 'https://example.com' } })?.[0], 403)
  assert.equal(refusal({ headers: { host: 'evil.example:8801' } })?.[0], 403)
})

test('a shared server answers only a request that carries its own token', async () => {
  const { carriesOwnToken, resetClientCacheForTests } = await import('./platformClient.js')
  const saved = { key: process.env.PLATFORM_TOKEN_ENV_KEY, tok: process.env.PLATFORM_VIEWER_TOKEN }
  process.env.PLATFORM_TOKEN_ENV_KEY = 'PLATFORM_VIEWER_TOKEN'
  process.env.PLATFORM_VIEWER_TOKEN = 'test-viewer'
  resetClientCacheForTests()
  try {
    assert.equal(carriesOwnToken('Bearer test-viewer'), true)
    assert.equal(carriesOwnToken('Bearer test-viewe'), false)
    assert.equal(carriesOwnToken(undefined), false)
    const server = new McpServer({ name: 't', version: '0' })
    const transport = new SharedTransport(undefined, carriesOwnToken)
    await server.connect(transport)
    const http = createServer((req, res) => void transport.handle(req, res))
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`
    const body = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'ping' })
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
    assert.equal((await fetch(url, { method: 'POST', headers, body })).status, 401)
    const ok = await fetch(url, { method: 'POST', headers: { ...headers, Authorization: 'Bearer test-viewer' }, body })
    assert.equal(ok.status, 200)
    assert.match(await ok.text(), /"id":0/)
    http.close()
  } finally {
    process.env.PLATFORM_TOKEN_ENV_KEY = saved.key
    process.env.PLATFORM_VIEWER_TOKEN = saved.tok
    if (saved.key === undefined) delete process.env.PLATFORM_TOKEN_ENV_KEY
    if (saved.tok === undefined) delete process.env.PLATFORM_VIEWER_TOKEN
    resetClientCacheForTests()
  }
})
