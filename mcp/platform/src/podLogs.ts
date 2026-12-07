/**
 * get_pod_logs: the log tail of one pod, read through the viewer route
 * GET /api/v1/cluster/workloads/pods/{namespace}/{name}/logs (cluster.HandlePodLogs).
 * The handler reads tailLines (default 200, at most 200) and container; it has no
 * previous or since.
 *
 * run_probe_pod returns the Job's name, and the Job's pod is named <job>-<suffix>:
 * with job instead of name the pod is found in GET /api/v1/cluster/workloads?ns=.
 */

export const POD_LOGS_DEFAULT_TAIL = 200
export const POD_LOGS_MAX_TAIL = 200

export interface PodLogsInput {
  namespace: string
  name?: string
  job?: string
  container?: string
  tail_lines?: number
}

type Get = (path: string) => Promise<unknown>

export const podLogsPath = (namespace: string, name: string, tail: number, container?: string): string => {
  const qs = new URLSearchParams({ tailLines: String(tail) })
  if (container != null && container !== '') qs.set('container', container)
  return `/api/v1/cluster/workloads/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/logs?${qs.toString()}`
}

/** The pods of a Job, from the workloads list: Pod rows named <job>-<suffix>. */
export function jobPods(workloads: unknown, job: string): string[] {
  const rows = (workloads as { workloads?: { kind?: string; name?: string }[] } | null)?.workloads ?? []
  return rows
    .filter((w) => w.kind === 'Pod' && typeof w.name === 'string' && w.name.startsWith(`${job}-`))
    .map((w) => w.name as string)
    .sort()
}

export async function getPodLogs(get: Get, input: PodLogsInput): Promise<unknown> {
  const tail = Math.min(Math.max(input.tail_lines ?? POD_LOGS_DEFAULT_TAIL, 1), POD_LOGS_MAX_TAIL)
  const hasName = input.name != null && input.name !== ''
  const hasJob = input.job != null && input.job !== ''
  if (hasName === hasJob) return { error: 'give exactly one of name (a pod) or job (a Job, e.g. the job run_probe_pod returned)' }
  if (hasName) return get(podLogsPath(input.namespace, input.name as string, tail, input.container))
  const job = input.job as string
  const pods = jobPods(await get(`/api/v1/cluster/workloads?ns=${encodeURIComponent(input.namespace)}`), job)
  if (pods.length === 0) {
    return { error: `no pod of job ${job} in namespace ${input.namespace} yet (or the Job was deleted); try again shortly`, pods: [] }
  }
  // A Job that retried has several pods. The suffix is random, so the last by name is not
  // necessarily the newest: it is read and the others are named, to be read by name.
  const pod = pods[pods.length - 1]
  const logs = await get(podLogsPath(input.namespace, pod, tail, input.container))
  return pods.length > 1 && logs && typeof logs === 'object' ? { ...(logs as object), job, other_pods: pods.slice(0, -1) } : logs
}
