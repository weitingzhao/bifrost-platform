import { beforeEach } from 'vitest'
import { setEnvironmentRegistry } from '@/api/environmentRegistry'

/** The registry as the platform serves it (GET /api/v1/environments on PROD, 2026-12-02), loaded before every test. */
export const TEST_ENVIRONMENTS = [
  { id: 'dev', label: 'Development', namespace: 'bifrost-dev', database: 'bifrost_dev', ingress_host: 'dev.trader.bifrost.lan' },
  { id: 'stg', label: 'Staging', namespace: 'bifrost-stg', database: 'bifrost_stg', ingress_host: 'stg.trader.bifrost.lan' },
  { id: 'prod', label: 'Production', namespace: 'bifrost-prod', database: 'bifrost_prod', ingress_host: 'trader.bifrost.lan' },
]
beforeEach(() => setEnvironmentRegistry(TEST_ENVIRONMENTS))
