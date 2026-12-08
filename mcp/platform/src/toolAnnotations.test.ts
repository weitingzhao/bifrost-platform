import assert from 'node:assert/strict'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { LEVEL_OF_UNMETERED, annotationsFor } from './toolRegistry.js'
import { readFileSync } from 'node:fs'

// Origin: 2026-12-02, the approvals line checked the server against the MCP
// specification: no tool carried annotations, so a client could not tell a
// read from a destructive write. The level each registration already carries
// gives them; a tool without a level gets its title only.
test('a registration\'s level gives its annotations', () => {
  assert.deepEqual(annotationsFor('get_ledger', 'read'), { title: 'get ledger', readOnlyHint: true, destructiveHint: false, idempotentHint: true })
  assert.deepEqual(annotationsFor('put_ledger_entry', 'routine'), { title: 'put ledger entry', readOnlyHint: false, destructiveHint: false })
  assert.deepEqual(annotationsFor('delete_pod', 'confirm'), { title: 'delete pod', readOnlyHint: false, destructiveHint: true })
  assert.deepEqual(annotationsFor('no_such_tool'), { title: 'no such tool' })
  assert.equal(annotationsFor('get_owner_said').readOnlyHint, true, 'a tool in LEVEL_OF_UNMETERED')
})

test('tools/list carries the annotations', { timeout: 20000 }, async () => {
  const server = http.createServer((_req, res) => { res.setHeader('content-type', 'application/json'); res.end('{}') })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', 'src/index.ts'],
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { PLATFORM_API_URL: `http://127.0.0.1:${address.port}`, PLATFORM_TOKEN_ENV_KEY: 'PLATFORM_OPERATOR_TOKEN',
      PLATFORM_OPERATOR_TOKEN: 'test-only', CLAUDE_CODE_HOST_SESSION_ID: 'annotations-test', MCP_BRIDGE_FOCUS: '', MCP_LAW_BRIEF: 'off' },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'annotations-test', version: '1' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    const by = new Map(tools.map(t => [t.name, t]))
    assert.equal(by.get('get_connectivity_matrix')?.annotations?.readOnlyHint, true)
    assert.equal(by.get('platform_mcp_health')?.annotations?.title, 'platform mcp health')
    const confirm = tools.filter(t => t.annotations?.destructiveHint === true)
    assert.ok(confirm.length > 0, 'no tool is marked destructive')
    for (const t of confirm) assert.notEqual(t.annotations?.readOnlyHint, true, `${t.name} is both read-only and destructive`)
  } finally {
    await client.close()
    server.close()
  }
})

// Control for the table of levels: every name in it is a registered tool,
// so a renamed or removed tool does not leave a stale level behind.
test('the table of levels names registered tools only', () => {
  const dir = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8'))
  const tools: { name: string; level: string | null }[] = Array.isArray(dir) ? dir : dir.tools
  for (const name of Object.keys(LEVEL_OF_UNMETERED)) {
    assert.ok(tools.some(t => t.name === name), `${name} is in the table but not registered`)
  }
})
