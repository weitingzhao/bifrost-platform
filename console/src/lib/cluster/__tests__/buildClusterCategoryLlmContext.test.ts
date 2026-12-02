import { describe, expect, it } from 'vitest'
import { buildClusterCategoryLlmContext } from '@/lib/cluster/buildClusterCategoryLlmContext'

// 2026-12-02 ledger item 21: placement comes from GET /cluster/placement; no hand copy of pools or rules.
describe('facility pack without the placement read', () => {
  it('says placement was not read and names no pool', () => {
    const text = buildClusterCategoryLlmContext({ category: 'node_pools' })
    expect(text).toContain('Not read (GET /api/v1/cluster/placement)')
    expect(text).not.toContain('amd64_ci')
  })
})
