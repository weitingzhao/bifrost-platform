import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { withApproveHint } from './approveHint.js'
import { defaultMcpTokenFilePath, readMcpTokenFile, resolveTokenFrom } from './tokenResolve.js'
import { bifrostSessionId } from './sessionId.js'
import { currentSignal, currentTool, harnessOf } from './toolContext.js'
import { OWNER_WAIT_NOTE, planWrite } from './writeGate.js'
import { codeHeaders } from './mcpCode.js'

function apiBase(): string {
  return process.env.PLATFORM_API_URL?.replace(/\/$/, '') ?? 'http://127.0.0.1:8780'
}

// Process environment wins. When the pinned key is absent, read
// ~/.config/bifrost/mcp-tokens.env only if its mode is exactly 0600.
// A loopback PLATFORM_API_URL may then fall back to bifrost-platform/.env.
// A local .env token is never sent to a non-loopback host.
const dotenvPath = fileURLToPath(new URL('../../../.env', import.meta.url))

function isLoopbackBase(): boolean {
  try {
    const host = new URL(apiBase()).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
  } catch {
    return false
  }
}

function dotenvValue(key: string): string {
  let text: string
  try {
    text = readFileSync(dotenvPath, 'utf8')
  } catch {
    return ''
  }
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)
    if (m && m[1] === key) return m[2].trim().replace(/^["']|["']$/g, '')
  }
  return ''
}

let cachedToken: string | undefined

function resolveToken(): string {
  if (cachedToken !== undefined) return cachedToken
  cachedToken = resolveTokenFrom(process.env, (key) => {
    const fromFile = readMcpTokenFile(defaultMcpTokenFilePath(), key)
    if (fromFile !== '') return fromFile
    return isLoopbackBase() ? dotenvValue(key) : ''
  })
  return cachedToken
}

/** Tests change env between cases. Not used by the server process. */
export function resetClientCacheForTests(): void {
  cachedToken = undefined
}

/**
 * How long one platform request may take. The longest a tool asks the platform to hold a request is the
 * event gate's long poll (BUS_WAIT_MAX_SECONDS, 25 s); with no limit a platform that stopped answering
 * held a tool call (and, on stdio, the session) until the client cut it off.
 */
export const REQUEST_TIMEOUT_MS = 120_000

/** How much of an error body goes into an error message: enough to read the reason, not a whole page. */
export const ERROR_BODY_MAX_CHARS = 2000

function clip(text: string): string {
  return text.length > ERROR_BODY_MAX_CHARS ? `${text.slice(0, ERROR_BODY_MAX_CHARS)}… (${text.length} chars)` : text
}

/**
 * fetch with REQUEST_TIMEOUT_MS and the current tool call's abort signal (toolContext.ts currentSignal):
 * a cancelled call stops its request. A timeout says so in the error instead of a bare AbortError.
 */
async function send(url: string, init: RequestInit): Promise<Response> {
  const call = currentSignal()
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const signal = call ? AbortSignal.any([timeout, call]) : timeout
  try {
    return await fetch(url, { ...init, signal })
  } catch (err) {
    if (timeout.aborted && !call?.aborted) {
      throw new Error(`${init.method ?? 'GET'} ${url.slice(apiBase().length)}: no answer in ${REQUEST_TIMEOUT_MS / 1000} s`)
    }
    throw err
  }
}

/**
 * Marks a write the MCP server or the platform refused (unmapped, refused by the write gate, 403, an
 * approval the platform would not create): jsonResult then answers with isError, so the caller sees a
 * refusal as a failed call, not as data. A card waiting for the Owner is not a refusal.
 */
const REFUSAL = Symbol.for('bifrost.mcp.refusal')

function refusal<T extends object>(body: T): T {
  Object.defineProperty(body, REFUSAL, { value: true, enumerable: false })
  return body
}

export function isRefusal(data: unknown): boolean {
  return data != null && typeof data === 'object' && (data as Record<symbol, unknown>)[REFUSAL] === true
}

