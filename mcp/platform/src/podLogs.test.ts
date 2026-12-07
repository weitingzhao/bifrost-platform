// 2026-12-07: agents could start a probe with run_probe_pod but had no tool to read its output or any
// pod's log (gap reported by the map line); get_pod_logs reads the existing viewer route.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { POD_LOGS_MAX_TAIL, getPodLogs, jobPods } from './podLogs.js'

function recorder(answers: Record<string, unknown> = {}) {
  const paths: string[] = []
  const get = async (path: string) => {
    paths.push(path)
    for (const [prefix, v] of Object.entries(answers)) if (path.startsWith(prefix)) return v
    return { logs: 'ok' }
  }
  return { get, paths }
}

describe('get_pod_logs', () => {
  it('reads the logs route with namespace and name escaped and passes tailLines and container', async () => {
    const { get, paths } = recorder()
    await getPodLogs(get, { namespace: 'bifrost stg', name: 'a/b', container: 'probe', tail_lines: 50 })
    assert.deepEqual(paths, ['/api/v1/cluster/workloads/pods/bifrost%20stg/a%2Fb/logs?tailLines=50&container=probe'])
  })

  it('defaults to 200 lines, caps at the handler maximum and leaves container out when not given', async () => {
    const { get, paths } = recorder()
    await getPodLogs(get, { namespace: 'ns', name: 'p' })
    await getPodLogs(get, { namespace: 'ns', name: 'p', tail_lines: 5000 })
    assert.deepEqual(paths, [
      '/api/v1/cluster/workloads/pods/ns/p/logs?tailLines=200',
      `/api/v1/cluster/workloads/pods/ns/p/logs?tailLines=${POD_LOGS_MAX_TAIL}`,
    ])
  })

  it('finds the pod of a Job (what run_probe_pod returns) and reads its logs', async () => {
    const workloads = { workloads: [
      { kind: 'Deployment', name: 'probe-20261207-x' },
      { kind: 'Pod', name: 'probe-20261207-abcde' },
      { kind: 'Pod', name: 'probe-202612070-zzzzz' },
    ] }
    const { get, paths } = recorder({ '/api/v1/cluster/workloads?': workloads })
    await getPodLogs(get, { namespace: 'bifrost-stg', job: 'probe-20261207' })
    assert.deepEqual(paths, [
      '/api/v1/cluster/workloads?ns=bifrost-stg',
      '/api/v1/cluster/workloads/pods/bifrost-stg/probe-20261207-abcde/logs?tailLines=200',
    ])
  })

  it('names the other pods of a Job that retried, and says when the Job has no pod yet', async () => {
    const workloads = { workloads: [{ kind: 'Pod', name: 'j-aaaaa' }, { kind: 'Pod', name: 'j-bbbbb' }] }
    const { get } = recorder({ '/api/v1/cluster/workloads?': workloads })
    assert.deepEqual(await getPodLogs(get, { namespace: 'ns', job: 'j' }), { logs: 'ok', job: 'j', other_pods: ['j-aaaaa'] })
    const none = recorder({ '/api/v1/cluster/workloads?': { workloads: [] } })
    const answer = (await getPodLogs(none.get, { namespace: 'ns', job: 'j' })) as { pods: string[] }
    assert.deepEqual(answer.pods, [])
    assert.equal(none.paths.length, 1)
  })

  it('refuses without exactly one of name or job, before any call', async () => {
    const { get, paths } = recorder()
    assert.ok('error' in ((await getPodLogs(get, { namespace: 'ns' })) as object))
    assert.ok('error' in ((await getPodLogs(get, { namespace: 'ns', name: 'p', job: 'j' })) as object))
    assert.deepEqual(paths, [])
  })

  it('jobPods matches <job>-<suffix> Pod rows only', () => {
    assert.deepEqual(jobPods({ workloads: [{ kind: 'Pod', name: 'jx-1' }, { kind: 'Pod', name: 'j-1' }] }, 'j'), ['j-1'])
    assert.deepEqual(jobPods(null, 'j'), [])
  })
})
