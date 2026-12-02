import { useEffect, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'

/*
 * The environments as the platform's registry serves them (GET /api/v1/environments, config/environments.yaml): each
 * one's id, label, the namespace its application runs in, its database and its host. The Console loads it once and
 * every page asks it, so no page keeps its own table of environments or namespaces. Not read yet, a namespace is
 * unknown (an empty string), never a guess.
 */
export type EnvironmentEntry = { id: string; label: string; namespace?: string; database?: string; ingress_host?: string }

let entries: readonly EnvironmentEntry[] = []
const listeners = new Set<() => void>()

export function setEnvironmentRegistry(list: readonly EnvironmentEntry[]): void {
  entries = list
  for (const l of listeners) l()
}
export const environmentRegistry = (): readonly EnvironmentEntry[] => entries

/** The application namespace of an environment, or '' while the registry is unread or names none. */
export const tradeNamespace = (env: string): string => entries.find(e => e.id === env)?.namespace ?? ''
/** The environment whose application runs in this namespace, or null. */
export const envOfNamespace = (namespace: string | undefined): string | null =>
  namespace ? entries.find(e => e.namespace === namespace)?.id ?? null : null

export function useEnvironmentRegistry(): readonly EnvironmentEntry[] {
  return useSyncExternalStore(
    cb => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => entries,
    () => entries,
  )
}

async function fetchEnvironments(signal?: AbortSignal): Promise<EnvironmentEntry[]> {
  const r = await serverFetch('/api/v1/environments', signal ? { signal } : undefined)
  if (!r.ok) throw new Error(`environments: HTTP ${r.status}`)
  const body = (await r.json()) as { environments?: EnvironmentEntry[] }
  return (body.environments ?? []).filter(e => typeof e?.id === 'string')
}

/** Mounted once by the shell: reads the registry and hands it to every page. */
export function useLoadEnvironmentRegistry(): void {
  const q = useQuery({ queryKey: ['environments'], queryFn: ({ signal }) => fetchEnvironments(signal), staleTime: 300_000, retry: 1 })
  useEffect(() => { if (q.data) setEnvironmentRegistry(q.data) }, [q.data])
}
