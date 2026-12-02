// MCP plan A (2026-12-02): requests did not say which tool or harness made them, so no reading could count
// calls per tool; the platform only counted per route.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentTool, harnessOf, scopeToolHandlers } from './toolContext.js'

test('a handler registered through tool or registerTool runs inside its tool scope', async () => {
  const handlers: Record<string, (...a: unknown[]) => unknown> = {}
  const fake = {
    tool: (...a: unknown[]) => { handlers[String(a[0])] = a[a.length - 1] as (...x: unknown[]) => unknown },
    registerTool: (...a: unknown[]) => { handlers[String(a[0])] = a[a.length - 1] as (...x: unknown[]) => unknown },
  }
  scopeToolHandlers(fake)
  fake.tool('send_message', 'desc', {}, async () => { await Promise.resolve(); return currentTool() })
  fake.registerTool('register_external_work', {}, () => currentTool())
  assert.equal(await handlers.send_message(), 'send_message')
  assert.equal(handlers.register_external_work(), 'register_external_work')
  assert.equal(currentTool(), undefined)
})

test('harness comes from the session keys', () => {
  assert.equal(harnessOf({ CODEX_THREAD_ID: 't' }), 'codex')
  assert.equal(harnessOf({ CLAUDE_CODE_HOST_SESSION_ID: 'codex-run-1' }), 'codex')
  assert.equal(harnessOf({ CLAUDE_CODE_HOST_SESSION_ID: 'local_abc' }), 'claude')
  assert.equal(harnessOf({ CURSOR_SESSION_ID: 'c' }), 'other')
  assert.equal(harnessOf({}), 'other')
})
