import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { engineUnreachableText, readEngine } from '@/api/engine'
import { type EngineLive, engineLiveQuery, engineServes, fetchEngineLive } from '@/api/engineLive'
import { engineLiveGeneration, engineLiveSnapshot, setEngineLiveSnapshot } from '@/api/engineLiveSnapshot'

/*
 * One switch for every grouped engine read (GET /engine/v1/<group>?read=<name>): the engine's own list of what it
 * serves (GET /engine/v1/live) is loaded once at app start and held in engineLiveSnapshot.ts, so a fetcher does not
 * need a flag threaded through its hooks. A read the engine lists goes through the engine, and when the engine cannot
 * answer it the read fails with the engine's reason (never a quiet fall back to the platform). A read it does not
 * list, or every read where no engine runs, reads the platform directly as before.
 */

let pending: { generation: number; read: Promise<EngineLive | null> } | null = null

export { setEngineLiveSnapshot }

/** The engine's answer, read once if nothing set it yet; a failed read counts as no engine. */
function engineLiveNow(): Promise<EngineLive | null> {
  const held = engineLiveSnapshot()
  if (held !== undefined) return Promise.resolve(held)
  const generation = engineLiveGeneration()
  if (pending?.generation !== generation) {
    pending = {
      generation,
      read: fetchEngineLive().catch(() => null).then(live => {
        if (engineLiveGeneration() === generation) setEngineLiveSnapshot(live)
        return engineLiveSnapshot() ?? null
      }),
    }
  }
  return pending.read
}

/** Mounted once by the shell: reads the engine's list and hands it to every grouped read. */
export function useLoadEngineLive(): void {
  const q = useQuery(engineLiveQuery)
  useEffect(() => {
    if (q.data !== undefined) setEngineLiveSnapshot(q.data)
    else if (q.isError) setEngineLiveSnapshot(null)
  }, [q.data, q.isError])
}

/** Through the engine when it serves `group`/`read`; otherwise `platformRead()`. The engine's answer is the platform's, unchanged. */
export async function readThroughEngine<T>(
  group: string,
  read: string,
  params: Record<string, string | undefined>,
  platformRead: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const route = `/engine/v1/${group}`
  if (!engineServes(await engineLiveNow(), route, read)) return platformRead()
  const query: Record<string, string> = { read }
  for (const [k, v] of Object.entries(params)) if (v !== undefined) query[k] = v
  const a = await readEngine<T>(route, { query, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(`${read} (engine): ${engineUnreachableText(a)}`)
  if (a.data == null) throw new Error(`${read} (engine): ` + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
  return a.data
}
