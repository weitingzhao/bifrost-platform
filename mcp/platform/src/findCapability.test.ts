import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
// MCP plan D (2026-12-02): finding the tool for a task meant reading a hand-written 248-line directory; the
// server had no "which tool for this" answer.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCapability, isMiss, reportMiss } from './findCapability.js'
import { recordTool } from './toolRegistry.js'

test('finds a registered tool by English words and a directory row by Chinese words', () => {
  recordTool('send_message', 'Send a letter to a thread or seat. Body is the text.')
  recordTool('drain_node', 'Drain node (admin).')
  const dir = '| 要办的事 | 归哪条线 | 怎么办 |\n|---|---|---|\n| 发信给别的线 | 8-2-comm-desk | send_message |\n'
  const en = findCapability('send letter', dir) as { tools: { tool: string }[] }
  assert.equal(en.tools[0].tool, 'send_message')
  const zh = findCapability('发信', dir) as { directory_rows: string[] }
  assert.ok(zh.directory_rows[0].includes('send_message'))
})

test('says so when nothing matches', () => {
  const r = findCapability('zzzz-none', '') as { note?: string }
  assert.ok(r.note)
})

// 2026-12-04 (#brief services-gaps): a search that found nothing left no record, so nobody knew which rows were
// missing; a miss is posted once, a hit is not, and a slow or failing platform never holds or breaks the answer.
test('a miss is reported with its query; a hit is not; a failing or slow post gives false without throwing', async () => {
  recordTool('send_message', 'Send a letter to a thread or seat.')
  const miss = findCapability('zzzz-none', '')
  assert.ok(isMiss(miss))
  assert.ok(!isMiss(findCapability('send letter', '')))
  const sent: { path: string; body: { query: string } }[] = []
  assert.equal(await reportMiss('借算力', async (path, body) => { sent.push({ path, body: body as { query: string } }) }), true)
  assert.equal(sent[0].path, '/api/v1/agentrt/capability-misses')
  assert.equal(sent[0].body.query, '借算力')
  assert.equal(await reportMiss('x', async () => { throw new Error('down') }), false)
  assert.equal(await reportMiss('x', () => new Promise(() => {}), 20), false)
})

// 2026-12-06: the default sender was the write gate, which answers an unmapped route with an error body instead of
// throwing, so every miss read as reported and none reached PROD. Positive control: with the old `.then(() => true)`
// the first assertion is true.
test('an answer carrying an error is not a report, and the default sender does not go through the write gate', async () => {
  assert.equal(await reportMiss('x', async () => ({ error: 'unmapped write' })), false)
  const src = readFileSync(fileURLToPath(new URL('./findCapability.ts', import.meta.url)), 'utf8')
  assert.ok(!/\bplatformPost\b/.test(src), 'reportMiss must not send through platformPost (the write gate)')
})

// MCP line review 2026-12-07: every hit carried the same tier sentence, a tool on another server (a bridge's
// query_prometheus, the laptop's restart_dev_session) could not be found from the full server, and a tool named
// for the task ranked no higher than one that only mentions the words.
test('each hit carries its own level; the tier rule is said once', () => {
  recordTool('get_cluster_nodes', 'Cluster nodes.')
  const r = findCapability('cluster nodes', '', []) as { tools: { tool: string; level: unknown }[]; tiers: string }
  const hit = r.tools.find((t) => t.tool === 'get_cluster_nodes')
  assert.ok(hit)
  assert.ok('level' in hit)
  assert.equal('tier' in hit, false)
  assert.match(r.tiers, /api\/v1\/actions/)
})

test('a tool on another server is named with the servers that carry it', () => {
  const servers = [
    { name: 'bifrost-prometheus', tools: ['query_prometheus', 'list_alerts'] },
    { name: 'bifrost-local', tools: ['restart_dev_session'] },
  ]
  const r = findCapability('query prometheus', '', servers) as { elsewhere?: { tool: string; servers: string[] }[] }
  assert.deepEqual(r.elsewhere?.[0], { tool: 'query_prometheus', servers: ['bifrost-prometheus'] })
  assert.ok(!isMiss(r))
})

test('a tool this server carries is not listed as elsewhere', () => {
  recordTool('send_message', 'Send a letter.')
  const r = findCapability('send message', '', [{ name: 'bifrost-platform', tools: ['send_message'] }]) as { elsewhere?: unknown[] }
  assert.equal(r.elsewhere, undefined)
})

test('a tool named for the words ranks above one whose text only mentions them', () => {
  recordTool('drain_node', 'Drain a node.')
  recordTool('get_overlap', 'Who else is editing; drain node mentioned here, node and drain again.')
  const r = findCapability('drain node', '', []) as { tools: { tool: string }[] }
  assert.equal(r.tools[0].tool, 'drain_node')
})

test('the real tools.json lists servers for find_capability', () => {
  const r = findCapability('restart dev session', '') as { tools: { tool: string }[]; elsewhere?: { tool: string; servers: string[] }[] }
  const found = r.tools.some((t) => t.tool === 'restart_dev_session') || r.elsewhere?.some((t) => t.tool === 'restart_dev_session' && t.servers.includes('bifrost-local'))
  assert.ok(found)
})
