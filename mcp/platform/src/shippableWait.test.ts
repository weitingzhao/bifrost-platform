import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shippablePath, waitForShippable, type ShippableDeps } from './shippableWait.js'

// Origin: 2026-12-02, seats polled kubectl and git by hand to learn when a
// landed commit could go to PROD (one such script spun for half an hour on a
// shell glob). The wait reads the CI line's shippable route until the stage
// moves or is final; a stage that does not move times out (the control).
function deps(stages: string[]): { d: ShippableDeps; paths: string[] } {
  let t = 0
  let i = 0
  const paths: string[] = []
  return {
    paths,
    d: {
      get: async (p) => {
        paths.push(p)
        const stage = stages[Math.min(i, stages.length - 1)]
        i++
        return { stage, shippable_revision: stage === 'shippable' ? 'abc' : '' }
      },
      now: () => t,
      sleep: async (ms) => void (t += ms),
    },
  }
}

test('wait_for_shippable answers when the stage moves or is final, and times out otherwise', async () => {
  const moved = deps(['ci_full_pending', 'ci_full_pending', 'stg_pending'])
  const a = (await waitForShippable({ commit: 'abcdef1', poll_seconds: 10 }, moved.d)) as Record<string, unknown>
  assert.equal(a.stage, 'stg_pending')
  assert.equal(a.first_stage, 'ci_full_pending')
  assert.equal(a.timed_out, false)
  assert.equal(moved.paths[0], '/api/v1/delivery/shippable?repo=bifrost-platform&commit=abcdef1')

  const final = deps(['shippable'])
  const b = (await waitForShippable({ change_id: 'I' + 'a'.repeat(40) }, final.d)) as Record<string, unknown>
  assert.equal(b.stage, 'shippable')
  assert.equal(final.paths.length, 1)

  const stuck = deps(['stg_pending'])
  const c = (await waitForShippable({ commit: 'abcdef1', timeout_seconds: 60, poll_seconds: 10 }, stuck.d)) as Record<string, unknown>
  assert.equal(c.timed_out, true)

  // 2026-12-02: a commit already on PROD and one the repository lacks are
  // final too (on_prod, not_found); unknown is a failed read and is waited on.
  for (const stage of ['on_prod', 'not_found']) {
    const done = deps([stage])
    const r = (await waitForShippable({ commit: 'abcdef1' }, done.d)) as Record<string, unknown>
    assert.equal(r.timed_out, false)
    assert.equal(done.paths.length, 1)
  }
  const unknown = deps(['unknown'])
  assert.equal(((await waitForShippable({ commit: 'abcdef1', timeout_seconds: 30, poll_seconds: 10 }, unknown.d)) as Record<string, unknown>).timed_out, true)

  assert.ok(((await waitForShippable({}, stuck.d)) as { error?: string }).error)
  assert.match(shippablePath({ commit: 'abc1234', who: 'local_x' }), /&who=local_x$/)
})
