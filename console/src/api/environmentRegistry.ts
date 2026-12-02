import { useSyncExternalStore } from 'react'

/*
 * The environments as the platform's registry serves them (GET /api/v1/environments, config/environments.yaml): each
 * one's id, label, the namespace its application runs in, its database and its host. The Console loads it once and
 * every page asks it, so no page keeps its own table of environments or namespaces. Not read yet, a namespace is
 * unknown (an empty string), never a guess. The shell's loader is environmentRegistryLoad.ts: this module holds only
 * the registry, so the tests' setup can seed it without loading the reads (and their mocks stay theirs).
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
