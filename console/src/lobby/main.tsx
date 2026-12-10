import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LayoutProvider } from '@bifrost/ui'
import { LobbyApp } from './LobbyApp'
import { LobbyBoundary } from './LobbyBoundary'
import { PlatformAuthProvider } from '@/hooks/PlatformAuthProvider'
import './lobby.css'
import '../styles/opsAppearance.css'
import '@bifrost/ui/styles/ops-look'
// The layout layer the LayoutProvider below writes its axes for.
import '@bifrost/ui/styles/layout'

/*
 * The Lobby, an application of its own: what starts when its address opens (/lobby/). It is built by
 * vite.lobby.config.ts and shares with the Console only what neither owns (__tests__/twoApps.test.ts).
 */
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LobbyBoundary>
      <QueryClientProvider client={queryClient}>
        <PlatformAuthProvider>
          <LayoutProvider>
            <LobbyApp />
          </LayoutProvider>
        </PlatformAuthProvider>
      </QueryClientProvider>
    </LobbyBoundary>
  </StrictMode>
)
