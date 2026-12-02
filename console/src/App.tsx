import { useLoadEngineLive } from '@/api/engineGroupRead'
import { useLoadEnvironmentRegistry } from '@/api/environmentRegistryLoad'
import { useLoadPlatformIdentity } from '@/api/platformIdentity'
import { ConsolePage } from '@/pages/ConsolePage'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  // What the platform says about itself (GET /health): its repo, namespace, the PROD console's host, preview origins.
  useLoadPlatformIdentity()
  // Which reads the UI engine serves here (none where no engine runs), read once; grouped reads go through it.
  useLoadEngineLive()
  return <ConsolePage />
}
