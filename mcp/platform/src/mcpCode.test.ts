import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeHeaders, readCode, setCodeForTests } from './mcpCode.js'

// Origin: 2026-12-02, Ops could not say which sessions run the newest MCP.
// The server reads the commit it started from and how many MCP commits
// origin/main has past it, and says both on every platform request.
test('the start commit and how far behind it is ride on every request', () => {
  const calls: string[][] = []
  const git = (args: string[]) => {
    calls.push(args)
    if (args[0] === 'rev-parse') return 'abcdef1234567'
    return '3\n'
  }
  assert.deepEqual(readCode({ git }), { code: 'abcdef1234567', behind: 3 })
  assert.deepEqual(calls[1], ['rev-list', '--count', 'abcdef1234567..origin/main', '--', 'mcp/platform/src'])
  setCodeForTests('abcdef1234567', 3)
  assert.deepEqual(codeHeaders(), { 'X-Bifrost-MCP-Code': 'abcdef1234567', 'X-Bifrost-MCP-Behind': '3' })
})

// Control: without git there is no header, and a count that fails leaves
// behind out rather than saying 0.
test('no git, no header; no count, no behind', () => {
  assert.deepEqual(readCode({ git: () => { throw new Error('no git') } }), {})
  assert.deepEqual(readCode({ git: (a) => { if (a[0] === 'rev-parse') return 'abcdef1'; throw new Error('no origin/main') } }), { code: 'abcdef1' })
  setCodeForTests(undefined)
  assert.deepEqual(codeHeaders(), {})
  setCodeForTests('abcdef1')
  assert.deepEqual(codeHeaders(), { 'X-Bifrost-MCP-Code': 'abcdef1' })
})
