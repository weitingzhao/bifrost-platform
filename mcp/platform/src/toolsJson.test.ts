// MCP plan D (2026-12-02): GET /api/v1/mcp/tools listed 66 of the server's 132 tools from a hand-written Go
// table. api/internal/mcp/tools.json is now written from the tools this server registers; this test fails
// when the file and the code part ways.
// TD-612 (2026-12-05): the file held every tool's description too, so each change to a description that was
// not followed by npm run gen:tools turned this test red for everyone after it (three times on 12-02). The file
// and this test now hold the structure only: which servers carry which tools, and each tool's
// name, level, method, route, role and phase.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { STRUCTURE_FIELDS, toolStructure } from './toolRegistry.js'

type Dir = { servers: unknown[]; tools: Record<string, unknown>[]; naming?: unknown }
// naming: the naming probes' findings (naming.ts), derived from the structure, so kept fresh with it.
const structure = (d: Dir) => ({ servers: d.servers, tools: d.tools.map(toolStructure), naming: d.naming })

// The whole directory, descriptions included, as platform-api is built with it (MCP_DUMP_TOOL_TEXT).
function dumpNow(): Dir {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const out = join(mkdtempSync(join(tmpdir(), 'tools-json-')), 'tool-text.json')
  execFileSync('npx', ['tsx', 'src/index.ts'], { cwd: root, env: { ...process.env, MCP_DUMP_TOOL_TEXT: out, MCP_BRIDGE_FOCUS: '' }, stdio: 'ignore' })
  return JSON.parse(readFileSync(out, 'utf8'))
}

const committed = (): Dir => JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8'))

test('api/internal/mcp/tools.json holds the structure npm run gen:tools writes now', () => {
  assert.deepEqual(structure(committed()), structure(dumpNow()), 'api/internal/mcp/tools.json is out of date: run npm run gen:tools in mcp/platform')
})

// TD-612: the committed file carries no text, so a changed description cannot leave it stale. The one short text it
// keeps is no_route, why a tool calls no single route (sdk-widget-shell/I18, 2026-12-08), only where there is one.
test('api/internal/mcp/tools.json carries only the structure fields', () => {
  for (const t of committed().tools) {
    const keys = Object.keys(t)
    assert.deepEqual(keys, 'no_route' in t ? [...STRUCTURE_FIELDS, 'no_route'] : [...STRUCTURE_FIELDS], `${t.name}`)
  }
})

// Control for the first test: a tool added or removed without gen:tools is a difference it sees, and a
// description changed is not.
test('the structure comparison sees a tool added or removed, not a description changed', () => {
  const now = dumpNow()
  const extra = { ...now, tools: [...now.tools, { ...now.tools[0], name: 'zz_unregistered' }] }
  assert.notDeepEqual(structure(extra), structure(now))
  assert.notDeepEqual(structure({ ...now, tools: now.tools.slice(1) }), structure(now))
  const reworded = { ...now, tools: now.tools.map((t, i) => (i === 0 ? { ...t, description: `${t.description} changed` } : t)) }
  assert.deepEqual(structure(reworded), structure(now))
  assert.ok(now.tools.every((t) => typeof t.description === 'string' && t.description !== ''), 'every tool registers a description')
})
