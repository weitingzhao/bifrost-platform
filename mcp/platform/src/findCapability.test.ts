// MCP plan D (2026-12-02): finding the tool for a task meant reading a hand-written 248-line directory; the
// server had no "which tool for this" answer.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findCapability } from './findCapability.js'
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
