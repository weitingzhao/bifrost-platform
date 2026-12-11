import { createElement, useEffect, useState } from 'react'
import { useIsFetching, useQuery } from '@tanstack/react-query'
import { authedFetch } from '@/api/client'
import { LOBBY, lobbyShows } from '@/lib/lobby'

/*
 * A widget of the Lobby's in a page of the Console, for as long as the Lobby is connected to it; unplugged, nothing.
 * The Console takes in none of its code: a script at the Lobby's address makes the element, which draws the widget in a
 * frame and says so where it was not read.
 */

/** The Lobby's script, asked for once; whether it came. */
let script: Promise<boolean> | null = null
const loaded = () => (script ??= new Promise<boolean>(resolve => {
  const el = Object.assign(document.createElement('script'), { src: `${LOBBY}embed.js` })
  el.addEventListener('load', () => resolve(true))
  el.addEventListener('error', () => { el.remove(); script = null; resolve(false) })
  document.head.append(el)
}))

export function LobbyWidget({ of }: { of: string }) {
  // After the page's own reads: it stands on that page, and takes none of its turns.
  const busy = useIsFetching({ predicate: q => q.queryKey[0] !== 'lobby' }) > 0, [turn, setTurn] = useState(false)
  useEffect(() => {
    if (busy || turn) return
    const t = setTimeout(() => setTurn(true), 50)
    return () => clearTimeout(t)
  }, [busy, turn])
  const kept = useQuery({ enabled: turn, queryKey: ['lobby', 'connections'], queryFn: async ({ signal }) => (await authedFetch('Lobby', `${LOBBY}own/changes`, { signal })).json() as Promise<unknown>, staleTime: 60_000, refetchInterval: 60_000, retry: false })
  const on = lobbyShows(kept.data, of), [came, setCame] = useState<boolean | null>(null)
  useEffect(() => {
    if (!on) return
    let here = true
    void loaded().then(x => { if (here) setCame(x) })
    return () => { here = false }
  }, [on, kept.dataUpdatedAt])
  if (!on || came === null) return null
  return came ? createElement('sdk-widget', { of, 'data-testid': 'lobby-widget' }) : <p className="m-0 text-sm text-muted-foreground" data-testid="lobby-widget">The Lobby does not answer, so its widget {of} is not shown.</p>
}
