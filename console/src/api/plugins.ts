import { useQueries, useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'

/*
 * The plugins the platform runs, as GET /api/v1/plugins lists them (tenant/assembly's one list, which also serves
 * each plugin's status route). Pages list plugins from here and read each one's reach from its status_path; a
 * plugin added on the platform shows without a console change.
 */

export type PluginEntry = { id: string; name: string; repo: string; status_path: string }
export type PluginReach = 'ok' | 'degraded' | 'fail' | 'unknown'
type StatusBody = { reachability?: string; reachable?: boolean; error?: string | null; hint?: string | null }

export function parsePluginList(body: unknown): PluginEntry[] {
  const rows = (body as { plugins?: unknown } | null)?.plugins
  if (!Array.isArray(rows)) return []
  return rows.flatMap(r => {
    const o = r as Record<string, unknown>
    return typeof o.id === 'string' && typeof o.status_path === 'string'
      ? [{ id: o.id, name: typeof o.name === 'string' && o.name ? o.name : o.id, repo: typeof o.repo === 'string' ? o.repo : '', status_path: o.status_path }]
      : []
  })
}

export async function fetchPluginList(signal?: AbortSignal): Promise<PluginEntry[]> {
  const r = await serverFetch('/api/v1/plugins', signal ? { signal } : undefined)
  if (!r.ok) throw new Error(`plugins: HTTP ${r.status}`)
  return parsePluginList(await r.json())
}

/** A plugin's reach from its status answer, the same reading the plugin manage pages use. */
export function statusReach(status: StatusBody | undefined): PluginReach {
  if (status == null) return 'unknown'
  if (status.error != null && status.error !== '') return status.hint != null && status.reachable !== true ? 'unknown' : 'fail'
  if (status.reachability === 'ok' || status.reachability === 'degraded' || status.reachability === 'fail') return status.reachability
  return status.reachable === true ? 'ok' : 'unknown'
}

async function fetchStatus(path: string, signal?: AbortSignal): Promise<StatusBody> {
  const r = await serverFetch(path, signal ? { signal } : undefined)
  const body = (await r.json().catch(() => ({}))) as StatusBody
  return r.ok ? body : { ...body, reachable: false, error: body.error || `HTTP ${r.status}` }
}

export type PluginState = PluginEntry & { reach: PluginReach; loading: boolean }

/** The platform's plugins with each one's reach; `list` is undefined while read, `error` set when the list failed. */
export function usePlugins(enabled = true, refetchMs = 30_000): { list: PluginState[] | undefined; error: string | null; refetch: () => void } {
  const listQ = useQuery({ queryKey: ['plugins', 'list'], queryFn: ({ signal }) => fetchPluginList(signal), enabled, staleTime: 300_000, retry: 1 })
  const entries = listQ.data ?? []
  const statusQs = useQueries({
    queries: entries.map(p => ({ queryKey: ['plugins', 'status', p.id], queryFn: ({ signal }: { signal?: AbortSignal }) => fetchStatus(p.status_path, signal),
      enabled, refetchInterval: refetchMs, retry: 1 })),
  })
  const list = listQ.data?.map((p, i) => {
    const q = statusQs[i]
    // A read that failed or is paused offline is unknown, not the last answer that arrived.
    return { ...p, loading: q?.isLoading ?? true, reach: q == null || q.isError || q.isPaused ? 'unknown' : statusReach(q.data) }
  })
  return {
    list,
    error: listQ.isError ? String((listQ.error as Error)?.message ?? listQ.error) : null,
    refetch: () => { void listQ.refetch(); statusQs.forEach(q => void q.refetch()) },
  }
}
