import assert from 'node:assert/strict'
import { registrationSource } from './registrationSource.js'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  DELIVERY_ONE_OF_ERROR,
  DELIVERY_REPO_WITH_COMMIT_ERROR,
  RELEASED_COMMIT_NEEDS_REPO_ERROR,
  checkReleasePolicy,
  getDelivery,
  getReleased,
  policyCheckPath,
  waitForPipelineRun,
  withStgUIRevision,
} from './deliveryTools.js'
import { PLATFORM_STDIO_TOOL_NAMES } from './stdioToolNames.js'
import { WRITE_SPECS } from './actionTiers.js'

const SHA = '0123456789abcdef0123456789abcdef01234567'

function recorder(answer: unknown = { ok: true }) {
  const paths: string[] = []
  return {
    paths,
    get: async (path: string) => {
      paths.push(path)
      return answer
    },
  }
}

describe('check_release_policy', () => {
  it('asks the policy-check route with the same arguments start_pipeline_run takes', async () => {
    const verdict = {
      action: 'start_pipeline_run',
      pipeline: 'bifrost-deliver-platform-prod',
      tier: 'C',
      needs_approval: true,
      covered: false,
      policy_id: 'release-policy@3',
      reasons: ['stg: bifrost-platform-stg runs another commit'],
      clauses: ['ci', 'stg_same_commit'],
      shas: { 'bifrost-platform': SHA },
      outcome: 'approval_required',
    }
    const r = recorder(verdict)
    const got = await checkReleasePolicy(
      { name: 'bifrost-deliver-platform-prod', revision: SHA, tag: ' 0.48.4 ', who: 'ada@mac pro', params: { uiRevision: SHA } },
      r.get,
    )
    // The server's verdict is returned as it came.
    assert.deepEqual(got, verdict)
    assert.equal(r.paths.length, 1)
    const url = new URL(`http://x${r.paths[0]}`)
    assert.equal(url.pathname, '/api/v1/delivery/pipelines/bifrost-deliver-platform-prod/policy-check')
    assert.deepEqual([...url.searchParams.keys()], ['revision', 'tag', 'who', 'params'])
    assert.equal(url.searchParams.get('revision'), SHA)
    assert.equal(url.searchParams.get('tag'), '0.48.4')
    assert.equal(url.searchParams.get('who'), 'ada@mac pro')
    assert.deepEqual(JSON.parse(url.searchParams.get('params') ?? ''), { uiRevision: SHA })
    // URL-encoded: no raw brace, quote or space reaches the query.
    assert.equal(/[{}" ]/.test(r.paths[0]), false)
  })

  // sdk-map-ui, 2026-12-09: a PROD start refused "the request pins no commit" for bifrost-ui while STG had run one.
  it('gives a platform PROD request without uiRevision the ui commit STG ran, and no other request', async () => {
    const ui = 'b'.repeat(40)
    const ask = { name: 'bifrost-deliver-platform-prod', revision: SHA }
    const r = recorder({ shippable_revision: SHA, ui_revision: ui })
    assert.deepEqual(await withStgUIRevision(ask, r.get), { ...ask, params: { uiRevision: ui } })
    assert.deepEqual(r.paths, [`/api/v1/delivery/shippable?commit=${SHA}`])
    const named = { ...ask, params: { uiRevision: SHA } }
    for (const other of [named, { ...ask, name: 'bifrost-deliver-platform' }, { ...ask, revision: 'main' }]) {
      assert.equal(await withStgUIRevision(other, r.get), other)
    }
    assert.equal(r.paths.length, 1)
    // A newer commit is the one that ships, no ui commit, or no answer: as it came.
    for (const answer of [{ shippable_revision: 'c'.repeat(40), ui_revision: ui }, { shippable_revision: SHA }, null]) {
      assert.equal(await withStgUIRevision(ask, recorder(answer).get), ask)
    }
    assert.equal(await withStgUIRevision(ask, async () => { throw new Error('HTTP 502') }), ask)
  })

  it('leaves out every empty query key', () => {
    assert.equal(policyCheckPath({ name: 'bifrost-deliver-stg' }), '/api/v1/delivery/pipelines/bifrost-deliver-stg/policy-check')
    assert.equal(
      policyCheckPath({ name: 'bifrost-deliver-stg', revision: '', tag: '  ', who: '', params: {} }),
      '/api/v1/delivery/pipelines/bifrost-deliver-stg/policy-check',
    )
    assert.equal(
      policyCheckPath({ name: 'a/b', revision: SHA }),
      `/api/v1/delivery/pipelines/a%2Fb/policy-check?revision=${SHA}`,
    )
  })
})

describe('get_delivery', () => {
  it('reads the delivery stages of a commit or of a task', async () => {
    const r = recorder({ schema: 'agentrt.delivery_response/v1', stages: [] })
    assert.deepEqual(await getDelivery({ commit: SHA }, r.get), { schema: 'agentrt.delivery_response/v1', stages: [] })
    await getDelivery({ task: 't_01M73YFSXZ3J0J4AKJRM6CG97S' }, r.get)
    assert.deepEqual(r.paths, [
      `/api/v1/agentrt/delivery?commit=${SHA}`,
      '/api/v1/agentrt/delivery?task=t_01M73YFSXZ3J0J4AKJRM6CG97S',
    ])
  })

  it('refuses none or both without asking the platform', async () => {
    const r = recorder()
    for (const input of [{}, { commit: SHA, task: 't_x' }, { commit: ' ', task: '' }]) {
      assert.deepEqual(await getDelivery(input, r.get), { error: DELIVERY_ONE_OF_ERROR })
    }
    assert.equal(r.paths.length, 0)
  })

  // 决定 2026-12-01：交付页收拢，提交走向只接一个读口
  it('reads a commit no work named by its repository; repo goes with commit only', async () => {
    const r = recorder()
    await getDelivery({ commit: SHA, repo: ' bifrost-trade-api ' }, r.get)
    await getDelivery({ commit: SHA, repo: '' }, r.get)
    assert.deepEqual(r.paths, [
      `/api/v1/agentrt/delivery?commit=${SHA}&repo=bifrost-trade-api`,
      `/api/v1/agentrt/delivery?commit=${SHA}`,
    ])
    assert.deepEqual(await getDelivery({ task: 't_x', repo: 'bifrost-platform' }, r.get), { error: DELIVERY_REPO_WITH_COMMIT_ERROR })
    assert.equal(r.paths.length, 2)
  })
})

describe('get_delivery_released', () => {
  // 决定 2026-12-01：交付页收拢，提交走向只接一个读口
  it('reads what each environment runs, filtered by repo, or one commit with its repo', async () => {
    const r = recorder({ running: [] })
    assert.deepEqual(await getReleased({}, r.get), { running: [] })
    await getReleased({ repo: 'bifrost-research', commit: ' ' }, r.get)
    await getReleased({ repo: 'bifrost-platform', commit: SHA }, r.get)
    assert.deepEqual(r.paths, [
      '/api/v1/delivery/released',
      '/api/v1/delivery/released?repo=bifrost-research',
      `/api/v1/delivery/released?repo=bifrost-platform&commit=${SHA}`,
    ])
  })

  it('refuses a commit without its repo without asking the platform', async () => {
    const r = recorder()
    assert.deepEqual(await getReleased({ commit: SHA }, r.get), { error: RELEASED_COMMIT_NEEDS_REPO_ERROR })
    assert.equal(r.paths.length, 0)
  })
})

describe('wait_for_pipeline_run wiring', () => {
  it('returns at once on a finished run and treats blank names as absent', async () => {
    const run = { name: 'bifrost-ci-platform-1762950000', pipeline: 'bifrost-ci-platform', revision: SHA, status: 'True', reason: 'Succeeded', start_time: '2026-11-12T15:00:00Z', completion_time: '2026-11-12T15:09:00Z' }
    const paths: string[] = []
    const get = async (path: string) => {
      paths.push(path)
      if (path.endsWith('/steps')) return { pipeline: 'bifrost-ci-platform', phases: [], tasks: [], results: [{ name: 'ui-commit', value: SHA }] }
      return { reachability: 'ok', runs: [run] }
    }
    const got = (await waitForPipelineRun({ run: ' ', pipeline: 'bifrost-ci-platform', revision: SHA, timeout_seconds: 5 }, get)) as {
      run: string
      status: string
      duration_seconds: number
      waited_seconds: number
      results: Record<string, string>
    }
    assert.deepEqual(got.results, { 'ui-commit': SHA })
    assert.equal(got.run, run.name)
    assert.equal(got.status, 'Succeeded')
    assert.equal(got.duration_seconds, 540)
    assert.equal(got.waited_seconds, 0)
    assert.deepEqual(paths, [
      '/api/v1/delivery/pipelines/bifrost-ci-platform/runs',
      `/api/v1/delivery/runs/${run.name}/steps`,
    ])
  })
})

describe('the delivery read tools are served', () => {
  it('each is registered, listed, and is not a mapped write', () => {
    const index = registrationSource()
    const listed = new Set<string>(PLATFORM_STDIO_TOOL_NAMES)
    const actions = new Set(WRITE_SPECS.map((spec) => spec.action))
    for (const name of ['check_release_policy', 'wait_for_pipeline_run', 'get_delivery', 'get_delivery_released']) {
      assert.equal(listed.has(name), true, name)
      assert.match(index, new RegExp(`reg\\(\\s*'${name}'`), name)
      assert.equal(actions.has(name), false, name)
    }
    // Read-only: none of them reaches a write helper.
    const tools = readFileSync(new URL('./deliveryTools.ts', import.meta.url), 'utf8')
    const poll = readFileSync(new URL('./pollPipelineRun.ts', import.meta.url), 'utf8')
    assert.equal(/platform(Post|Put|Delete|Patch|Send|Upload)\b/.test(tools + poll), false)
  })
})
