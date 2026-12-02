import { useEffect, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'

/*
 * What the platform this Console is served from says about itself (GET /health): its repository, the namespace its
 * pod runs in, the PROD console's host and the preview origins a console may open (config/clusters.yaml). Read once by
 * the shell and handed to every page, so no page keeps a copy. A field not read yet, or one the platform does not
 * give, is null: the page says so, it never falls back to a written-down value.
 */
export type PlatformIdentity = {
  /** Whether /health answered at all. */
  read: boolean
  /** Why it did not, when it failed. */
  error: string | null
  repo: string | null
  namespace: string | null
  consoleHost: string | null
  previewOrigins: readonly string[] | null
}

const UNREAD: PlatformIdentity = { read: false, error: null, repo: null, namespace: null, consoleHost: null, previewOrigins: null }
let identity: PlatformIdentity = UNREAD
const listeners = new Set<() => void>()

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/** The identity from a /health body: each field only when it is there and well formed. */
export function identityOf(body: Record<string, unknown>): PlatformIdentity {
  const origins = Array.isArray(body.preview_origins) ? body.preview_origins.filter((o): o is string => typeof o === 'string' && /^https?:\/\/[^/]+$/.test(o)) : null
  return { read: true, error: null, repo: str(body.repo), namespace: str(body.namespace), consoleHost: str(body.console_host)?.toLowerCase() ?? null, previewOrigins: origins }
}

export function setPlatformIdentity(next: PlatformIdentity): void {
  identity = next
  for (const l of listeners) l()
}
export const platformIdentity = (): PlatformIdentity => identity

export function usePlatformIdentity(): PlatformIdentity {
  return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => identity, () => identity)
}

export async function fetchPlatformIdentity(signal?: AbortSignal): Promise<PlatformIdentity> {
  const r = await serverFetch('/health', { cache: 'no-store', ...(signal ? { signal } : {}) })
  if (!r.ok) throw new Error(`health: HTTP ${r.status}`)
  return identityOf((await r.json()) as Record<string, unknown>)
}

/** Mounted once by the shell: reads /health and hands what it says about the platform to every page. */
export function useLoadPlatformIdentity(): void {
  const q = useQuery({ queryKey: ['platform', 'identity'], queryFn: ({ signal }) => fetchPlatformIdentity(signal), staleTime: 300_000, retry: 1 })
  useEffect(() => {
    if (q.data) setPlatformIdentity(q.data)
    else if (q.isError) setPlatformIdentity({ ...UNREAD, error: q.error instanceof Error ? q.error.message : 'request failed' })
  }, [q.data, q.isError, q.error])
}
