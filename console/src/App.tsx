import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadEnvironmentRegistry } from '@/api/environmentRegistryLoad'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { useEffect, useState } from 'react'
import { ConsolePage } from '@/pages/ConsolePage'
import { BriefPage } from '@/pages/brief/BriefPage'
import { ScopePage, useScope } from '@/pages/brief/ScopePage'
import { keepOpener } from '@/pages/brief/opener'
import { isBriefHash } from '@/pages/brief/briefSpec'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  // #brief opens a line's answer as blocks, without the Console's shell (pages/brief).
  // A class over every domain, one domain or one widget of it is one page (ScopePage): #brief alone, #brief?preset=ci.
  const brief = useBriefHash()
  const scope = useScope()
  // The agent that opened the page stays in the address from page to page.
  useEffect(() => { keepOpener(); window.addEventListener('hashchange', keepOpener); return () => window.removeEventListener('hashchange', keepOpener) }, [])
  if (scope) return <ScopePage scope={scope} />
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
