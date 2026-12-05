import { readThroughEngine } from '@/api/engineGroupRead'

/* The Release report's delivery reads (GET /api/v1/delivery/released, /ready-queue, /unreleased). */

export type Running = { deliverable: string; environment?: string; commits?: Record<string, string>; run?: string; since?: string; reason?: string }

export type Queued = { branch: string; head: string; title?: string; pushed_at?: string; state: string; reason?: string }
export type QueueRepo = { repo: string; waiting: Queued[]; on_main: Queued[]; stopped?: Queued[]; reason?: string }
export type Unreleased = { repo: string; count?: number; complete?: boolean; oldest?: { commit: string; title?: string; waiting_seconds?: number }; reason?: string }

// The three delivery reads go through the engine's delivery/<read>.
export async function fetchQueue(signal: AbortSignal): Promise<QueueRepo[]> {
  const b = await readThroughEngine<{ repos?: QueueRepo[]; landing_repos_reason?: string }>('delivery', 'ready-queue', {}, signal)
  // The repositories that land were not read: the queue is not read, never empty (STG 29042cf37 review).
  if (!b.repos?.length && b.landing_repos_reason) throw new Error(b.landing_repos_reason)
  return b.repos ?? []
}
export async function fetchUnreleased(repo: string, signal: AbortSignal): Promise<Unreleased> {
  return readThroughEngine<Unreleased>('delivery', 'unreleased', { repo }, signal)
}

export async function fetchRunning(signal: AbortSignal): Promise<Running[]> {
  const b = await readThroughEngine<{ running?: Running[] }>('delivery', 'released', {}, signal)
  return b.running ?? []
}
