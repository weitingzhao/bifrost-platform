// 出处：11-station/I88（8-4-cadence 2026-12-07 报 wait_for_pipeline_run 在 stdio 上 300 秒被掐断）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capWaitHandler, capWaitInput, STDIO_WAIT_CAP_SECONDS } from './stdioWaitCap.js'

test('a timeout above the cap is cut to the cap', () => {
  assert.deepEqual(capWaitInput('wait_for_pipeline_run', { run: 'r', timeout_seconds: 900 }), {
    run: 'r',
    timeout_seconds: STDIO_WAIT_CAP_SECONDS,
  })
})

test('a timeout within the cap is kept', () => {
  const input = { timeout_seconds: 120 }
  assert.equal(capWaitInput('wait_for_messages', input), input)
})

test('a long-default wait with no timeout gets the cap; a short-default one keeps its default', () => {
  assert.deepEqual(capWaitInput('wait_for_shippable', { commit: 'abc1234' }), {
    commit: 'abc1234',
    timeout_seconds: STDIO_WAIT_CAP_SECONDS,
  })
  const input = { id: 'q1' }
  assert.equal(capWaitInput('wait_for_answer', input), input)
})

test('the wrapped handler sees the capped input and the rest of its arguments', async () => {
  const seen: unknown[] = []
  const h = capWaitHandler('wait_for_request', async (input: unknown, extra: unknown) => {
    seen.push(input, extra)
    return 'ok'
  })
  assert.equal(await h({ timeout_seconds: 600 }, 'extra'), 'ok')
  assert.deepEqual(seen, [{ timeout_seconds: STDIO_WAIT_CAP_SECONDS }, 'extra'])
})

// MCP line review 2026-12-07: run_probe_pod's timeout_seconds is the probe Job's deadline (the platform
// answers at once), and the cap had cut a 900 s probe to 280 s on stdio.
test('a tool that is not a wait keeps its timeout_seconds', () => {
  const input = { namespace: 'n', timeout_seconds: 900 }
  assert.equal(capWaitInput('run_probe_pod', input), input)
})
