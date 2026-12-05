import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { readThroughEngine } from '@/api/engineGroupRead'
import { setEnvironmentRegistry, type EnvironmentEntry } from '@/api/environmentRegistry'

/* The read behind the environment registry (environmentRegistry.ts): GET /api/v1/environments, through the engine. */

export async function fetchEnvironments(signal?: AbortSignal): Promise<EnvironmentEntry[]> {
  const body = await readThroughEngine<{ environments?: EnvironmentEntry[] }>('infra', 'environments', {}, signal)
  return (body.environments ?? []).filter(e => typeof e?.id === 'string')
}

/** Mounted once by the shell: reads the registry and hands it to every page. */
export function useLoadEnvironmentRegistry(): void {
  const q = useQuery({ queryKey: ['environments'], queryFn: ({ signal }) => fetchEnvironments(signal), staleTime: 300_000, retry: 1 })
  useEffect(() => { if (q.data) setEnvironmentRegistry(q.data) }, [q.data])
}
