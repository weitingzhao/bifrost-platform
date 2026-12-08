/**
 * wait_for_shippable: wait until a commit of bifrost-platform can go to PROD,
 * or until it is stuck, reading GET /api/v1/delivery/shippable (CI line's
 * read, which judges the stages: on main, ci-full, STG delivery, release
 * policy). Seats otherwise polled kubectl and git by hand for this.
 *
 * It reads the route, then reads again every poll_seconds, and answers the
 * route's latest reading as it is when the stage changes from the first one
 * read, when the stage is final (on_prod, not_found, shippable, ci_full_red,
 * stg_red, policy_refused), or at the timeout (timed_out: true). Read-only.
 */
import { platformGet } from './platformClient.js'
import { pause } from './toolContext.js'

export const SHIPPABLE_WAIT_DEFAULT_SECONDS = 600
export const SHIPPABLE_WAIT_MAX_SECONDS = 900
export const SHIPPABLE_POLL_DEFAULT_SECONDS = 30
export const SHIPPABLE_POLL_MIN_SECONDS = 10

/** Stages after which waiting longer changes nothing by itself. */
export const FINAL_STAGES = new Set(['on_prod', 'not_found', 'shippable', 'ci_full_red', 'stg_red', 'policy_refused'])

export interface ShippableInput {
  commit?: string
  change_id?: string
  who?: string
  timeout_seconds?: number
  poll_seconds?: number
}

export interface ShippableDeps {
  get: (path: string) => Promise<unknown>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const defaultDeps = (): ShippableDeps => ({
  get: platformGet,
  now: Date.now,
  sleep: (ms) => pause(ms),
})

export function shippablePath(input: ShippableInput): string {
  const q = new URLSearchParams({ repo: 'bifrost-platform' })
  if (input.commit) q.set('commit', input.commit)
  if (input.change_id) q.set('change_id', input.change_id)
  if (input.who) q.set('who', input.who)
  return `/api/v1/delivery/shippable?${q.toString()}`
}

export async function waitForShippable(input: ShippableInput, d: ShippableDeps = defaultDeps()): Promise<unknown> {
  if (!input.commit === !input.change_id) return { error: 'give commit or change_id, one of them' }
  const timeout = Math.min(input.timeout_seconds ?? SHIPPABLE_WAIT_DEFAULT_SECONDS, SHIPPABLE_WAIT_MAX_SECONDS) * 1000
  const poll = Math.max(input.poll_seconds ?? SHIPPABLE_POLL_DEFAULT_SECONDS, SHIPPABLE_POLL_MIN_SECONDS) * 1000
  const start = d.now()
  const path = shippablePath(input)
  let first: string | undefined
  for (;;) {
    let got: { stage?: string } & Record<string, unknown>
    try {
      got = (await d.get(path)) as typeof got
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err), waited_seconds: Math.round((d.now() - start) / 1000) }
    }
    const stage = String(got?.stage ?? 'unknown')
    first ??= stage
    const waited = Math.round((d.now() - start) / 1000)
    if (stage !== first || FINAL_STAGES.has(stage)) return { ...got, first_stage: first, waited_seconds: waited, timed_out: false }
    if (d.now() - start + poll > timeout) return { ...got, first_stage: first, waited_seconds: waited, timed_out: true }
    await d.sleep(poll)
  }
}
