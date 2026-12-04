import { authedFetch, parseError } from '@/api/client'

/*
 * GET /api/v1/agentrt/said-stream (platform, coordination line 8-2-comm-desk/I26): what each agent session is saying,
 * read off the harness's own transcript on its machine, masked before it leaves, kept in memory only (the last 2000
 * lines a session; a platform restart starts it empty). Admin only: a transcript can carry secrets (CORE-1 二).
 * Continued by long poll: send the last next as after, with wait up to 25 s.
 */

export type SaidLine = {
  seq: number
  id: string
  at: string
  role: 'user' | 'assistant' | 'tool' | string
  kind: 'text' | 'tool_use' | 'tool_result' | string
  text: string
  redacted?: boolean
}

export type SaidSession = {
  transcript: string
  thread?: string
  host: string
  harness: 'claude' | 'codex' | string
  lines: number
  updated: string
  latest?: SaidLine
}

export type SaidPage = { session: SaidSession; lines: SaidLine[]; next: number; kept: number; persisted: boolean }

/** Why the stream could not be shown: not an admin, or nothing heard from that session since the platform started. */
export type SaidGap = 'forbidden' | 'not_heard' | 'error'

export class SaidStreamError extends Error {
  constructor(readonly gap: SaidGap, message: string) { super(message) }
}

export async function fetchSaid(session: string, after: number, wait: number, signal?: AbortSignal): Promise<SaidPage> {
  const q = new URLSearchParams({ session, after: String(after), limit: '200', wait: String(wait) })
  let r: Response
  try {
    r = await authedFetch('Said stream', `/api/v1/agentrt/said-stream?${q}`, signal ? { signal } : {},
      async (prefix, res, token) => Object.assign(await parseError(prefix, res, token), { status: res.status }))
  } catch (e) {
    const status = (e as { status?: number }).status
    if (status === 401 || status === 403) throw new SaidStreamError('forbidden', 'Only an admin can read what agents say.')
    if (status === 404) throw new SaidStreamError('not_heard', 'Nothing heard from this session since the platform started.')
    throw new SaidStreamError('error', e instanceof Error ? e.message : String(e))
  }
  return (await r.json()) as SaidPage
}

/** The four kinds of line, in words: what the person typed, what the agent said, a tool it ran, what came back. */
export function saidKind(l: Pick<SaidLine, 'role' | 'kind'>): 'typed' | 'said' | 'ran' | 'got' {
  if (l.role === 'user') return 'typed'
  if (l.kind === 'tool_use') return 'ran'
  if (l.kind === 'tool_result' || l.role === 'tool') return 'got'
  return 'said'
}

/** Lines kept in the view: the stream holds 2000 a session; the page keeps the last 400 it read. */
export const SAID_KEEP = 400

export function mergeSaid(had: SaidLine[], more: SaidLine[]): SaidLine[] {
  const seen = new Set(had.map(l => l.seq))
  return [...had, ...more.filter(l => !seen.has(l.seq))].sort((a, b) => a.seq - b.seq).slice(-SAID_KEEP)
}
