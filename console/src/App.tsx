import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadEnvironmentRegistry } from '@/api/environmentRegistryLoad'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { useEffect, useState } from 'react'
import { ConsolePage } from '@/pages/ConsolePage'
import { lobbyAddress } from '@/lib/lobby'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  return useLobbyAddress() ? null : <ConsolePage />
}

/** An address of the Lobby's, sent on to it; true while that loads. */
function useLobbyAddress(): boolean {
  const [to, setTo] = useState(() => lobbyAddress(window.location.hash))
  useEffect(() => {
    const check = () => setTo(lobbyAddress(window.location.hash))
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [])
  useEffect(() => { if (to) window.location.replace(to) }, [to])
  return to != null
}
