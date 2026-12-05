import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LAW_NOTES, withConsequence } from './consequenceNotes.js'

// Origin: 2026-12-02, agents lost the laws from view mid-task; the session's
// opening instructions alone did not keep them there. A tool whose use runs
// into a law says it in its description; a tool in neither table keeps its
// description as it was (the control), and a consequential one keeps its
// tier, effect and undo.
test('a tool names the laws its use runs into, after its tier note', () => {
  const send = withConsequence('send_message', 'Send a letter')
  assert.match(send, /^Send a letter\. Laws: .*LAW-10.*CORE-1 二.*LAW-1 四/)
  assert.equal(withConsequence('get_cluster_summary', 'Read the cluster'), 'Read the cluster')
  assert.match(withConsequence('delete_pod', 'Delete a pod'), /Tier: .* Effect: .* Undo: /)
  for (const [name, note] of Object.entries(LAW_NOTES)) assert.match(note, /(LAW|CORE|DAO|ZONE)-\d/, `${name} cites no law`)
})
