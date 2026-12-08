import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadEnvironmentRegistry } from '@/api/environmentRegistryLoad'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { useEffect, useState } from 'react'
import { ConsolePage } from '@/pages/ConsolePage'
import { BriefPage } from '@/pages/brief/BriefPage'
import { BriefLobby } from '@/pages/brief/BriefLobby'
import { isBriefHash, parseBriefHash } from '@/pages/brief/briefSpec'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  // #brief opens a line's answer as blocks, without the Console's shell (pages/brief).
  // #brief with nothing after it is the lobby: every summary page (Owner 12-07).
  const brief = useBriefHash()
  return brief === 'lobby' ? <BriefLobby /> : brief ? <BriefPage /> : <ConsolePage />
}

type BriefRoute = 'lobby' | 'page' | false
// The lobby is #brief alone or with only the line it was opened from and its face (#brief?line=10-cockpit&as=text).
const briefRoute = (hash: string): BriefRoute => (!isBriefHash(hash) ? false : parseBriefHash(hash).lobby ? 'lobby' : 'page')

function useBriefHash(): BriefRoute {
  const [on, setOn] = useState(() => briefRoute(window.location.hash))
  useEffect(() => {
    const check = () => setOn(briefRoute(window.location.hash))
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [])
  return on
}
