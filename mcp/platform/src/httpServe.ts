/**
 * One MCP server shared by every session on the machine, over Streamable HTTP (MCP 2025-06-18), in place of one
 * stdio server per session: twenty sessions each starting nine servers kept about 170 supervisors and 500 node
 * processes on the laptop (事故 2026-12-05). The caller is named per request, never by the process:
 *
 * - X-Bifrost-Session: the session's thread (the client config sends ${CLAUDE_CODE_HOST_SESSION_ID}); every tool
 *   call runs as that thread (sessionId.ts asCaller), so whoami, the mailbox, the window and the ledger see the
 *   session, not the server. A Codex thread in a call's _meta still wins (toolContext.ts).
 * - X-Bifrost-Harness: claude, codex or other.
 *
 * The platform token stays in the server, read as the stdio server read it (tokenResolve.ts); no client ever holds
 * it. A client proves it runs as this machine's user with a connection key instead (Authorization: Bearer <key>):
 * random, made by the supervisor into a 0600 file (supervisor.ts connectionKey) and handed to the child as MCP_HTTP_KEY, sent by the client's headersHelper
 * (shared/headers.sh). The key grants what the same user could already do, and no other login on the machine.
 * Only loopback is served, and a request with an Origin header is refused, so a web page cannot reach it (DNS
 * rebinding, MCP transport spec "Security Warning").
 *
 * Every client numbers its requests from 0, so request ids are renumbered on the way in and restored on the way
 * out. A POST that carries requests is answered as an event stream that sends a comment every PING_MS, which keeps
 * the connection open; it is not an MCP message and does not reset Claude Code's per-call idle timer, so long
 * waits are capped as on stdio (waitCap.ts). A client that
 * hangs up cancels its calls. The server starts no stream of its own (GET is 405): the client's GET stream is held
 * by the supervisor in front (supervisor.ts Notices), which tells it list_changed when it moves to new code. A client
 * gives that stream up for good after two failed tries to open it again (a restarted supervisor takes longer), so a
 * session that has not read this server's tools is told on the answer to its next call as well.
 */
import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Transport, TransportSendOptions } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { asCaller } from './sessionId.js'

export const PING_MS = 15_000
const MAX_BODY = 4 << 20
const THREAD = /^[A-Za-z0-9._:-]{1,128}$/
const HARNESSES = new Set(['claude', 'codex', 'other'])
const LIST_CHANGED: Msg[] = ['tools', 'prompts'].map((x) => ({ jsonrpc: '2.0', method: `notifications/${x}/list_changed` }))
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

type Id = string | number
type Msg = { jsonrpc: '2.0'; id?: Id; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown }

interface Pending {
  origId: Id
  key: string
  stream: Stream
}

/** One POST's answer: an event stream that ends when every request it carried is answered. */
class Stream {
  open = 0
  private ping: NodeJS.Timeout | undefined
  constructor(
    private readonly res: ServerResponse,
    headers: Record<string, string>,
  ) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', ...headers })
    res.flushHeaders()
    this.ping = setInterval(() => res.write(': ping\n\n'), PING_MS)
    this.ping.unref()
  }
  write(m: Msg): void {
    if (!this.res.writableEnded) this.res.write(`event: message\ndata: ${JSON.stringify(m)}\n\n`)
  }
  done(): void {
    if (--this.open > 0) return
    this.end()
  }
  end(): void {
    clearInterval(this.ping)
    if (!this.res.writableEnded) this.res.end()
  }
}

