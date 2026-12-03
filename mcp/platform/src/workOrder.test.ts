import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WORK_DESK, registerWorkOrder, workOrderLetter } from './workOrder.js'

// Origin: 2026-12-02 dispatch desk (11-station/I22): only the workshop could start Codex; other lines had no
// way to hand work over. An order is a typed note to the desk; a bad work id or no acceptance is refused before
// anything is sent (its control). 2026-12-03: orders go as task letters, so the platform reads their state.
test('a work order is one task letter to the desk carrying the order', async () => {
  const sent: unknown[] = []
  let handler: ((i: any) => Promise<any>) | undefined
  registerWorkOrder(((name: string, _d: string, _s: unknown, h: any) => { assert.equal(name, 'request_work'); handler = h }) as any,
    (async (i: unknown) => { sent.push(i); return { message_id: 'm_1' } }) as any)
  const out = await handler!({ task: 'Drop descriptions from tools.json', repo: 'bifrost-platform', grade: 'piece', acceptance: ['npm test passes'], work: 'TD-612' })
  assert.deepEqual(JSON.parse(out.content[0].text), { message_id: 'm_1' })
  const m = sent[0] as { to: string; type: string; summary: string; task: Record<string, unknown> }
  assert.equal(m.to, WORK_DESK)
  assert.equal(m.type, 'task')
  assert.match(m.summary, /^work order \(piece, bifrost-platform\): Drop descriptions/)
  assert.equal(m.task.repo, 'bifrost-platform')
  assert.equal(m.task.acceptance, '- npm test passes')
  assert.equal(m.task.executor, 'any')
  assert.deepEqual(m.task.context, ['work: TD-612'])

  const bad = await handler!({ task: 't', repo: 'bifrost-platform', grade: 'slice', acceptance: ['x'], work: 'td 612' })
  assert.match(JSON.parse(bad.content[0].text).error, /work must be/)
  assert.equal(sent.length, 1, 'a refused order sends nothing')
  assert.match((workOrderLetter({ task: 't', repo: 'r1', grade: 'slice', acceptance: ['  '] }) as { error: string }).error, /acceptance/)
})
