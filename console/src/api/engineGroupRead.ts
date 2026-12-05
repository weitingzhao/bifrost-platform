import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { engineUnreachableText, readEngine } from '@/api/engine'
import { type EngineLive, engineDown, engineLiveQuery, engineServes, fetchEngineLive, paramsTheEngineTakes } from '@/api/engineLive'
import { engineLiveGeneration, engineLiveSnapshot, setEngineLiveSnapshot } from '@/api/engineLiveSnapshot'

/*
 * One switch for every grouped engine read (GET /engine/v1/<group>?read=<name>): the engine's own list of what it
 * serves (GET /engine/v1/live) is loaded once at app start and held in engineLiveSnapshot.ts, so a fetcher does not
 * need a flag threaded through its hooks. A read the engine lists goes through the engine, and when the engine cannot
 * answer it the read fails with the engine's reason (never a quiet fall back to the platform). A read it does not
 * list, or every read where no engine runs, reads the platform directly as before; where the engine is down it lists
 * every read, so each one fails with the engine's reason.
 */

let pending: { generation: number; read: Promise<EngineLive | null> } | null = null

export { setEngineLiveSnapshot }

/** The engine's answer, read once if nothing set it yet; a read that fails says the engine is down (never no engine). */
function engineLiveNow(): Promise<EngineLive | null> {
  const held = engineLiveSnapshot()
  if (held !== undefined) return Promise.resolve(held)
  const generation = engineLiveGeneration()
  if (pending?.generation !== generation) {
    pending = {
      generation,
      read: fetchEngineLive().catch((e: unknown) => engineDown(e instanceof Error ? e.message : String(e))).then(live => {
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
    else if (q.isError) setEngineLiveSnapshot(engineDown(q.error instanceof Error ? q.error.message : String(q.error)))
  }, [q.data, q.isError, q.error])
}

/** The engine's answer for `group`/`read`, or null when the engine does not serve it (read the platform then). */
async function engineAnswer<T>(group: string, read: string, params: Record<string, string | undefined>, signal?: AbortSignal, headers?: Record<string, string>) {
  const route = `/engine/v1/${group}`
  const live = await engineLiveNow()
  if (!engineServes(live, route, read)) return null
  const given: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') given[k] = v
  // Only what the engine lists the read as taking: it answers 400 to the rest.
  // The view then lacks what the parameter was for and says so (a plan block: What changed not measured).
  const { take } = paramsTheEngineTakes(live, group, read, given)
  const query: Record<string, string> = { read, ...take }
  const a = await readEngine<T>(route, { query, ...(signal ? { signal } : {}), ...(headers ? { headers } : {}) })
  if (!a.reached) throw new Error(`${read} (engine): ${engineUnreachableText(a)}`)
  return a
}

const evidenceText = (evidence: readonly { detail?: string; outcome: string }[]): string =>
  evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'

/** Through the engine when it serves `group`/`read`; otherwise `platformRead()`. The engine's answer is the platform's, unchanged. */
export async function readThroughEngine<T>(
  group: string,
  read: string,
  params: Record<string, string | undefined>,
  platformRead: () => Promise<T>,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<T> {
  const a = await engineAnswer<T>(group, read, params, signal, headers)
  if (a === null) return platformRead()
  if (a.data == null) throw new Error(`${read} (engine): ${evidenceText(a.evidence)}`)
  return a.data
}

/**
 * For reads whose page shows the platform's failure body (the engine's `keepErrorBody` reads): a platform Response,
 * rebuilt from the engine's envelope when the engine serves the read, so the fetcher parses it exactly as before.
 * A read that went well is a 200 with its JSON; a failed read whose body the engine kept is that body with the
 * platform's status as the evidence carries it (502 when it carries none); a failed read with no body, or an engine
 * that cannot be reached, throws with the engine's reason. Otherwise `platformFetch()`.
 */
export async function responseThroughEngine(
  group: string,
  read: string,
  params: Record<string, string | undefined>,
  platformFetch: () => Promise<Response>,
  signal?: AbortSignal,
): Promise<Response> {
  const a = await engineAnswer<unknown>(group, read, params, signal)
  if (a === null) return platformFetch()
  if (a.data == null) throw new Error(`${read} (engine): ${evidenceText(a.evidence)}`)
  // The platform's status is the evidence's own field (the engine sets it on every answer it got); an engine that
  // predates the field said it only in the detail's words.
  const failed = a.evidence.find(e => e.outcome !== 'read')
  const status = !failed ? 200 : failed.status != null && failed.status >= 400 ? failed.status : Number(/HTTP (\d{3})/.exec(failed.detail ?? '')?.[1] ?? 502)
  return new Response(JSON.stringify(a.data), { status, headers: { 'content-type': 'application/json' } })
}

/**
 * For an engine route of its own (not a listed group read, e.g. /engine/v1/domains, /engine/v1/techtree) whose data is
 * the platform's answer unchanged: through the engine when its live answer lists the route, otherwise `platformRead()`.
 * The engine not reached, or a read it says failed, throws with the engine's reason.
 */
export async function readRouteThroughEngine<T>(
  route: string,
  params: Record<string, string | undefined>,
  platformRead: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const live = await engineLiveNow()
  if (!engineServes(live, route)) return platformRead()
  const query: Record<string, string> = {}
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') query[k] = v
  const a = await readEngine<T>(route, { query, ...(signal ? { signal } : {}) })
  if (!a.reached) throw new Error(`${route} (engine): ${engineUnreachableText(a)}`)
  if (a.data == null) throw new Error(`${route} (engine): ${evidenceText(a.evidence)}`)
  return a.data
}