function requestHeaders(json: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Bifrost-Session': bifrostSessionId(),
    'X-Bifrost-Harness': harnessOf(),
    ...codeHeaders(),
  }
  const tool = currentTool()
  if (tool) headers['X-Bifrost-MCP-Tool'] = tool
  const token = resolveToken()
  if (token !== '') headers.Authorization = `Bearer ${token}`
  if (json) headers['Content-Type'] = 'application/json'
  return headers
}

function sendsJsonBody(method: string): boolean {
  return method === 'POST' || method === 'PATCH' || method === 'PUT'
}

interface RawReply {
  ok: boolean
  status: number
  text: string
}

async function rawFetch(method: string, path: string, body?: unknown): Promise<RawReply> {
  // A DELETE carries a body only when the caller gives one (2026-11-23: the
  // server's action gate reads release_window_release's who from the body).
  const withBody = sendsJsonBody(method) || (method === 'DELETE' && body != null)
  const headers = requestHeaders(withBody)
  const init: RequestInit = { method, headers }
  if (withBody) init.body = body == null ? '{}' : JSON.stringify(body)
  const r = await send(`${apiBase()}${path}`, init)
  return { ok: r.ok, status: r.status, text: await r.text() }
}

function bodyOrThrow(method: string, path: string, r: RawReply): unknown {
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${clip(r.text)}`)
  return r.text === '' ? {} : (JSON.parse(r.text) as unknown)
}

async function rawSend(method: string, path: string, body?: unknown): Promise<unknown> {
  return bodyOrThrow(method, path, await rawFetch(method, path, body))
}

type ApprovalAnswer = { kind: 'direct' } | { kind: 'stop'; body: unknown }

function asObject(value: unknown): Record<string, unknown> {
  if (value != null && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  return {}
}

/**
 * The tier a request with these params would get, from the platform's classify
 * route (it creates nothing), or undefined when the platform has no such route
 * or cannot answer: then the caller asks by creating, as before.
 */
async function classifyTier(action: string, params: Record<string, unknown>): Promise<string | undefined> {
  try {
    const r = await send(`${apiBase()}/api/v1/actions/${encodeURIComponent(action)}/classify`, {
      method: 'POST',
      headers: requestHeaders(true),
      body: JSON.stringify({ params }),
    })
    if (r.status !== 200) return undefined
    const parsed = asObject(JSON.parse(await r.text()) as unknown)
    const tier = parsed.tier
    return typeof tier === 'string' && ['B', 'C', 'D', 'X'].includes(tier) ? tier : undefined
  } catch {
    return undefined
  }
}

/**
 * The classify route's whole answer for one action and these params: the
 * level a new request would get (tier) beside the catalog's base level
 * (base_tier). It creates and writes nothing.
 */
export async function classifyAction(action: string, params: Record<string, unknown>): Promise<unknown> {
  const r = await send(`${apiBase()}/api/v1/actions/${encodeURIComponent(action)}/classify`, {
    method: 'POST',
    headers: requestHeaders(true),
    body: JSON.stringify({ params }),
  })
  const text = await r.text()
  if (r.status !== 200) throw new Error(`classify ${action}: HTTP ${r.status}: ${text.slice(0, 300)}`)
  return JSON.parse(text) as unknown
}

/**
 * Ask which tier this action is. The classify route answers without creating
 * anything: a tier B action goes to its own route. Any other tier, or a
 * platform without the route, asks by creating: 400 call-directly means the
 * original route, 201 is the card the Owner decides.
 */
async function consultApproval(action: string, params: Record<string, unknown>): Promise<ApprovalAnswer> {
  if ((await classifyTier(action, params)) === 'B') return { kind: 'direct' }
  const r = await send(`${apiBase()}/api/v1/approvals`, {
    method: 'POST',
    headers: requestHeaders(true),
    body: JSON.stringify({
      action,
      params,
      reason: `mcp:${action}`,
      rollback: 'Reverse this action with a new approval if it is executed.',
    }),
  })
  const text = await r.text()
  let parsed: Record<string, unknown> = {}
  if (text !== '') {
    try {
      parsed = asObject(JSON.parse(text) as unknown)
    } catch {
      parsed = { error: text }
    }
  }
  if (r.status === 400 && parsed.error === 'call directly') return { kind: 'direct' }
  // The signed policy covered it and the platform ran the action in place of storing a card
  // (approvalrules.RanDirectlyHeader): the answer is the action's own. Below 400 it is a result, not a refusal
  // (12-09: run_agentrt_migration applied 0066 on PROD and was reported as "approval HTTP 200").
  if (r.headers.get(RAN_DIRECTLY_HEADER)) {
    return { kind: 'stop', body: r.status < 400 ? parsed : refusal({ ...parsed, error: typeof parsed.error === 'string' && parsed.error !== '' ? parsed.error : `${action}: HTTP ${r.status}`, action, status: r.status }) }
  }
  if (r.status === 201) {
    return { kind: 'stop', body: { ...asObject(withApproveHint(parsed)), note: OWNER_WAIT_NOTE } }
  }
  if (r.status === 403) {
    const error = typeof parsed.error === 'string' && parsed.error !== '' ? parsed.error : 'forbidden'
    return { kind: 'stop', body: refusal({ ...parsed, error }) }
  }
  const error = typeof parsed.error === 'string' && parsed.error !== '' ? parsed.error : `approval HTTP ${r.status}`
  return { kind: 'stop', body: refusal({ ...parsed, error, action, status: r.status }) }
}

/**
 * Actions the server guard judges on their own route, so the approvals
 * consult is skipped for them. The consult would create an approval request
 * in the caller's name (reason "mcp:<action>") whenever the signed release
 * policy does not cover a tier C run, without saying why. The direct route
 * lets tier B through, starts a tier C run the policy covers, and otherwise
 * answers 403 "approval required" with the policy's reasons and creates
 * nothing.
 */
// apply_manifest (2026-11-15): since the policy's apply clause was signed the
// consult answers "call directly" for a covered plan and would create a card
// reading "mcp:apply_manifest" for any other; no tool reached the apply route.
const SERVER_JUDGED_ACTIONS: ReadonlySet<string> = new Set(['start_pipeline_run', 'apply_manifest'])

export const APPROVAL_REQUIRED_ERROR = 'approval required'

/** Set by the platform on an approvals answer it ran directly (api/internal/approvalrules RanDirectlyHeader). */
const RAN_DIRECTLY_HEADER = 'X-Bifrost-Ran-Directly'

export const NO_REQUEST_CREATED_NOTE =
  'No approval request was created. Fix what the reasons name and call again, or create the request yourself with request_action in your own words. Release the window first: the platform takes the window itself for an approved run.'

/** The guard's 403 "approval required" as a result; any other body is not one. */
function approvalRequired(text: string, action: string): Record<string, unknown> | undefined {
  let parsed: Record<string, unknown>
  try {
    parsed = asObject(JSON.parse(text) as unknown)
  } catch {
    return undefined
  }
  if (parsed.error !== APPROVAL_REQUIRED_ERROR) return undefined
  // release_policy is the server's list of reasons, passed on as it came;
  // a body without one gets none invented.
  return {
    started: false,
    ...parsed,
    action: typeof parsed.action === 'string' && parsed.action !== '' ? parsed.action : action,
    note: NO_REQUEST_CREATED_NOTE,
  }
}

/** Call the route itself and let the server guard decide. Nothing is posted to /api/v1/approvals. */
async function sendServerJudged(method: string, path: string, body: unknown, action: string): Promise<unknown> {
  const reply = await rawFetch(method, path, body)
  if (reply.status === 403) {
    const refusal = approvalRequired(reply.text, action)
    if (refusal) return refusal
  }
  return bodyOrThrow(method, path, reply)
}

async function sendWrite(method: 'POST' | 'DELETE' | 'PUT', path: string, body?: unknown): Promise<unknown> {
  const plan = planWrite(method, path, body)
  if (plan.kind === 'unmapped' || plan.kind === 'refused') return refusal({ ...plan.body })
  if (plan.kind === 'consult' && SERVER_JUDGED_ACTIONS.has(plan.action)) {
    return sendServerJudged(method, path, body, plan.action)
  }
  if (plan.kind === 'consult') {
    const answer = await consultApproval(plan.action, plan.params)
    if (answer.kind === 'stop') return answer.body
  }
  return rawSend(method, path, body)
}

export async function platformGet(path: string): Promise<unknown> {
  return rawSend('GET', path)
}

/** A GET that also says what was viewed (X-Bifrost-View: page=…; format=…; blocks=…): the platform counts one view per
 *  header (brief_block_reads_total, console_page_views_total), so a face sends it on one read only. */
export async function platformGetViewed(path: string, view: string): Promise<unknown> {
  const r = await send(`${apiBase()}${path}`, { method: 'GET', headers: { ...requestHeaders(false), 'X-Bifrost-View': view } })
  const text = await r.text()
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`)
  return JSON.parse(text) as unknown
}

