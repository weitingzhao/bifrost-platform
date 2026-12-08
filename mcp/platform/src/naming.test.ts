// 出处：SDK 可见性任务书 2026-12-07 §2.1（「按线看能力」的命名探针），依据 owner_said 1b2960fe、b38b05bc。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { judgeNaming, loadNamingRules, verbOf, type DumpServer } from './naming.js'

const rules = loadNamingRules()
const judge = (levels: Record<string, string | null>, servers: DumpServer[] = []) =>
  judgeNaming(servers, new Map(Object.entries(levels)), rules)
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
  const d = judgeNaming(servers, new Map(), rules).filter((f) => f.probe === 'duplicate')
  assert.deepEqual(
    d.map((f) => [f.tool, f.kind, f.servers?.length]),
    [
      ['a_x', 'across_slices', 3],
      ['b_x', 'slice_of_full', 2],
    ],
  )
})

// The committed findings are what the rules say about the committed tools (toolsJson.test.ts keeps both fresh).
test('tools.json naming holds the findings of naming.json over its tools', () => {
  const doc = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8')) as {
    servers: DumpServer[]
    tools: { name: string; level: string | null }[]
    naming: { findings: unknown[]; judged_tools: number }
  }
  const findings = judgeNaming(doc.servers, new Map(doc.tools.map((t) => [t.name, t.level])), rules)
  assert.deepEqual(doc.naming.findings, findings)
  assert.equal(doc.naming.judged_tools, doc.tools.length)
})
