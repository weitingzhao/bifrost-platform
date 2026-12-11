/** Where the Lobby is served on its host: its own path, or the root of a page it is drawn in. */
export const here = (): string => (typeof window !== 'undefined' && window.location.pathname.startsWith('/lobby/') ? '/lobby/' : '/')
