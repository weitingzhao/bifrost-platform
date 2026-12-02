import { describe, expect, it } from 'vitest'
import { bootstrapOf, clusterBootstrapNeedsActions } from '@/lib/cluster/clusterBootstrap'

// Ledger item 7 (2026-12-02): bootstrap was judged by four namespaces written into the page; the platform now says
// it on GET /cluster/namespaces (cluster dec07f4de), and an answer without it is unknown, not "missing".
describe('cluster bootstrap', () => {
  it('reads the platform verdict', () => {
    expect(bootstrapOf({ bootstrap: { done: false, missing: ['cicd'] } })).toEqual({ done: false, missing: ['cicd'] })
    expect(bootstrapOf(undefined)).toBeUndefined()
  })
  it('asks for actions only when metrics are missing or the platform names missing namespaces', () => {
    expect(clusterBootstrapNeedsActions(false, { done: true, missing: [] })).toBe(true)
    expect(clusterBootstrapNeedsActions(true, { done: false, missing: ['cicd'] })).toBe(true)
    expect(clusterBootstrapNeedsActions(true, { done: true, missing: [] })).toBe(false)
    expect(clusterBootstrapNeedsActions(true, undefined)).toBe(false)
  })
})
