import { useLoadEnvironmentRegistry } from '@/api/environmentRegistry'
import { ConsolePage } from '@/pages/ConsolePage'

export function App() {
  // The environments (ids, namespaces, hosts) every page asks, read once from the platform's registry.
  useLoadEnvironmentRegistry()
  return <ConsolePage />
}
