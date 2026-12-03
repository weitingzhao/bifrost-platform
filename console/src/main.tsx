import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LayoutProvider } from '@bifrost/ui'
import { App } from './App'
import { LiveRefresh } from '@/domains/foundation/bus/liveRefresh'
import { PlatformAuthProvider } from '@/hooks/PlatformAuthProvider'
import { registerServiceWorker } from '@/pwa/serviceWorker'
import { ConsoleRootBoundary } from '@/pwa/ConsoleCrashScreen'
import './index.css'
import './styles/opsAppearance.css'
import './styles/opsShell.css'
import './styles/opsForYou.css'
import './styles/opsWorkspace.css'
import './styles/opsDecisions.css'
// The Console's dark look (ui 0.88.0, opt-in): colours, controls, dialogs and menus of the shared parts.
import '@bifrost/ui/styles/ops-look'
// The layout layer the LayoutProvider below writes its axes for: without it a sheet or dialog on a phone sits below
// the screen (ui landing note 2026-12-02).
import '@bifrost/ui/styles/layout'

registerServiceWorker()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConsoleRootBoundary>
      <QueryClientProvider client={queryClient}>
        <LiveRefresh queryClient={queryClient} />
        <PlatformAuthProvider>
          {/* The design system's layout axes (width tier, input): wide tables keep 2–3 columns on a phone (compactKeep). */}
          <LayoutProvider>
            <App />
          </LayoutProvider>
        </PlatformAuthProvider>
      </QueryClientProvider>
    </ConsoleRootBoundary>
  </StrictMode>
)
