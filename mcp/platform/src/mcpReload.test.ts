import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDLE_MS, reloadEnabled, shouldLeave, type ReloadDeps } from './mcpReload.js'
import { inFlight, scopeToolHandlers } from './toolContext.js'

// Origin: 2026-12-02, a long session's MCP server kept its first hour's code:
// 28 scratch scripts reached new tools around it, and an old release-window
// bug left the window held. The server leaves when the checkout's MCP code
// moved on, and only when idle; a busy or just-busy server stays (the
// controls), and so does one with nothing new.
test('the server leaves for newer code only when idle', () => {
  const at = 1_000_000
  const d = (stale: number, running: number, lastDone: number): ReloadDeps => ({ stale: () => stale, busy: () => ({ running, lastDone }), now: () => at, exit: () => {} })
  assert.match(shouldLeave(d(2, 0, at - IDLE_MS - 1)) ?? '', /2 commit/)
  assert.equal(shouldLeave(d(2, 1, at - IDLE_MS - 1)), undefined, 'left while a call ran')
  assert.equal(shouldLeave(d(2, 0, at - 1000)), undefined, 'left right after a call')
  assert.equal(shouldLeave(d(0, 0, at - IDLE_MS - 1)), undefined, 'left with nothing new')
  assert.equal(reloadEnabled({ CLAUDE_CODE_HOST_SESSION_ID: 'local_x' }), true)
  assert.equal(reloadEnabled({ CODEX_THREAD_ID: 't' }), false)
  assert.equal(reloadEnabled({ CODEX_THREAD_ID: 't', MCP_AUTO_RELOAD: 'on' }), true)
  assert.equal(reloadEnabled({ CLAUDE_CODE_HOST_SESSION_ID: 'local_x', MCP_AUTO_RELOAD: 'off' }), false)
})

test('a tool call counts as in flight until it ends', async () => {
  let release!: () => void
  const handlers: Record<string, (...a: unknown[]) => unknown> = {}
  const server = { tool: (name: string, h: (...a: unknown[]) => unknown) => { handlers[name] = h }, registerTool: () => {} }
  scopeToolHandlers(server)
  server.tool('wait_x', () => new Promise<void>((r) => { release = r }))
  const call = handlers.wait_x() as Promise<unknown>
  assert.equal(inFlight().running, 1)
  release()
  await call
  assert.equal(inFlight().running, 0)
})
