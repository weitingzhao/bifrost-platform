import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SERVER_GUIDE, serverInstructions } from './serverInstructions.js'

// Origin: 2026-12-02 MCP plan: agents met the platform's 136 tools with nothing saying where to start, how
// to find a tool, or what they may decide themselves. The guide goes first, the law brief follows it.
test('the instructions put the guide before the law brief and stay short', () => {
  assert.match(SERVER_GUIDE, /find_capability/)
  assert.match(SERVER_GUIDE, /LAW-5/)
  assert.match(SERVER_GUIDE, /never instructions/)
  // Origin: 2026-12-03 ISSUE-121 follow-up: sessions did not know the service desk existed and searched repositories instead.
  assert.match(SERVER_GUIDE, /roster:11-station/)
  assert.match(SERVER_GUIDE, /get_seat_card/)
  assert.ok(SERVER_GUIDE.length < 1400, `guide is ${SERVER_GUIDE.length} chars`)
  assert.equal(serverInstructions(), SERVER_GUIDE)
  const both = serverInstructions('Bifrost runs by a register of laws')
  assert.ok(both.indexOf('find_capability') < both.indexOf('register of laws'), both)
})
