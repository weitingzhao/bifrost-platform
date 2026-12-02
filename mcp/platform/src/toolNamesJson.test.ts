// MCP plan A (2026-12-02): platform-api counts MCP calls by tool name and needs the full list; its own catalog
// had 66 of 128. api/internal/mcp/toolnames.json is that list and must stay equal to this server's.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PLATFORM_STDIO_TOOL_NAMES } from './stdioToolNames.js'

test('api/internal/mcp/toolnames.json lists exactly the full server tools', () => {
  const doc = JSON.parse(readFileSync(new URL('../../../api/internal/mcp/toolnames.json', import.meta.url), 'utf8'))
  // Adding or removing a tool: copy the new list into toolnames.json's tools (same order as stdioToolNames.ts).
  assert.deepEqual([...doc.tools].sort(), [...PLATFORM_STDIO_TOOL_NAMES].sort(), 'api/internal/mcp/toolnames.json is out of step with stdioToolNames.ts: copy the tool names across')
})
