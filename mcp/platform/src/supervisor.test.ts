import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LIST_CHANGED, Relay, wantedCommit, type Git } from './supervisor.js'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

// Origin: 2026-12-02, sessions kept the MCP tools of their first hour: a
// server that left to reload came back without the client reading its tools
// again, and a session opened before the reload code never left. The
// supervisor moves to origin/main only when main changed the MCP code.
test('the supervisor moves to main only when main changed the MCP code', () => {
  const git = (changed: string): Git => (args) => {
    if (args[0] === 'rev-parse') return B
    if (args[0] === 'log') return changed
    return ''
  }
  assert.equal(wantedCommit(git(B), A), B)
  assert.equal(wantedCommit(git(''), A), A)
  assert.equal(wantedCommit(git(''), undefined), B)
  assert.equal(wantedCommit(git(''), B), B)
})

// The relay replays the client's initialize to a new server, swallows that
// server's answer to it, and is idle only with no call open.
test('the relay replays initialize and knows when no call is open', () => {
  const r = new Relay()
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: 0, result: {} })), true)
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))
  r.fromClient(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'whoami' } }))
  assert.equal(r.idle(Date.now() + 60_000), false)
  const replay = r.replay()
  assert.equal(replay.length, 2)
  const init = JSON.parse(replay[0]) as { id: string; method: string; params: unknown }
  assert.equal(init.method, 'initialize')
  assert.deepEqual(init.params, { protocolVersion: '2025-06-18' })
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: init.id, result: {} })), false, 'the replayed answer is not the client\'s')
  assert.equal(r.fromChild(JSON.stringify({ jsonrpc: '2.0', id: 7, result: {} })), true)
  assert.equal(r.idle(Date.now() + 60_000), true)
  assert.deepEqual(LIST_CHANGED.map(l => (JSON.parse(l) as { method: string }).method), ['notifications/tools/list_changed', 'notifications/prompts/list_changed'])
})