/** The SDK transport behind every HTTP request: messages in from handle(), answers out to their stream. */
export class SharedTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: Transport['onmessage']
  private seq = 0
  private readonly pending = new Map<string, Pending>()
  /** session + client id -> our id, to route notifications/cancelled. */
  private readonly byClient = new Map<string, string>()
  private readonly threads = new Set<string>()
  /** The sessions that read this server's tools, or were told to: one that read another server's is told once. */
  private readonly told = new Set<string>()

  /** authorized: whether a request's Authorization header may use this server (keyCheck). */
  constructor(
    private readonly onCaller?: (thread: string, harness: string) => void,
    private readonly authorized: (authorization: string | undefined) => boolean = () => true,
  ) {}

  async start(): Promise<void> {}
  async close(): Promise<void> {
    for (const p of this.pending.values()) p.stream.end()
    this.pending.clear()
    this.onclose?.()
  }

  /** Calls being answered now. */
  inFlight(): number {
    return this.pending.size
  }

  async send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    const m = message as Msg
    if (m.method === undefined && m.id !== undefined) {
      const ours = String(m.id)
      const p = this.pending.get(ours)
      if (!p) return
      this.pending.delete(ours)
      this.byClient.delete(p.key)
      p.stream.write({ ...m, id: p.origId })
      p.stream.done()
      return
    }
    // A notification about a call (progress, logging) goes on that call's stream; anything else has nowhere to go.
    const related = options?.relatedRequestId
    const p = related === undefined ? undefined : this.pending.get(String(related))
    if (p && m.method && m.id === undefined) p.stream.write(m)
  }

  /** Serves one HTTP request on the MCP endpoint. */
  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const refused = refusal(req)
    if (refused) return plain(res, refused[0], refused[1])
    if (!this.authorized(header(req, 'authorization'))) return plain(res, 401, 'connection key required (shared/headers.sh)', { 'WWW-Authenticate': 'Bearer' })
    if (req.method === 'DELETE') return plain(res, 200, '')
    if (req.method !== 'POST') return plain(res, 405, 'POST only', { Allow: 'POST, DELETE' })
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch (e) {
      return rpcError(res, 400, -32700, e instanceof Error ? e.message : 'parse error')
    }
    const msgs = (Array.isArray(body) ? body : [body]) as Msg[]
    if (msgs.length === 0 || msgs.some((m) => !m || typeof m !== 'object' || m.jsonrpc !== '2.0')) {
      return rpcError(res, 400, -32600, 'invalid JSON-RPC message')
    }
    const thread = header(req, 'x-bifrost-session')
    const caller = thread && THREAD.test(thread) ? thread : undefined
    const h = header(req, 'x-bifrost-harness')
    const harness = h && HARNESSES.has(h) ? h : caller ? 'claude' : 'other'
    if (caller && !this.threads.has(caller)) {
      this.threads.add(caller)
      this.onCaller?.(caller, harness)
    }
    const initialize = msgs.some((m) => m.method === 'initialize')
    const session = initialize ? randomUUID() : (header(req, 'mcp-session-id') ?? '')
    const requests = msgs.filter((m) => m.method !== undefined && m.id !== undefined)
    const deliver = (m: Msg) =>
      asCaller(caller, () => this.onmessage?.(m as JSONRPCMessage, { requestInfo: { headers: req.headers } }), harness)

    if (requests.length === 0) {
      plain(res, 202, '')
      for (const m of msgs) {
        if (m.method === 'notifications/cancelled') {
          const ours = this.byClient.get(`${session} ${String(m.params?.requestId)}`)
          if (!ours) continue
          // A cancelled request gets no answer from the server (MCP cancellation), so its slot ends here.
          const p = this.pending.get(ours)
          this.pending.delete(ours)
          this.byClient.delete(`${session} ${String(m.params?.requestId)}`)
          deliver({ ...m, params: { ...m.params, requestId: ours } })
          p?.stream.done()
        } else if (m.method !== undefined) deliver(m)
      }
      return
    }

    const stream = new Stream(res, initialize ? { 'Mcp-Session-Id': session } : {})
    stream.open = requests.length
    const who = initialize ? '' : session || caller || ''
    if (who && !this.told.has(who)) {
      const reads = requests.some((m) => m.method === 'tools/list')
      if (reads || requests.some((m) => m.method === 'tools/call')) this.told.add(who)
      if (!reads && this.told.has(who)) for (const m of LIST_CHANGED) stream.write(m)
    }
    const mine: string[] = []
    res.on('close', () => {
      // The client hung up: cancel what it was still waiting for.
      for (const ours of mine) {
        const p = this.pending.get(ours)
        if (!p) continue
        this.pending.delete(ours)
        this.byClient.delete(p.key)
        deliver({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: ours, reason: 'client closed the request' } })
      }
      stream.end()
    })
    for (const m of msgs) {
      if (m.method === undefined) continue
      if (m.id === undefined) {
        deliver(m)
        continue
      }
      const ours = `s${++this.seq}`
      const key = `${session} ${String(m.id)}`
      this.pending.set(ours, { origId: m.id, key, stream })
      this.byClient.set(key, ours)
      mine.push(ours)
      deliver({ ...m, id: ours })
    }
  }
}

/** Whether an Authorization header carries key (constant time); with no key every request may. */
export function keyCheck(key: string | undefined): (authorization: string | undefined) => boolean {
  if (!key) return () => true
  const want = Buffer.from(`Bearer ${key}`)
  return (authorization) => {
    const given = Buffer.from(authorization ?? '')
    return given.length === want.length && timingSafeEqual(given, want)
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name]
  const s = Array.isArray(v) ? v[0] : v
  return s?.trim() || undefined
}

/** Why a request is not served, or undefined: loopback Host only, and no browser (Origin). */
export function refusal(req: Pick<IncomingMessage, 'headers'>): [number, string] | undefined {
  if (req.headers.origin !== undefined) return [403, 'browser requests are not served']
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
  if (!LOOPBACK.has(host)) return [403, 'loopback only']
  return undefined
}

function plain(res: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain', ...headers })
  res.end(text)
}

function rpcError(res: ServerResponse, status: number, code: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const parts: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      parts.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * Listens for the shared server on `where`: a port on 127.0.0.1, or a Unix socket path (the supervisor's child).
 * Tells a parent that started it over IPC {ready: true} once it listens.
 */
export async function serveShared(
  server: { connect(t: Transport): Promise<void> },
  where: string,
  onCaller?: (thread: string, harness: string) => void,
  authorized?: (authorization: string | undefined) => boolean,
): Promise<SharedTransport> {
  const { createServer } = await import('node:http')
  const { rmSync } = await import('node:fs')
  const transport = new SharedTransport(onCaller, authorized)
  await server.connect(transport)
  const http = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ pid: process.pid, in_flight: transport.inFlight() }))
      return
    }
    if (path !== '/mcp') {
      res.writeHead(404).end()
      return
    }
    transport.handle(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' })
      res.end(e instanceof Error ? e.message : String(e))
    })
  })
  // Calls may wait many minutes; the event stream's pings keep the connection busy.
  http.requestTimeout = 0
  http.headersTimeout = 60_000
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject)
    if (/^\d+$/.test(where)) http.listen(Number(where), '127.0.0.1', resolve)
    else {
      rmSync(where, { force: true })
      http.listen(where, resolve)
    }
  })
  if (process.send) {
    process.send({ ready: true })
    // Started by a supervisor (supervisor.ts mainHttp): it is gone, so is the port in front of this socket.
    process.on('disconnect', () => process.exit(0))
  }
  return transport
}
