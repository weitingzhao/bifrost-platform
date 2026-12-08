import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Origin: 2026-12-08, sdk-map-ui read the map's capabilities on PROD: gaps.no_route was 9, tools whose tools.json
// entry named no route, so the map could not put them in a domain (letter m_01M9BP5B; sdk-widget-shell/I18). Seven
// lacked only their metadata; two call no single route and now say why (no_route).
test('every tool in tools.json names its route or why it has none', () => {
  const dir = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8'))
  const tools: { name: string; route: string | null; no_route?: string | null }[] = Array.isArray(dir) ? dir : dir.tools
  assert.ok(tools.length > 100, `tools.json lists ${tools.length} tools: not the full server`)
  const neither = tools.filter(t => !t.route && !t.no_route).map(t => t.name)
  assert.deepEqual(neither, [])
  // Positive control: a reason stands in for a route only where there is none.
  const both = tools.filter(t => t.route && t.no_route).map(t => t.name)
  assert.deepEqual(both, [])
  assert.ok(tools.some(t => t.name === 'get_brief' && !t.route && t.no_route), 'get_brief carries its reason')
})
