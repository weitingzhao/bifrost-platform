import { useSyncExternalStore } from 'react'

/*
 * The environments as the platform's registry serves them (GET /api/v1/environments, config/environments.yaml): each
 * one's id, label, the namespace its application runs in, its database and its host. The Console loads it once and
 * every page asks it, so no page keeps its own table of environments or namespaces. Not read yet, a namespace is
 * unknown (an empty string), never a guess. The shell's loader is environmentRegistryLoad.ts: this module holds only
 * the registry, so the tests' setup can seed it without loading the reads (and their mocks stay theirs).
 */
export type EnvironmentEntry = {
  id: string; label: string; namespace?: string; database?: string; ingress_host?: string
  /** Whether Stop all may be pressed in this environment (absent from an older platform: not read). */
  stoppable?: boolean
  /** The Trade daemon's workloads in this environment; absent when the registry declares none. */
  daemon_workloads?: string[]
}

let entries: readonly EnvironmentEntry[] = []
let loaded = false
const listeners = new Set<() => void>()

export function setEnvironmentRegistry(list: readonly EnvironmentEntry[]): void {
  entries = list
  loaded = true
  for (const l of listeners) l()
}
export const environmentRegistry = (): readonly EnvironmentEntry[] => entries
/** Whether the registry has been read (an empty list read is not the same as not read). */
export const environmentRegistryLoaded = (): boolean => loaded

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

/** Whether Stop all may be pressed here, and why not: the registry's stoppable for this environment, said when unread. */
export function stoppableIn(env: string, registry: readonly EnvironmentEntry[], loaded: boolean): { ok: boolean; why: string } {
  if (!loaded) return { ok: false, why: 'Which environments may stop is not read (GET /api/v1/environments); Stop all is disabled' }
  const e = registry.find(x => x.id === env)
  if (!e) return { ok: false, why: `The platform's registry does not list ${env.toUpperCase()}; Stop all is disabled` }
  if (e.stoppable === undefined) return { ok: false, why: `The platform does not say whether ${env.toUpperCase()} may stop; Stop all is disabled` }
  return e.stoppable ? { ok: true, why: '' } : { ok: false, why: `${env.toUpperCase()} is not marked stoppable in the platform's registry; Stop all is disabled` }
}

/**
 * Whether a workload is one of the environment's declared daemon workloads (environments[].daemon_workloads): the
 * registry's word, shown as such. Display only: what the row's buttons act on is not decided here.
 */
export function daemonDeclared(env: string, name: string, registry: readonly EnvironmentEntry[], loaded: boolean): { declared: boolean; why: string } {
  if (!loaded) return { declared: false, why: 'registry not read' }
  const list = registry.find(e => e.id === env)?.daemon_workloads
  if (list === undefined) return { declared: false, why: 'daemon workloads not declared' }
  return list.includes(name) ? { declared: true, why: '' } : { declared: false, why: `not among ${env.toUpperCase()}'s declared daemon workloads` }
}
