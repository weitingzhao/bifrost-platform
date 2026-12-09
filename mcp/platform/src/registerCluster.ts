import { z } from 'zod'
import { jsonResult, platformDelete, platformGet, platformPost } from './platformClient.js'
import { POD_LOGS_DEFAULT_TAIL, POD_LOGS_MAX_TAIL, getPodLogs } from './podLogs.js'
import type { Reg } from './toolRegistry.js'

/** Cluster actuation: nodes, namespaces, deployments, pods, pod logs and compute power. Registered by index.ts on the full server. */
export function registerClusterTools(reg: Reg): void {
  reg(
    'cordon_node',
    'Cordon node (operator)',
    { name: z.string() },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/cordon`)),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/cordon', role: 'operator', phase: 'P2' },
  )

  reg(
    'uncordon_node',
    'Uncordon node (operator)',
    { name: z.string() },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/uncordon`)),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/uncordon', role: 'operator', phase: 'P2' },
  )

  reg(
    'label_node',
    'Set or remove bifrost.io/ labels of a node (operator). Only that prefix; the answer carries each key\'s value before, so calling again with those values undoes it (a key that was absent goes in remove).',
    {
      name: z.string(),
      set: z.record(z.string()).optional(),
      remove: z.array(z.string()).optional(),
    },
    async ({ name, set, remove }) =>
      jsonResult(
        await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/labels`, { set: set ?? {}, remove: remove ?? [] }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/labels', role: 'operator', phase: 'P2' },
  )

  reg(
    'drain_node',
    'Drain node (admin)',
    { name: z.string(), force: z.boolean().optional(), grace_period_seconds: z.number().optional() },
    async ({ name, force, grace_period_seconds }) =>
      jsonResult(
        await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/drain`, {
          force: force ?? false,
          grace_period_seconds: grace_period_seconds ?? 300,
        }),
      ),
    { level: 'confirm', method: 'POST', route: '/api/v1/cluster/nodes/{name}/drain', role: 'admin', phase: 'P2' },
  )

  reg(
    'ensure_bifrost_namespaces',
    'Create the named Bifrost namespaces that do not exist yet (tier C). Each name must be under bifrost_namespaces in the platform config.',
    { names: z.array(z.string()).min(1) },
    async ({ names }) => jsonResult(await platformPost('/api/v1/cluster/namespaces/ensure-bifrost', { names })),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/namespaces/ensure-bifrost', role: 'operator', phase: 'P1' },
  )

  reg(
    'rollout_restart_deployment',
    'Rollout restart Deployment (operator)',
    { namespace: z.string(), name: z.string() },
    async ({ namespace, name }) =>
      jsonResult(
        await platformPost('/api/v1/cluster/workloads/rollout-restart', {
          namespace,
          kind: 'Deployment',
          name,
        }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/workloads/rollout-restart', role: 'operator', phase: 'P1' },
  )

  reg(
    'scale_deployment',
    'Scale Deployment (operator)',
    { namespace: z.string(), name: z.string(), replicas: z.number().int().min(0).max(20) },
    async ({ namespace, name, replicas }) =>
      jsonResult(
        await platformPost('/api/v1/cluster/workloads/scale', {
          namespace,
          kind: 'Deployment',
          name,
          replicas,
        }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/workloads/scale', role: 'operator', phase: 'P1' },
  )

  reg(
    'delete_pod',
    'Delete Pod (operator)',
    { namespace: z.string(), name: z.string() },
    async ({ namespace, name }) =>
      jsonResult(
        await platformDelete(
          `/api/v1/cluster/workloads/pods/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`,
        ),
      ),
    { level: 'routine', method: 'DELETE', route: '/api/v1/cluster/workloads/pods/{namespace}/{name}', role: 'operator', phase: 'P1' },
  )

  reg(
    'get_pod_logs',
    `Read-only (viewer): the log tail of one pod, {namespace, pod, container, tailLines, logs}. Give name (a pod) or job (a Job: its pod is looked up as <job>-<suffix> in the namespace's workloads). The output of run_probe_pod is read with it: job = the job run_probe_pod returned, namespace = the namespace it ran in; a probe that has not started yet has no pod or no logs, try again shortly. A Job that retried has several pods: one is read and the rest come back as other_pods. At most ${POD_LOGS_MAX_TAIL} lines. Logs can hold SQL, hostnames, request data and sometimes secrets: read what you need and do not paste secrets anywhere.`,
    {
      namespace: z.string().min(1),
      name: z.string().optional().describe('Pod name. Give this or job.'),
      job: z.string().optional().describe('Job name (e.g. what run_probe_pod returned). Give this or name.'),
      container: z.string().optional().describe('Container; omitted: the pod\'s only container (a probe pod\'s is probe)'),
      tail_lines: z.number().int().min(1).max(POD_LOGS_MAX_TAIL).optional().describe(`Last n lines (default ${POD_LOGS_DEFAULT_TAIL}, max ${POD_LOGS_MAX_TAIL})`),
    },
    async (input) => jsonResult(await getPodLogs(platformGet, input)),
    { level: 'read', method: 'GET', route: '/api/v1/cluster/workloads/pods/{namespace}/{name}/logs', role: 'viewer', phase: 'Agent' },
  )

  reg(
    'wake_compute_node',
    'Wake-on-LAN compute node (operator)',
    { name: z.string() },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/wake`)),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/wake', role: 'operator', phase: 'P1' },
  )

  reg(
    'restart_k3s_service',
    "Restart one node's k3s service: k3s on the control plane, k3s-agent on a worker (operator). Waits up to 45 s while a land or deliver run is unfinished, then refuses; afterwards checks within 60 s that the service is active and, on the control plane, that the apiserver answers /readyz.",
    { name: z.string().describe('Node, e.g. ubt-k3s-07') },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/restart-k3s`)),
    { level: 'routine', method: 'POST', route: '/api/v1/cluster/nodes/{name}/restart-k3s', role: 'operator', phase: 'P1' },
  )

  reg(
    'poweroff_compute_node',
    'Drain + power off compute node (admin)',
    { name: z.string() },
    async ({ name }) =>
      jsonResult(await platformPost(`/api/v1/cluster/nodes/${encodeURIComponent(name)}/poweroff`)),
    { level: 'confirm', method: 'POST', route: '/api/v1/cluster/nodes/{name}/poweroff', role: 'admin', phase: 'P1' },
  )
}
