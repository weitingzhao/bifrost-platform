import { useSyncExternalStore } from 'react'

let lastContact: number | null = null
const listeners = new Set<() => void>()

export function recordServerContact(): void {
  lastContact = Date.now()
  listeners.forEach(listener => listener())
}

export function getServerContact(): number | null { return lastContact }
export function subscribeServerContact(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useServerContact(): number | null {
  return useSyncExternalStore(subscribeServerContact, getServerContact, getServerContact)
}

/** Where this application's own server passes the platform's API on, and answers for what it keeps itself (/own/): an
 *  application served under a path of the host (the Lobby's /lobby/) asks under it, so that it works with no other
 *  application's server answering. */
const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/$/, '')
export const underBase = (input: RequestInfo | URL, base = BASE): RequestInfo | URL => (base && typeof input === 'string' && /^\/(?:api\/|own(?:$|\/)|health(?:$|\?))/.test(input) ? base + input : input)

/** Records response headers, including errors; never records a failed/aborted fetch. */
export async function serverFetch(input: RequestInfo | URL, init?: RequestInit, options: { observe?: boolean } = {}): Promise<Response> {
  const response = await fetch(underBase(input), init)
  if (options.observe !== false && !init?.signal?.aborted) recordServerContact()
  return response
}

/** Test isolation without remounting the module's subscribers. */
export function resetServerContact(): void {
  lastContact = null
  listeners.forEach(listener => listener())
}
