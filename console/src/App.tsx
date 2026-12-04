import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadEnvironmentRegistry } from '@/api/environmentRegistryLoad'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { useEffect, useState } from 'react'
import { ConsolePage } from '@/pages/ConsolePage'
import { BriefPage } from '@/pages/brief/BriefPage'
import { isBriefHash } from '@/pages/brief/briefSpec'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  // #brief opens a line's answer as blocks, without the Console's shell (pages/brief).
  const brief = useBriefHash()
  return brief ? <BriefPage /> : <ConsolePage />
}

function useBriefHash(): boolean {
  const [on, setOn] = useState(() => isBriefHash(window.location.hash))
  useEffect(() => {
    const check = () => setOn(isBriefHash(window.location.hash))
    window.addEventListener('hashchange', check)
    return () => window.removeEventListener('hashchange', check)
  }, [])
  return on
}
