/** Where this application's own server passes the platform's API and the UI engine on, and answers for what it keeps itself (/own/): an
 *  application served under a path of the host (the Lobby's /lobby/) asks under it, so that it works with no other
 *  application's server answering. */
const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/$/, '')
export const underBase = (input: RequestInfo | URL, base = BASE): RequestInfo | URL => (base && typeof input === 'string' && /^\/(?:api\/|engine\/|own(?:$|\/)|health(?:$|\?))/.test(input) ? base + input : input)

export const serverFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => fetch(underBase(input), init)
