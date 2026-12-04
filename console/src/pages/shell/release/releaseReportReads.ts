import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'

/* The Release report's delivery reads (GET /api/v1/delivery/released, /ready-queue, /unreleased). */

export type Running = { deliverable: string; environment?: string; commits?: Record<string, string>; run?: string; since?: string; reason?: string }

export type Queued = { branch: string; head: string; title?: string; pushed_at?: string; state: string; reason?: string }
export type QueueRepo = { repo: string; waiting: Queued[]; on_main: Queued[]; stopped?: Queued[]; reason?: string }
export type Unreleased = { repo: string; count?: number; complete?: boolean; oldest?: { commit: string; title?: string; waiting_seconds?: number }; reason?: string }

// The three delivery reads go through the engine where it serves delivery/<read>; the platform directly where none runs.
export async function fetchQueue(signal: AbortSignal): Promise<QueueRepo[]> {
  const b = await readThroughEngine<{ repos?: QueueRepo[]; landing_repos_reason?: string }>('delivery', 'ready-queue', {},
    async () => (await authedFetch('ready queue', '/api/v1/delivery/ready-queue', { signal })).json(), signal)
  // The repositories that land were not read: the queue is not read, never empty (STG 29042cf37 review).
  if (!b.repos?.length && b.landing_repos_reason) throw new Error(b.landing_repos_reason)
  return b.repos ?? []
}
export async function fetchUnreleased(repo: string, signal: AbortSignal): Promise<Unreleased> {
  return readThroughEngine<Unreleased>('delivery', 'unreleased', { repo },
    async () => (await authedFetch('unreleased', `/api/v1/delivery/unreleased?repo=${encodeURIComponent(repo)}`, { signal })).json(), signal)
}

export async function fetchRunning(signal: AbortSignal): Promise<Running[]> {
  const b = await readThroughEngine<{ running?: Running[] }>('delivery', 'released', {},
    async () => (await authedFetch('released', '/api/v1/delivery/released', { signal })).json(), signal)
  return b.running ?? []
}
