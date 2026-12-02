// MCP plan B (2026-12-02): drain_node, scale_deployment and gitops_rollback_app had descriptions under 32
// characters; nothing said what they do once approved or how to take it back.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONSEQUENCES, withConsequence } from './consequenceNotes.js'
import { PLATFORM_STDIO_TOOL_NAMES } from './stdioToolNames.js'

const CONSEQUENTIAL = /delete|drain|poweroff|scale|rollback|cordon|restart|gitops_sync|trigger_|repair|_heal$|create_job|run_probe|wake/

test('every tool whose name says it deletes, stops or changes the cluster has a consequence note', () => {
  const missing = PLATFORM_STDIO_TOOL_NAMES.filter((n) => CONSEQUENTIAL.test(n) && !CONSEQUENCES[n])
  assert.deepEqual(missing, [])
})

test('the note adds tier, effect and undo, and leaves other tools alone', () => {
  const d = withConsequence('drain_node', 'Drain node (admin)')
  for (const part of ['Tier:', 'Effect:', 'Undo:', 'uncordon_node']) assert.ok(d.includes(part), part)
  assert.equal(withConsequence('get_laws', 'Read laws'), 'Read laws')
})
