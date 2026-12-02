import { describe, expect, it } from 'vitest'
import { dagsterRunsUrl, dagsterSchedulesUrl, giteaFileUrl, OPS_TOOLS, opsToolUrlsOf, resolveOpsToolUrl } from '@/lib/architecture/opsToolRackCatalog'

// Ledger item 3 (2026-12-01): the tool rack wrote Gitea's and Dagster's LAN addresses into the page; they now come
// from GET /cluster/observability, and a tool the platform names no address for has no link.
describe('opsToolRackCatalog', () => {
  it('names the three tools without any address', () => {
    expect(OPS_TOOLS.map(t => t.id).sort()).toEqual(['dagster', 'gitea', 'grafana'])
    expect(JSON.stringify(OPS_TOOLS)).not.toMatch(/https?:/)
  })

  it('takes the addresses the platform gives, trimmed, and leaves out the rest', () => {
    expect(opsToolUrlsOf({ grafana_url: 'https://g.test/grafana/', gitea_url: ' http://git.test ', dagster_url: '' }))
      .toEqual({ grafana: 'https://g.test/grafana', gitea: 'http://git.test' })
    expect(opsToolUrlsOf(null)).toEqual({})
    expect(resolveOpsToolUrl('grafana', null)).toBeUndefined()
    expect(resolveOpsToolUrl('grafana', 'http://live.example:30883/')).toBe('http://live.example:30883')
  })

  it('builds deep links only from a given base', () => {
    expect(dagsterRunsUrl('http://d.test', 'r 1')).toBe('http://d.test/runs/r%201')
    expect(dagsterRunsUrl(undefined, 'r')).toBeUndefined()
    expect(dagsterSchedulesUrl('http://d.test')).toBe('http://d.test/automation')
    expect(giteaFileUrl('http://git.test', 'bifrost-ui', 'README.md')).toBe('http://git.test/bifrost/bifrost-ui/src/branch/main/README.md')
    expect(giteaFileUrl(undefined, 'r', 'p')).toBeUndefined()
  })
})
