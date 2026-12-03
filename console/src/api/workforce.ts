import { viewerRead } from '@/api/approvals'

/*
 * GET /api/v1/catalog/workforce (platform api/internal/catalog/workforce.go): every domain's people from the roster,
 * each with its thread, the addresses its letters use, whether it is awake by the read's rule, the job it holds on
 * the ledger and who brought it in; and the workstations (harness@machine) they sit at.
 */

export type WorkforceAwake = {
  value: 'awake' | 'asleep' | 'unknown' | string
  at: string
  last_beat?: string | null
  last_read?: string | null
  last_commit?: string | null
  unread?: number | null
  oldest_unread_at?: string | null
  reason?: string | null
  sources_failed?: string[]
}

export type WorkforceMember = {
  seat: string
  title?: string
  kind: 'owner' | 'contract' | 'temporary' | 'outside' | string
  harness?: string
  account?: string
  thread?: string
  via?: string
  addresses: string[]
  awake: WorkforceAwake
  doing: { id: string; title: string; updated_at: string } | null
  invited_by?: string
  job?: string
  since?: string | null
  waits_owner?: { cards: number; questions: number; oldest_at: string | null } | null
}

export type WorkforceDomain = {
  domain: string
  name?: string | null
  order: number
  tier: number
  members: WorkforceMember[]
  headcount: Record<string, number>
  awake_count: number
  unknown_count: number
}

export type WorkforceStation = {
  account: string
  host?: string
  harness?: string
  occupants: { seat: string; domain?: string; thread?: string; awake: string }[]
  awake: string
  capacity: number | null
  taken_7d: number | null
  delivered_7d: number | null
}

export type Workforce = {
  version: number
  read_at: string
  rule: { awake_within_minutes: number; say: string }
  domains: WorkforceDomain[]
  workstations: WorkforceStation[]
  notes?: string[]
}

export const WORKFORCE_REFRESH_MS = 60_000

export async function fetchWorkforce(signal?: AbortSignal): Promise<Workforce> {
  const r = await viewerRead('Workforce', '/api/v1/catalog/workforce', signal)
  const body = (await r.json()) as Partial<Workforce>
  if (!Array.isArray(body.domains)) throw new Error('workforce: the answer has no domains')
  return { version: body.version ?? 0, read_at: body.read_at ?? '', rule: body.rule ?? { awake_within_minutes: 0, say: '' }, domains: body.domains, workstations: body.workstations ?? [], notes: body.notes ?? [] }
}
