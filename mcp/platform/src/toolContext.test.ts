// MCP plan A (2026-12-02): requests did not say which tool or harness made them, so no reading could count
// calls per tool; the platform only counted per route.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bifrostSessionId, sessionFellBack } from './sessionId.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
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

// 2026-12-04: put_brief_note from `codex exec` was refused with "no session id"; Codex keeps CODEX_THREAD_ID out
// of the MCP server's env and sends its thread id only in each tools/call's _meta.
test('a tool call from Codex runs as the thread its _meta names', async () => {
  const handlers: Record<string, (...a: unknown[]) => unknown> = {}
  const fake = {
    tool: (...a: unknown[]) => { handlers[String(a[0])] = a[a.length - 1] as (...x: unknown[]) => unknown },
    registerTool: () => {},
  }
  scopeToolHandlers(fake)
  const seen = () => ({ session: bifrostSessionId({}, () => 'host'), fellBack: sessionFellBack({}), harness: harnessOf({}) })
  fake.tool('put_brief_note', 'desc', {}, async () => { await Promise.resolve(); return seen() })
  const meta = { threadId: 'ignored-alone', 'x-codex-turn-metadata': { thread_id: '01a24371-c09b' } }
  assert.deepEqual(await handlers.put_brief_note({}, { _meta: meta }), { session: '01a24371-c09b', fellBack: false, harness: 'codex' })
  // Control: a caller without Codex turn metadata (Claude sends none) keeps the env path.
  assert.deepEqual(await handlers.put_brief_note({}, { _meta: { threadId: 'x' } }), { session: 'host', fellBack: true, harness: 'other' })
  assert.deepEqual(await handlers.put_brief_note({}, {}), { session: 'host', fellBack: true, harness: 'other' })
})

// 2026-12-04: get_ledger with lane (not line) returned every line, and send_message with text (not body) sent an
// empty letter: the SDK dropped the unknown key without a word.
test('a call naming a parameter the tool does not take is refused with the names it takes', async () => {
  const server = new McpServer({ name: 't', version: '0' })
  scopeToolHandlers(server)
  server.tool('get_ledger', 'desc', { line: z.string().optional() }, async (a: { line?: string }) => ({ content: [{ type: 'text' as const, text: a.line ?? 'all' }] }))
  const tools = (server as unknown as { _registeredTools: Record<string, { inputSchema: { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string; keys?: string[] }[] } } } }> })._registeredTools
  const bad = tools.get_ledger.inputSchema.safeParse({ lane: '3-4' })
  assert.equal(bad.success, false)
  assert.deepEqual(bad.error?.issues[0].keys, ['lane'])
  assert.equal(bad.error?.issues[0].message, 'unknown parameter: get_ledger takes line')
  // Control: the right name and no name still parse.
  assert.equal(tools.get_ledger.inputSchema.safeParse({ line: '3-4' }).success, true)
  assert.equal(tools.get_ledger.inputSchema.safeParse({}).success, true)
})
