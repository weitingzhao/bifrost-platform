// 出处：SDK 可见性任务书 2026-12-07 §2.1（「按线看能力」的命名探针），依据 owner_said 1b2960fe、b38b05bc。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { judgeNaming, loadNamingRules, namingSection, routeWords, verbOf, type DumpServer, type JudgedTool } from './naming.js'

const rules = loadNamingRules()
const asTools = (levels: Record<string, string | null>, routes: Record<string, string> = {}): JudgedTool[] =>
  Object.entries(levels).map(([name, level]) => ({ name, level, route: routes[name] ?? null }))
const judge = (levels: Record<string, string | null>, servers: DumpServer[] = []) => judgeNaming(servers, asTools(levels), rules)
const probes = (levels: Record<string, string | null>) => judge(levels).map((f) => `${f.probe}:${f.tool}`)

test('naming.json: every verb is read or write, once', () => {
  const verbs = rules.verbs.map((v) => v.verb)
  assert.equal(new Set(verbs).size, verbs.length)
  assert.ok(rules.verbs.every((v) => v.kind === 'read' || v.kind === 'write'))
})

test('a well-named read and write give no finding', () => {
  assert.deepEqual(probes({ get_request: 'read', list_requests: 'read', send_message: 'routine', wait_for_answer: 'read' }), [])
})

test('wait_for counts as one verb', () => {
  assert.equal(verbOf('wait_for_pipeline_run'), 'wait_for')
  assert.equal(verbOf('get_laws'), 'get')
})

test('format: not snake_case or too long', () => {
  assert.deepEqual(probes({ getThing: 'read' }).filter((p) => p.startsWith('format')), ['format:getThing'])
  const long = `get_${'x'.repeat(rules.format.max_length)}`
  assert.ok(probes({ [long]: 'read' }).includes(`format:${long}`))
})

test('verb: a noun first is marked unless a noun_first pattern allows it', () => {
  assert.deepEqual(probes({ gitops_sync_app: 'routine', whoami: 'read', platform_mcp_health: 'read', trade_mcp_health: 'read' }), [
    'verb:gitops_sync_app',
  ])
})

test('verb_level: a read verb on a write, a write verb on a read', () => {
  assert.deepEqual(probes({ get_thing: 'routine', send_thing: 'read' }), ['verb_level:get_thing', 'verb_level:send_thing'])
})

test('get_ of a plural is a collection; not_plural words are one document', () => {
  assert.deepEqual(probes({ get_laws: 'read', get_domain_status: 'read', get_pod_logs: 'read', get_memory_readings: 'read' }), [
    'get_collection:get_laws',
  ])
})

test('list_ of a singular is marked', () => {
  assert.deepEqual(probes({ list_pending: 'read', list_tasks: 'read' }), ['list_single:list_pending'])
})

test('duplicates: across slices, slice of full, exempt', () => {
  const servers: DumpServer[] = [
    { name: 'bifrost-platform', role: 'full', tools: ['a_x', 'b_x', 'platform_mcp_health'] },
    { name: 'bifrost-kubernetes', role: 'slice', tools: ['a_x', 'b_x', 'platform_mcp_health'] },
    { name: 'bifrost-redis', role: 'slice', tools: ['a_x', 'platform_mcp_health'] },
  ]
  const d = judgeNaming(servers, [], rules).filter((f) => f.probe === 'duplicate')
  assert.deepEqual(
    d.map((f) => [f.tool, f.kind, f.servers?.length, f.home]),
    [
      ['a_x', 'across_slices', 3, 'bifrost-platform'],
      ['b_x', 'slice_of_full', 2, 'bifrost-platform'],
    ],
  )
})

test('noun_route: the name uses a word of its route, compared singular', () => {
  const tools = asTools(
    { get_request: 'read', list_approvals: 'read', get_cluster_summary: 'read', save_engine_reads: 'routine', get_thing: 'read', get_widget: 'read' },
    {
      get_request: '/api/v1/approvals/{id}',
      get_widget: '/api/v1/approvals/{id}',
      list_approvals: '/api/v1/approvals',
      get_cluster_summary: '/api/v1/cluster/',
      save_engine_reads: '/api/v1/*',
    },
  )
  const marked = judgeNaming([], tools, rules).filter((f) => f.probe === 'noun_route').map((f) => f.tool)
  // request is an alias of approval (naming.json nouns.aliases); widget is not.
  assert.deepEqual(marked, ['get_widget'])
  // A noun-first name has no verb: its own words are compared (13-mcp, 2026-12-08: whoami gained its route).
  const nounFirst = judgeNaming([], asTools({ whoami: 'read' }, { whoami: '/api/v1/agentrt/whoami' }), rules)
  assert.deepEqual(nounFirst.filter((f) => f.probe === 'noun_route'), [])
  assert.deepEqual([...routeWords('/api/v1/cluster/data-clone/{id}')], ['cluster', 'data', 'clone'])
  assert.equal(routeWords('/api/v1/*').size, 0)
})

// The committed findings are what the rules say about the committed tools (toolsJson.test.ts keeps both fresh).
test('tools.json naming holds the findings of naming.json over its tools', () => {
  const doc = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8')) as {
    servers: DumpServer[]
    tools: JudgedTool[]
    naming: { findings: unknown[]; judged_tools: number }
  }
  assert.deepEqual(doc.naming, JSON.parse(JSON.stringify(namingSection(doc.servers, doc.tools))))
  assert.equal(doc.naming.judged_tools, doc.tools.length)
})

// Widget task m_01M9A7YD766D (2026-12-08): each finding that stays carries its reason, and the list does not rot.
test('kept: every entry names a probe, has a reason and still matches a finding', () => {
  const ids = new Set(rules.probes.map((p) => p.id))
  for (const k of rules.kept?.entries ?? []) {
    assert.ok(ids.has(k.probe), `${k.tool}: probe ${k.probe}`)
    assert.ok(k.reason.trim().length > 0, `${k.tool}: reason`)
  }
  const doc = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8')) as {
    servers: DumpServer[]
    tools: JudgedTool[]
  }
  const section = namingSection(doc.servers, doc.tools)
  assert.deepEqual(section.kept_stale, [])
  assert.equal(section.kept.length, rules.kept?.entries.length)
  assert.ok(section.kept.every((f) => !section.findings.some((g) => g.probe === f.probe && g.tool === f.tool)))
})
