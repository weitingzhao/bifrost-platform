import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { serverFetch } from '@/api/serverContact'
import { readThroughEngine } from '@/api/engineGroupRead'
import { setEnvironmentRegistry, type EnvironmentEntry } from '@/api/environmentRegistry'

/* The read behind the environment registry (environmentRegistry.ts): GET /api/v1/environments, through the engine where it serves it. */

export async function fetchEnvironments(signal?: AbortSignal): Promise<EnvironmentEntry[]> {
  // Through the engine where it serves infra/environments; the platform directly where no engine runs.
  const body = await readThroughEngine<{ environments?: EnvironmentEntry[] }>('infra', 'environments', {}, async () => {
    const r = await serverFetch('/api/v1/environments', signal ? { signal } : undefined)
    if (!r.ok) throw new Error(`environments: HTTP ${r.status}`)
    return (await r.json()) as { environments?: EnvironmentEntry[] }
  }, signal)
  return (body.environments ?? []).filter(e => typeof e?.id === 'string')
}

/** Mounted once by the shell: reads the registry and hands it to every page. */
export function useLoadEnvironmentRegistry(): void {
  const q = useQuery({ queryKey: ['environments'], queryFn: ({ signal }) => fetchEnvironments(signal), staleTime: 300_000, retry: 1 })
  useEffect(() => { if (q.data) setEnvironmentRegistry(q.data) }, [q.data])
}
