import { serverFetch } from '@/api/serverContact'
import { getPlatformOperatorToken } from '@/lib/platformAuth'
import { containsSignInData, signInSafeError } from '@/lib/signInError'

/**
 * An id as one path segment, its colons kept: the platform's ids hold them (sha256:…, R2:2.1-3, routing:dev), and an
 * escaped %3A once named no row (2026-10-21 PROD: the plan's import request read 404 and Work showed no plan). The
 * platform now unescapes too; keeping the colon does not depend on it (mcp runtimeTools id does the same).
 */
export const pathSegment = (id: string): string => encodeURIComponent(id).replace(/%3A/gi, ':')

/** Current operator bearer token (empty string when unauthenticated). */
export function operatorToken(): string {
  return getPlatformOperatorToken()
}

/** A plain-text error body short enough to be one line of a page; markup (a proxy's HTML page) never is. */
export function plainDetail(text: string | null): string | null {
  const t = text?.trim() ?? ''
  return t !== '' && t.length <= 200 && !t.includes('\n') && !/[<>]/.test(t) ? t : null
}

/** The body as text, or null when the response only offers json() (test doubles) or cannot be read. */
async function bodyText(r: Response): Promise<string | null> {
  if (typeof r.text !== 'function') return null
  try { return await r.text() } catch { return null }
}

/**
 * Parse platform-api error JSON into a prefixed Error. A body that is not JSON is kept only as one short plain line;
 * anything else, such as a gateway's HTML 502 page, leaves the status alone (Loop Overview showed nginx's whole
 * 502 page as a line of its answer, 10-cockpit/I1 2026-12-05).
 */
export async function parseError(prefix: string, r: Response, token = ''): Promise<Error> {
  let detail = `HTTP ${r.status}`
  const text = await bodyText(r)
  try {
    const body = (text != null ? JSON.parse(text) : await r.json()) as {
      error?: string
      message?: string
      detail?: string
      hint?: string
    }
    const raw = JSON.stringify(body)
    if (containsSignInData(raw, token)) return new Error(signInSafeError(raw, token, r.status))
    const head = body.error ?? body.message ?? detail
    const parts = [head]
    if (body.detail != null && body.detail.trim() !== '' && body.detail !== head) {
      parts.push(body.detail.trim())
    }
    if (body.hint != null && body.hint.trim() !== '') {
      parts.push(body.hint.trim())
    }
    detail = parts.join(' — ')
  } catch {
    const plain = plainDetail(text)
    if (plain != null) detail = `HTTP ${r.status} — ${plain}`
  }
  return new Error(signInSafeError(`${prefix}: ${detail}`, token, r.status))
}

/**
 * Authenticated fetch with JSON content-type and Bearer token.
 * Throws a prefixed Error when response is not ok.
 */
export async function authedFetch(
  prefix: string,
  input: RequestInfo | URL,
  init: RequestInit = {},
  errorParser: typeof parseError = parseError,
): Promise<Response> {
  const token = operatorToken()
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  if (token !== '') headers.set('Authorization', `Bearer ${token}`)
  let r: Response
  try {
    r = await serverFetch(input, { ...init, headers })
  } catch (error) {
    if (error instanceof Error) error.message = signInSafeError(error.message, token)
    throw error
  }
  if (!r.ok) throw await errorParser(prefix, r, token)
  return r
}

/** Build Authorization (+ optional JSON Content-Type) headers. */
export function authHeaders(json = false): Headers {
  const headers = new Headers()
  if (json) headers.set('Content-Type', 'application/json')
  const token = operatorToken()
  if (token !== '') headers.set('Authorization', `Bearer ${token}`)
  return headers
}
