import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chmodSync, mkdtempSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js'
import { SharedTransport, keyCheck, refusal } from './httpServe.js'
import { connectionKey } from './supervisor.js'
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

// Origin: 2026-12-10 (m_01M9GPDVG4): 8801 moved to code with two new tools and told 4 of the open sessions; the others'
// GET stream had gone with an earlier restart, their client had stopped asking for it, and they kept the old list.
test('a session that read another server\'s tools is told they changed on the answer to its next call, once', async () => {
  const before = await shared(), after = await shared()
  let at = before.url
  const front = createServer((req, res) => { if (req.method === 'GET') return void res.writeHead(405).end(); void (at === before.url ? before : after).transport.handle(req, res) })
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r))
  const c = await client(new URL(`http://127.0.0.1:${(front.address() as AddressInfo).port}/mcp`), 'local_a')
  let told = 0
  c.setNotificationHandler(ToolListChangedNotificationSchema, () => { told++ })
  const who = async () => text(await c.callTool({ name: 'who', arguments: {} }))
  await c.listTools()
  assert.deepEqual([await who(), told], ['local_a claude', 0], 'it has read them')
  at = after.url
  assert.deepEqual([await who(), told], ['local_a claude', 1])
  assert.deepEqual([await who(), told], ['local_a claude', 1])
  await c.close()
  for (const s of [front, before.http, after.http]) { s.closeAllConnections(); s.close() }
})

test('only loopback is served, and never a browser', () => {
  assert.equal(refusal({ headers: { host: '127.0.0.1:8801' } }), undefined)
  assert.equal(refusal({ headers: { host: 'localhost:8801' } }), undefined)
  assert.equal(refusal({ headers: { host: '127.0.0.1:8801', origin: 'https://example.com' } })?.[0], 403)
  assert.equal(refusal({ headers: { host: 'evil.example:8801' } })?.[0], 403)
})

// Origin: 2026-12-05, 11-station returned a client-held platform token (CORE-1 二): the token stays in the
// server, and a client shows a local connection key instead, kept 0600 for this user.
test('a shared server answers only a request that carries the connection key, kept 0600', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-key-'))
  const file = join(dir, 'k', '8801.key')
  const key = connectionKey(file)
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(connectionKey(file), key, 'a restarted server keeps the key its sessions read')
  chmodSync(file, 0o644)
  assert.notEqual(connectionKey(file), key, 'a key others could read is replaced')
  assert.equal(statSync(file).mode & 0o777, 0o600)

  const check = keyCheck('k1')
  assert.equal(check('Bearer k1'), true)
  assert.equal(check('Bearer k2'), false)
  assert.equal(check(undefined), false)
  assert.equal(keyCheck(undefined)(undefined), true)

  const server = new McpServer({ name: 't', version: '0' })
  const transport = new SharedTransport(undefined, keyCheck('k1'))
  await server.connect(transport)
  const http = createServer((req, res) => void transport.handle(req, res))
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`
  const body = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'ping' })
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  assert.equal((await fetch(url, { method: 'POST', headers, body })).status, 401)
  const ok = await fetch(url, { method: 'POST', headers: { ...headers, Authorization: 'Bearer k1' }, body })
  assert.equal(ok.status, 200)
  assert.match(await ok.text(), /"id":0/)
  http.close()
})
