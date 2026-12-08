import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CONSEQUENCES } from './consequenceNotes.js'
import { loadNamingRules } from './naming.js'
import { annotationsFor } from './toolRegistry.js'

// MCP line review 2026-12-07: seven tools had no level (so no annotations), and judge_law_text, which reverts a
// law's text, was marked read, so clients were told it is read-only and idempotent. A tool's level is what its
// annotations say to the client; these rules catch a write marked read. save_engine_reads and save_ledger_snapshot
// write files on this machine, so they are routine too.
type Tool = { name: string; level: string | null; method: string | null }
const tools = (): Tool[] =>
  (JSON.parse(readFileSync(new URL('../../../api/internal/mcp/tools.json', import.meta.url), 'utf8')) as { tools: Tool[] }).tools

const LEVELS = new Set(['read', 'routine', 'confirm'])
/** Name prefixes that only a write carries: the write verbs of naming.json. */
const RULES = loadNamingRules()
const WRITE_PREFIXES = RULES.verbs.filter((v) => v.kind === 'write').map((v) => `${v.verb}_`)

test('every tool has a level', () => {
  const missing = tools().filter((t) => !t.level || !LEVELS.has(t.level)).map((t) => t.name)
  assert.deepEqual(missing, [])
})

/** POSTs that create and change nothing (the classify route only answers what a request would get). */
// find_capability reads the tool directory; its POST only records a query that found nothing (capability-misses).
const READ_POSTS = new Set(['classify_action', 'find_capability'])

test('a tool that sends a write method is not read', () => {
  const wrong = tools()
    .filter((t) => t.level === 'read' && t.method != null && t.method !== 'GET' && !READ_POSTS.has(t.name))
    .map((t) => t.name)
  assert.deepEqual(wrong, [])
})

test('a tool with a consequence note is not read', () => {
  const wrong = tools().filter((t) => t.level === 'read' && CONSEQUENCES[t.name] != null).map((t) => t.name)
  assert.deepEqual(wrong, [])
})

test('a tool named for a write is not read', () => {
  const wrong = tools().filter((t) => t.level === 'read' && WRITE_PREFIXES.some((p) => t.name.startsWith(p))).map((t) => t.name)
  assert.deepEqual(wrong, [])
})

test('judge_law_text is not announced as read-only', () => {
  assert.equal(tools().find((t) => t.name === 'judge_law_text')?.level, 'routine')
  assert.equal(annotationsFor('judge_law_text', 'routine').readOnlyHint, false)
})

// The naming rule (mcp/README.md, Naming): a read is named with a read verb, so the name alone tells a read from
// a write; a write never is. Three reads predate the rule and keep their names.
const READ_PREFIXES = RULES.verbs.filter((v) => v.kind === 'read').map((v) => `${v.verb}_`)
const READS_NAMED_OTHERWISE = new Set(['market_data_doctor', 'platform_mcp_health', 'whoami'])

test('a read is named with a read verb', () => {
  const wrong = tools()
    .filter((t) => t.level === 'read' && !READ_PREFIXES.some((p) => t.name.startsWith(p)) && !READS_NAMED_OTHERWISE.has(t.name))
    .map((t) => t.name)
  assert.deepEqual(wrong, [])
})

test('a write is never named with a read verb', () => {
  const wrong = tools().filter((t) => t.level !== 'read' && READ_PREFIXES.some((p) => t.name.startsWith(p))).map((t) => t.name)
  assert.deepEqual(wrong, [])
})
