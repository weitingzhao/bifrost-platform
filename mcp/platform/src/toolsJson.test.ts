// MCP plan D (2026-12-02): GET /api/v1/mcp/tools listed 66 of the server's 132 tools from a hand-written Go
// table. api/internal/mcp/tools.json is now written from the tools this server registers; this test fails
// when the file and the code part ways.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('api/internal/mcp/tools.json is what npm run gen:tools writes now', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const out = join(mkdtempSync(join(tmpdir(), 'tools-json-')), 'tools.json')
  execFileSync('npx', ['tsx', 'src/index.ts'], { cwd: root, env: { ...process.env, MCP_DUMP_TOOLS: out, MCP_BRIDGE_FOCUS: '' }, stdio: 'ignore' })
  const committed = readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8')
  assert.equal(committed, readFileSync(out, 'utf8'), 'api/internal/mcp/tools.json is out of date: run npm run gen:tools in mcp/platform')
})
