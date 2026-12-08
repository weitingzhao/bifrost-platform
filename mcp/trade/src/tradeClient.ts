const gateway = () => (process.env.TRADE_API_GATEWAY ?? 'http://127.0.0.1:80').replace(/\/$/, '')

const gatewayHost = () => process.env.TRADE_API_GATEWAY_HOST?.trim() ?? ''

/** How long one Trade API read may take (the platform MCP server's limit; mcp/platform/src/platformClient.ts). */
export const TRADE_REQUEST_TIMEOUT_MS = 120_000

/** How much of an error body goes into an error message. */
export const ERROR_BODY_MAX_CHARS = 2000

/**
 * GET a Trade API path. `signal` is the tool call's (the SDK aborts it when the client cancels): a cancelled call
 * stops its request. A request that takes longer than timeoutMs fails saying so.
 */
export async function tradeGet(path: string, signal?: AbortSignal, timeoutMs = TRADE_REQUEST_TIMEOUT_MS): Promise<unknown> {
  const url = path.startsWith('http') ? path : `${gateway()}${path.startsWith('/') ? path : `/${path}`}`
  const headers: Record<string, string> = {}
  const host = gatewayHost()
  if (host) {
    headers.Host = host
  }
  const timeout = AbortSignal.timeout(timeoutMs)
  let res: Response
  try {
    res = await fetch(url, { method: 'GET', headers, signal: signal ? AbortSignal.any([timeout, signal]) : timeout })
  } catch (err) {
    if (timeout.aborted && !signal?.aborted) throw new Error(`Trade API GET ${url}: no answer in ${timeoutMs / 1000} s`)
    throw err
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const body = text.length > ERROR_BODY_MAX_CHARS ? `${text.slice(0, ERROR_BODY_MAX_CHARS)}… (${text.length} chars)` : text
    throw new Error(`Trade API GET ${url}: HTTP ${res.status}${body ? ` ${body}` : ''}`)
  }
  const ct = res.headers.get('content-type') ?? ''
  if (ct.includes('application/json')) {
    return res.json()
  }
  return { body: await res.text() }
}

export function jsonResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] }
}
