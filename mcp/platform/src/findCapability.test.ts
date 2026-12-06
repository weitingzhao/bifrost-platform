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
