import { expect, it } from 'vitest'
import { allowedNamespaceNames, namespaceGroupsOf, nsFilterForNamespace } from '@/lib/cluster/namespaceCatalog'

// 2026-12-01 Console audit item 7: the explorer's tabs listed namespaces by hand (a GPU model as a tab, a namespace
// that does not exist, finance and plugins under All only); they now come from the map's workloads rows per domain.
it('groups whole namespaces by the domain the map names, leaving single workloads out', () => {
  const groups = namespaceGroupsOf([
    { domain: 'payload', workloads: [{ path: 'bifrost-stg' }, { path: 'finance-prod' }, { path: 'data/redis-ib' }] },
    { domain: 'delivery', workloads: [{ path: 'cicd' }] },
    { domain: 'plan', workloads: [] },
  ])
  expect([...groups]).toEqual([['payload', ['bifrost-stg', 'finance-prod']], ['delivery', ['cicd']]])
  expect(nsFilterForNamespace('finance-prod', groups)).toBe('payload')
  expect(nsFilterForNamespace('unclaimed', groups)).toBe('all')
  expect(allowedNamespaceNames('delivery', groups)).toEqual(['cicd'])
  expect(allowedNamespaceNames('all', groups)).toBeNull()
})
