/**
 * What a consequential tool does and how to take it back (MCP plan B, standard 6: for C/D-tier tools and tools
 * that delete or stop, the description says the tier, what happens when it runs or is approved, and the way
 * back). The tier is not copied here: it is set per action, namespace and environment by the platform.
 * index.ts appends these to the tool's own description when it registers the tool.
 */
export const TIER_NOTE =
  'Tier: set by the platform per action, namespace and environment (GET /api/v1/actions); B runs at once, C and D become an approval card instead of running.'

export const CONSEQUENCES: Record<string, { effect: string; undo: string }> = {
  cordon_node: { effect: 'marks the node unschedulable; pods already on it keep running.', undo: 'uncordon_node.' },
  uncordon_node: { effect: 'the node takes new pods again.', undo: 'cordon_node.' },
  drain_node: {
    effect: 'cordons the node and evicts its pods; controllers start them elsewhere, data kept only on that node is lost to them.',
    undo: 'uncordon_node; evicted pods do not move back by themselves.',
  },
  scale_deployment: {
    effect: 'sets the Deployment replicas; 0 stops the service. Adding replicas to daemon is refused (D10).',
    undo: 'scale back to the earlier count (read it first).',
  },
  delete_pod: {
    effect: 'deletes the Pod; a Deployment, StatefulSet or Job starts a new one, a bare Pod is gone.',
    undo: 'none for a bare Pod; a controller-managed Pod comes back on its own.',
  },
  rollout_restart_deployment: {
    effect: 'replaces the Deployment pods one by one with the same spec; capacity dips while they start.',
    undo: 'nothing to undo; if the new pods fail, fix the cause or gitops_rollback_app.',
  },
  gitops_sync_app: {
    effect: "Argo CD applies the app's git revision to the cluster, pruning what the app's policy prunes.",
    undo: 'gitops_rollback_app to the earlier revision, or revert the commit and sync again.',
  },
  gitops_rollback_app: {
    effect: 'Argo CD puts the app back on an earlier synced revision; an auto-synced app may sync forward again.',
    undo: 'gitops_sync_app.',
  },
  delete_pipeline_run: {
    effect: 'deletes a finished PipelineRun and its pods; its logs are gone from the cluster.',
    undo: 'none.',
  },
  wake_compute_node: { effect: 'sends Wake-on-LAN; the node boots and rejoins the cluster.', undo: 'poweroff_compute_node.' },
  poweroff_compute_node: {
    effect: 'drains the node, then powers it off; its workloads move elsewhere or stop.',
    undo: 'wake_compute_node, then uncordon_node.',
  },
  trigger_cnpg_backup: {
    effect: 'creates an on-demand CNPG Backup that writes to the object store.',
    undo: 'nothing to undo; backups age out by retention.',
  },
  repair_cnpg_wal_store: {
    effect: 'repairs the WAL object store and starts an on-demand backup.',
    undo: 'none; check get_postgres_backup_status afterwards.',
  },
  trigger_data_clone: {
    effect: 'overwrites the target non-prod database with a copy of bifrost_prod.',
    undo: "none: the target's earlier data is gone.",
  },
  market_data_heal: {
    effect: "runs the Market Data doctor's prescriptions (enqueue slots, retry jobs).",
    undo: 'nothing to undo; run market_data_doctor again to check.',
  },
  create_job_from_cronjob: {
    effect: 'runs the CronJob once now, as a new Job.',
    undo: "delete_finished_jobs removes the Job; what the job did is not undone.",
  },
  delete_finished_jobs: { effect: 'deletes finished Jobs and probe Pods; their logs are gone from the cluster.', undo: 'none.' },
  run_probe_pod: { effect: 'runs a short-lived Job from an allow-listed image.', undo: 'delete_finished_jobs once it has finished.' },
}

/** The description with the tier note, effect and undo appended, for a tool in CONSEQUENCES. */
export function withConsequence(name: string, description: string): string {
  const c = CONSEQUENCES[name]
  if (!c) return description
  const base = description.trim().replace(/\.?$/, '.')
  return `${base} ${TIER_NOTE} Effect: ${c.effect} Undo: ${c.undo}`
}