/** A GET of the UI engine in front of this platform (base: its Console's address), as the same reader. */
export async function engineGet(base: string, path: string, headers: Record<string, string> = {}): Promise<unknown> {
  const r = await send(`${base}${path}`, { method: 'GET', headers: { ...requestHeaders(false), ...headers } })
  const text = await r.text()
  // A read the engine refuses says why in its body ({error}); anything that is not its JSON is not the engine's answer.
  try { return JSON.parse(text) as unknown } catch { throw new Error(`engine: HTTP ${r.status}`) }
}

/** A call of the Lobby's own (its service, below this platform's Console's address), as the same reader; what it says. */
export async function lobbyCall(base: string, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await send(`${base}/lobby/mcp?calls=platform`, { method: 'POST', headers: requestHeaders(true), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const text = await r.text()
  let is: { result?: { isError?: boolean; content?: { text?: string }[] }; error?: string | { message?: string } }
  try { is = JSON.parse(text) as typeof is } catch { throw new Error(`the Lobby: HTTP ${r.status}`) }
  const said = is.result?.content?.map(c => c.text ?? '').join('\n')
  if (!r.ok || said === undefined || is.result?.isError) throw new Error(`the Lobby: ${said ?? (typeof is.error === 'string' ? is.error : is.error?.message) ?? `HTTP ${r.status}`}`)
  return said
}

/** Bypass the write gate. Local bdev tools and the approval routes use this. */
export async function platformSend(method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') return rawSend(method, path, body)
  return rawSend(method, path)
}

export async function platformPost(path: string, body?: unknown): Promise<unknown> {
  return sendWrite('POST', path, body)
}

export async function platformPut(path: string, body?: unknown): Promise<unknown> {
  return sendWrite('PUT', path, body)
}

export async function platformPatch(path: string, body?: unknown): Promise<unknown> {
  return rawSend('PATCH', path, body)
}

export async function platformDelete(path: string, body?: unknown): Promise<unknown> {
  return sendWrite('DELETE', path, body)
}

/**
 * PUT a raw body (an agent runtime artifact). Not through the write gate:
 * runtime state is not a cluster action; runtimeTools refuses writes itself
 * the way the question tools do.
 */
export async function platformUpload(path: string, body: string | Uint8Array, contentType: string, headers: Record<string, string>): Promise<unknown> {
  const all = { ...requestHeaders(false), ...headers, 'Content-Type': contentType }
  const r = await send(`${apiBase()}${path}`, { method: 'PUT', headers: all, body: body as BodyInit })
  const text = await r.text()
  if (!r.ok) throw new Error(`PUT ${path}: HTTP ${r.status} ${clip(text)}`)
  return text === '' ? {} : (JSON.parse(text) as unknown)
}

/** GET a raw body as text, with its media type; bytes is the same body unconverted (an image artifact). */
export async function platformGetText(path: string): Promise<{ media_type: string; text: string; bytes?: Uint8Array }> {
  const r = await send(`${apiBase()}${path}`, { method: 'GET', headers: requestHeaders(false) })
  const bytes = new Uint8Array(await r.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status} ${clip(text)}`)
  return { media_type: r.headers.get('Content-Type') ?? '', text, bytes }
}

export function jsonResult(data: unknown): { content: { type: 'text'; text: string }[]; isError?: true } {
  const content = [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }]
  return isRefusal(data) ? { content, isError: true } : { content }
}
