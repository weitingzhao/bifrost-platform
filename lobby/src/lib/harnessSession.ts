import { serverFetch } from '@/api/serverContact'
import { platformIdentity } from '@/api/platformIdentity'

const originsKey = 'bifrost_harness_session_origins'

/**
 * The preview origins a session may be opened on: the platform's own list (GET /health preview_origins, from
 * config/clusters.yaml), null while it is not read. Nothing here lists addresses.
 */
export function harnessOrigins(): ReadonlySet<string> | null {
  const list = platformIdentity().previewOrigins
  return list ? new Set(list) : null
}

/**
 * The origins a session was opened on, to revoke at sign-out. Each was on the platform's list when it was stored; with
 * the list read, only those still on it are kept, and with it unread every stored https origin is (the gateway also
 * expires the session).
 */
function openedOrigins(): string[] {
  try {
    const origins: unknown = JSON.parse(window.localStorage.getItem(originsKey) ?? '[]')
    if (!Array.isArray(origins)) return []
    const allowed = harnessOrigins()
    return origins.filter((origin): origin is string => typeof origin === 'string' && (allowed ? allowed.has(origin) : /^https:\/\/[^/]+$/.test(origin)))
  } catch {
    return []
  }
}

function revoke(origin: string) {
  return serverFetch(origin + '/.bifrost/logout', {
    method: 'POST', credentials: 'include', keepalive: true, redirect: 'error',
  }).catch(() => undefined)
}

export function revokeHarnessSessions(): void {
  for (const origin of openedOrigins()) void revoke(origin)
  try { window.localStorage.removeItem(originsKey) } catch { /* Private storage may be disabled. */ }
}
