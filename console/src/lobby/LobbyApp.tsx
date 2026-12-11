import { useEffect, useState } from 'react'
import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { BriefPage } from '@/pages/brief/BriefPage'
import { ScopePage, useScope } from '@/pages/brief/lobby'
import { keepOpener } from '@/pages/brief/opener'
import { useConnections } from '@/pages/brief/usePlugs'
import { elsewhere, ours } from './where'

/** The Lobby's pages: a class over every domain, one domain or one widget (ScopePage), or a run of blocks. */
export function LobbyApp() {
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  const at = useAddress(), scope = useScope()
  // The agent that opened the page stays in the address from page to page.
  useEffect(() => { keepOpener(); window.addEventListener('hashchange', keepOpener); return () => window.removeEventListener('hashchange', keepOpener) }, [])
  const on = useConnections(), own = ours(at)
  useEffect(() => { if (!own && on) window.location.replace(elsewhere(at, on) ?? '#brief') }, [at, own, on])
  if (!own) return null
  return scope ? <ScopePage scope={scope} /> : <BriefPage />
}

/** The address's hash. The Lobby's bare address is its first page. */
function useAddress(): string {
  const read = () => { if (!window.location.hash) window.history.replaceState(window.history.state, '', '#brief'); return window.location.hash }
  const [hash, set] = useState(read)
  useEffect(() => { const on = () => set(read()); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on) }, [])
  return hash
}
