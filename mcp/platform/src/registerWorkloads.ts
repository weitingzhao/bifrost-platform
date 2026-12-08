import { actionTraceFields } from './actionTraceFields.js'
import { z } from 'zod'
import { jsonResult, platformPost } from './platformClient.js'
import type { Reg } from './toolRegistry.js'

/** Manifests, jobs and probe pods. Registered by index.ts on the full server and the focus slices. */
export function registerWorkloadTools(reg: Reg): void {
  reg(
    'plan_manifest',
    'Render a git path at a full commit and return a plan id. Tier B.',
    {
      repo: z.string().describe('Repository name from the actuation policy'),
      path: z.string().describe('Path inside the repository'),
      commit: z.string().describe('Full 40-character git SHA'),
    },
    async ({ repo, path, commit }) =>
      jsonResult(await platformPost('/api/v1/actuation/manifests/plan', { repo, path, commit })),
    { level: 'routine', method: 'POST', route: '/api/v1/actuation/manifests/plan', role: 'operator', phase: 'Agent' },
  )

  reg(
    'apply_manifest',
    'Apply the objects of one plan (the plan_id plan_manifest returned) and return {apply_run, tier}. The call goes to the apply route itself and never creates an approval request. A tier C or D plan is applied only when the signed release policy covers it (the namespace, kinds and paths the policy lists, every object last applied by the platform\'s applier); otherwise nothing is applied and the answer is {started: false, error: "approval required", action, release_policy: [the policy\'s reasons], note}: create the request yourself with request_action (action apply_manifest, params {plan_id}). Read the plan\'s diff first (get_delivery_run_logs on the plan id).',
    {
      ...actionTraceFields,
      plan_id: z.string().describe('The plan_id plan_manifest returned'),
    },
    async ({ plan_id, reason, unchecked, rollback }) =>
      jsonResult(await platformPost('/api/v1/actuation/manifests/apply', { plan_id, reason, unchecked, rollback })),
    { level: 'confirm', method: 'POST', route: '/api/v1/actuation/manifests/apply', role: 'operator', phase: 'Agent' },
  )

  reg(
    'create_job_from_cronjob',
    'Create one Job from a CronJob. Tier follows the actuation policy; denied namespaces are refused.',
    {
      namespace: z.string(),
      cronjob: z.string(),
    },
    async ({ namespace, cronjob }) =>
      jsonResult(await platformPost('/api/v1/actuation/jobs/from-cronjob', { namespace, cronjob })),
    { level: 'routine', method: 'POST', route: '/api/v1/actuation/jobs/from-cronjob', role: 'operator', phase: 'Agent' },
  )

  reg(
    'delete_finished_jobs',
    'Delete Jobs that are Complete or Failed, and finished probe Pods. Provide names or label_selector.',
    {
      namespace: z.string(),
      names: z.array(z.string()).optional(),
      label_selector: z.string().optional(),
    },
    async ({ namespace, names, label_selector }) =>
      jsonResult(
        await platformPost('/api/v1/actuation/jobs/delete-finished', {
          namespace,
          ...(names != null ? { names } : {}),
          ...(label_selector != null && label_selector !== '' ? { label_selector } : {}),
        }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/actuation/jobs/delete-finished', role: 'operator', phase: 'Agent' },
  )

  reg(
    'run_probe_pod',
    'Run a short-lived probe Job from an allow-listed image. env_from is a Deployment name in the same namespace.',
    {
      namespace: z.string(),
      image: z.string(),
      command: z.array(z.string()),
      args: z.array(z.string()).optional(),
      env_from: z.string().optional(),
      timeout_seconds: z.number().int().min(1).max(900).optional(),
    },
    async ({ namespace, image, command, args, env_from, timeout_seconds }) =>
      jsonResult(
        await platformPost('/api/v1/actuation/probes', {
          namespace,
          image,
          command,
          ...(args != null ? { args } : {}),
          ...(env_from != null && env_from !== '' ? { env_from } : {}),
          ...(timeout_seconds != null ? { timeout_seconds } : {}),
        }),
      ),
    { level: 'routine', method: 'POST', route: '/api/v1/actuation/probes', role: 'operator', phase: 'Agent' },
  )
}
