import { viewerRead } from '@/api/approvals'
import { readThroughEngine } from '@/api/engineGroupRead'

/*
 * The audit's conclusions as records (audit.conclusion/v1): platform artifacts of kind verify, JSON, first stored by
 * the thread that sits the audit seat. Read with the existing artifact reads (GET /agentrt/artifacts, then each body);
 * an artifact is immutable, so a newer conclusion names the one it replaces and, per subject, the newest one stands.
 */

export const AUDIT_SCHEMA = 'audit.conclusion/v1'
export type AuditVerdict = '达到' | '部分' | '没达到' | '没核'
export type AuditSubject = { kind: string; id: string; refs?: string[] }
export type AuditReading = { name: string; value: unknown; provenance?: string; source?: string }
export type AuditConclusion = {
  artifact: string
  at: string
  by?: string
  subject: AuditSubject
  standard?: string
  verdict: AuditVerdict | string
  readings: AuditReading[]
  attribution: { cause?: string; to?: string; note?: string } | null
  evidence: string[]
  not_checked: string[]
  supersedes: string | null
}

/* The verdict words are the audit's own (audit.conclusion/v1); the page shows them with their English meaning. */
const VERDICT: Record<string, { en: string; color: string }> = {
  达到: { en: 'Reached', color: 'var(--color-lamp-green, var(--primary))' },
  部分: { en: 'Partly', color: 'var(--color-warning)' },
  没达到: { en: 'Missed', color: 'var(--color-danger)' },
  没核: { en: 'Not checked', color: 'var(--muted-foreground)' },
}
export const verdictOf = (v: string) => VERDICT[v] ?? { en: v, color: 'var(--muted-foreground)' }
type ArtifactMeta = { artifact_id: string; artifact_kind: string; media_type: string; created_by_actor_id: string; created_at: string; supersedes_artifact_id?: string | null }

/** How many of the newest conclusions are opened: enough for every subject the audit judges in a month. */
export const AUDIT_READ_LIMIT = 100

/** The audit seat's thread from the roster: the seat that owns the audit domain and has not ended. */
export function auditThreadOf(seats: readonly { thread?: string; domain?: string | null; kind?: string; ended?: string | null }[] | undefined): string | null {
  const row = seats?.find(s => s.domain === 'audit' && s.kind === 'owner' && s.thread && !s.ended)
  if (!row?.thread) return null
  return row.thread.startsWith('thread:') ? row.thread : `thread:${row.thread}`
}

/** One record's body as a conclusion, or null when it is not one (another schema, or not JSON). */
export function parseConclusion(artifact: string, body: unknown): AuditConclusion | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  const subject = b.subject as AuditSubject | undefined
  if (b.schema !== AUDIT_SCHEMA || !subject || typeof subject.kind !== 'string' || typeof subject.id !== 'string' || typeof b.verdict !== 'string') return null
  const list = <T,>(x: unknown): T[] => (Array.isArray(x) ? x as T[] : [])
  return {
    artifact,
    at: typeof b.at === 'string' ? b.at : '',
    by: typeof b.by === 'string' ? b.by : undefined,
    subject,
    standard: typeof b.standard === 'string' ? b.standard : undefined,
    verdict: b.verdict,
    readings: list<AuditReading>(b.readings),
    attribution: (b.attribution && typeof b.attribution === 'object' ? b.attribution : null) as AuditConclusion['attribution'],
    evidence: list<string>(b.evidence),
    not_checked: list<string>(b.not_checked),
    supersedes: typeof b.supersedes === 'string' ? b.supersedes : null,
  }
}

const subjectKey = (s: AuditSubject) => `${s.kind}:${s.id}`

/** Per subject the newest conclusion that nothing replaces; newest first. */
export function standing(all: readonly AuditConclusion[]): AuditConclusion[] {
  const replaced = new Set(all.map(c => c.supersedes).filter((x): x is string => x != null))
  const by = new Map<string, AuditConclusion>()
  for (const c of all) {
    if (replaced.has(c.artifact)) continue
    const k = subjectKey(c.subject)
    const held = by.get(k)
    if (!held || Date.parse(c.at) > Date.parse(held.at)) by.set(k, c)
  }
  return [...by.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** The standing conclusion on a subject, if the audit judged it. */
export const conclusionOn = (all: readonly AuditConclusion[] | undefined, kind: string, id: string): AuditConclusion | undefined =>
  all?.find(c => c.subject.kind === kind && c.subject.id === id)

/** A platform body that is not JSON: not a conclusion. */
const NOT_JSON = Symbol('not JSON')

export async function fetchAuditConclusions(author: string, signal?: AbortSignal): Promise<AuditConclusion[]> {
  const q = new URLSearchParams({ kind: 'verify', author, limit: String(AUDIT_READ_LIMIT) })
  const r = await viewerRead('Audit conclusions', `/api/v1/agentrt/artifacts?${q}`, signal)
  const metas = ((await r.json()) as { artifacts?: ArtifactMeta[] }).artifacts ?? []
  const bodies = await Promise.all(metas.filter(m => m.media_type.includes('json')).map(async m => {
    const body = await readThroughEngine<unknown>('agents', 'artifact', { artifact: m.artifact_id }, async () => {
      const b = await viewerRead('Audit conclusion', `/api/v1/agentrt/artifacts/${encodeURIComponent(m.artifact_id)}`, signal)
      return b.json().catch(() => NOT_JSON) as Promise<unknown>
    }, signal)
    if (body === NOT_JSON) return null
    try {
      return parseConclusion(m.artifact_id, body)
    } catch {
      return null
    }
  }))
  return standing(bodies.filter((c): c is AuditConclusion => c != null))
}
