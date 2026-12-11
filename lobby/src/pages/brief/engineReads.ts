import CONNECTION from './engineReads.json'

/*
 * The engine's reads (connection bifrost) as a block asks for them: by name. The page asks through the engine
 * (api/engineGroupRead), an agent through it as well (get_brief, engineAnswer). A read's platform address is written in
 * the engine alone; engineReads.json, which says what a read is of, is its src/connections/bifrost/read-paths.json copied.
 */

/** One engine read: GET /engine/v1/<group>?read=<name>&<params>. `older` are the asks an older engine takes, in turn
 *  after `params` (askInTurn), for an engine that answers 400 "takes no parameter". */
export type EngineRead = { group: string; name: string; params: Record<string, string>; older?: Record<string, string>[]; headers?: Record<string, string> }

const READS: Readonly<Record<string, string>> = CONNECTION.reads

/** The platform address an engine read is of. */
export function addressOf({ group, name, params }: Pick<EngineRead, 'group' | 'name' | 'params'>): string {
  let path = READS[`${group}:${name}`]
  if (!path) throw new Error(`the engine's connection has no read ${group}:${name} (engineReads.json)`)
  const rest = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) { if (path.includes(`{${k}}`)) path = path.replace(`{${k}}`, encodeURIComponent(v)); else rest.set(k, v) }
  return `${path}${rest.size ? `?${rest}` : ''}`
}

/** The platform address a read is of: its name in the registry's `reads`, and in what was saved or kept of it. */
export const addressOfRead = (r: { engine?: EngineRead; path?: string }): string => r.path ?? addressOf(r.engine!)

/** The first ask the engine takes; any other failure is the read's. */
export async function askInTurn<T>(asks: Record<string, string>[], ask: (params: Record<string, string>) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await ask(asks[i]!)
    } catch (e) {
      if (i + 1 >= asks.length || !/takes no parameter/.test(String(e))) throw e
    }
  }
}

/** An engine read where there is no page: ask is one GET of the engine's (a path from /engine/v1), its JSON. What the
 *  engine could not read throws with its reason. */
export function engineAnswer(read: EngineRead, ask: (path: string, headers?: Record<string, string>) => Promise<unknown>): Promise<unknown> {
  return askInTurn([read.params, ...(read.older ?? [])], async params => {
    const given = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== ''))
    const a = (await ask(`/engine/v1/${read.group}?${new URLSearchParams({ read: read.name, ...given })}`, read.headers)) as { data?: unknown; error?: unknown; evidence?: { detail?: string; outcome: string }[] } | null
    if (a?.data == null) throw new Error(`${read.name} (engine): ${(a?.evidence ?? []).map(e => e.detail ?? e.outcome).join('; ') || (typeof a?.error === 'string' ? a.error : 'no data')}`)
    return a.data
  })
}
