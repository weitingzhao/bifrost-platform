import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { LayoutProvider } from '@bifrost/ui'
import { type Pack, WayOut, framedElsewhere } from 'bifrost-sdk'
import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { PlatformAuthProvider } from '@/hooks/PlatformAuthProvider'
import { elsewhere, ours } from '@/lobby/where'
import { BriefPage } from '@/pages/brief/BriefPage'
import { PAGE } from '@/pages/brief/lobby'
import { keepOpener } from '@/pages/brief/opener'
import { HOST_OF } from '@/pages/brief/plugged'
import { useConnections } from '@/pages/brief/usePlugs'
import '@/lobby/lobby.css'
import '@/styles/opsAppearance.css'
import '@bifrost/ui/styles/ops-look'
// The layout layer the LayoutProvider below writes its axes for.
import '@bifrost/ui/styles/layout'

/*
 * Bifrost, as it is plugged into the SDK (bifrost-sdk): its page's half. system.ts is its server's.
 */
const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } })

/** What stands round every page: who is signed in, and what the platform and its engine say of themselves. */
function Round({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <PlatformAuthProvider><LayoutProvider><Begun>{children}</Begun></LayoutProvider></PlatformAuthProvider>
    </QueryClientProvider>
  )
}
function Begun({ children }: { children: ReactNode }) {
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  // The agent that opened the page stays in the address from page to page.
  useEffect(() => { keepOpener(); window.addEventListener('hashchange', keepOpener); return () => window.removeEventListener('hashchange', keepOpener) }, [])
  return children
}

/** An address that is none of the SDK's: a run of blocks, or one of the time the Lobby and the Ops Console were one. */
function Other() {
  const at = window.location.hash, own = ours(at), on = useConnections(), stray = framedElsewhere()
  useEffect(() => { if (!own && on && !stray) window.location.replace(elsewhere(at, on) ?? '#brief') }, [at, own, on, stray])
  return stray ? <WayOut /> : own ? <BriefPage /> : null
}

export default { ...HOST_OF, name: 'Bifrost', page: PAGE, Round, Other } satisfies Pack
