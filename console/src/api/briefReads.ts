import { type TaskList, tasksOf, tasksPath } from '@/pages/brief/handedOut'
import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import { serverFetch } from '@/api/serverContact'
import { type Reach, readReach } from '@/pages/brief/reachBlock'
import { type SeatEntry, seatsOf } from '@/pages/brief/briefCells'
import { CARDS_PATH, PLAN_DAYS, type LedgerLine, ledgerOf, ledgerPath } from '@/pages/brief/lineBlocks'
import { type LedgerLines, LINES_PATH, ledgerLinesOf } from '@/pages/brief/linesBlocks'
import { type AliveMap, WORKFORCE_PATH, aliveMapOf } from '@/pages/brief/aliveBlocks'
import { type Lineage, LINEAGE_PATH, lineageOf } from '@/pages/brief/liveActivity'
import { type LineDebt, debtPath, lineDebtOf } from '@/pages/brief/lineDebt'
import { type OwnerQuestion, type OwnerRequest, QUESTIONS_PATH, REQUESTS_PATH, questionsOf, requestsOf } from '@/pages/brief/ownerBlocks'
import type { TeamIdleRead } from '@/pages/brief/teamIdle'
import { type LettersRead, lettersPath } from '@/pages/brief/noReply'
import type { Evaluation, HookSets, McpOverview, ServicesManifest, SessionManifest } from '@/pages/brief/briefModel'

/*
 * The brief's reads (#brief): the evaluation readout with the window before beside it, and the hosts' reported hooks
 * and skills. Both through the engine where it serves them (bus · evaluation, agents · agent-hooks), the platform's
 * answer unchanged; the catalogs of MCP tools and actions are their own pages' reads (governanceMcp, actions).
 */
export async function fetchBriefEvaluation(days: number, names: readonly string[], signal?: AbortSignal, compare = true): Promise<Evaluation> {
  const params: Record<string, string> = { days: String(days), name: names.join(',') }
  if (compare) params.compare = '1'
  const body = await readThroughEngine<unknown>('bus', 'evaluation', params, async () => {
    const r = await authedFetch('evaluation readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object' || !Array.isArray((body as Evaluation).readings)) throw new Error('evaluation readings: unexpected answer')
  return body as Evaluation
}

/** One reading per day (series=day) for the trend view, through the engine like the rest; a read the engine does not
 *  take yet fails with the engine's own reason, which the block then says. */
export async function fetchBriefSeries(days: number, names: readonly string[], signal?: AbortSignal): Promise<Evaluation> {
  const params: Record<string, string> = { series: 'day', days: String(days), name: names.join(',') }
  const body = await readThroughEngine<unknown>('bus', 'evaluation', params, async () => {
    const r = await authedFetch('per-day readings', `/api/v1/readings/evaluation?${new URLSearchParams(params)}`, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object' || !Array.isArray((body as Evaluation).readings)) throw new Error('per-day readings: unexpected answer')
  return body as Evaluation
}

/** The agent runtime's artifact list (metadata only) at a path the notes reader builds, through the engine where it
 *  serves it, else the platform's answer. */
export async function fetchArtifactList(path: string, signal?: AbortSignal): Promise<unknown> {
  const params = Object.fromEntries(new URLSearchParams(path.split('?')[1] ?? ''))
  return readThroughEngine<unknown>('agents', 'artifacts', params, async () => {
    const r = await authedFetch('notes', path, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
}

/** One artifact's body as text, with its media type (a brief note is a JSON body, checked by briefNotes.noteText).
 *  The engine forwards a JSON answer parsed, so it is written back to text here. */
export async function fetchArtifactText(path: string, signal?: AbortSignal): Promise<{ media_type: string; text: string }> {
  const artifact = decodeURIComponent(path.split('/').pop() ?? '')
  const body = await readThroughEngine<unknown>('agents', 'artifact', { artifact }, async () => {
    const r = await authedFetch('note', path, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  return { media_type: 'application/json', text: JSON.stringify(body) }
}

export async function fetchHookSets(signal?: AbortSignal): Promise<HookSets> {
  const body = await readThroughEngine<unknown>('agents', 'agent-hooks', {}, async () => {
    const r = await authedFetch('host hooks', '/api/v1/agent/hosts/hooks', signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object' || !Array.isArray((body as HookSets).hosts)) throw new Error('host hooks: unexpected answer')
  return body as HookSets
}

export async function fetchMcpOverview(signal?: AbortSignal): Promise<McpOverview> {
  const body = await readThroughEngine<unknown>('infra', 'mcp.overview', {}, async () => {
    const r = await serverFetch('/api/v1/mcp/overview', signal ? { signal } : {})
    if (!r.ok) throw new Error(`MCP overview: HTTP ${r.status}`)
    return r.json() as Promise<unknown>
  }, signal)
  if (body == null || typeof body !== 'object') throw new Error('MCP overview: unexpected answer')
  return body as McpOverview
}

/** main's hook and skill lists per harness with first sightings (the catalog scan's, read-only). */
export async function fetchServicesManifest(signal?: AbortSignal): Promise<ServicesManifest> {
  const r = await authedFetch('services manifest', '/api/v1/catalog/services-manifest', signal ? { signal } : {})
  const body = (await r.json()) as unknown
  if (body == null || typeof body !== 'object') throw new Error('services manifest: unexpected answer')
  return body as ServicesManifest
}

/** Each session's reported hook and skill lists with first sightings (agent threads, read-only). */
export async function fetchSessionManifests(signal?: AbortSignal): Promise<SessionManifest[]> {
  const r = await authedFetch('session manifests', '/api/v1/agent/sessions/manifests', signal ? { signal } : {})
  const body = (await r.json()) as { sessions?: unknown }
  if (body == null || !Array.isArray(body.sessions)) throw new Error('session manifests: unexpected answer')
  return body.sessions as SessionManifest[]
}

/** What each environment runs, then per repository the commits main has that PROD lacks (services-reach), through the
 *  engine's delivery reads (released, unreleased), else the platform's answer. */
export async function fetchReach(signal?: AbortSignal): Promise<Reach> {
  return readReach((read, params, path) => readThroughEngine<unknown>('delivery', read, params, async () => {
    const r = await authedFetch('delivery', path, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** The roster's seats with the thread each sits (services-current names a session by its line), through the engine's
 *  catalog read, else the platform's answer. */
export async function fetchSeats(signal?: AbortSignal): Promise<SeatEntry[]> {
  return seatsOf(await readThroughEngine<unknown>('catalog', 'seats', {}, async () => {
    const r = await authedFetch('seats', '/api/v1/catalog/seats', signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** What the engine's ledger reads are asked with, fullest first: with the days of moves, then only what an older
 *  engine takes. The whole line, never one goal (?parent=): the page cuts to a goal itself, so its goal switch always
 *  offers every goal. An engine answers 400 "takes no parameter" to one it does not take
 *  (事故 2026-12-04 PROD: both plan blocks read nothing); the next ask is made then, and the block says what it lacks. */
export const LEDGER_LINE_ENGINE_ASKS = (line: string): Record<string, string>[] => [
  { line, days: String(PLAN_DAYS), done: 'all' },
  { line },
]
export const LEDGER_LINES_ENGINE_ASKS: Record<string, string>[] = [{ days: String(PLAN_DAYS) }, {}]

/** The first ask the engine takes; any other failure is the read's. */
export async function askInTurn<T>(asks: Record<string, string>[], ask: (params: Record<string, string>) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await ask(asks[i])
    } catch (e) {
      if (i + 1 >= asks.length || !/takes no parameter/.test(String(e))) throw e
    }
  }
}

/** One line's ledger (line-plan), through the engine's ledger read, else the platform's answer. */
export async function fetchLedger(line: string, signal?: AbortSignal): Promise<LedgerLine> {
  return ledgerOf(await askInTurn(LEDGER_LINE_ENGINE_ASKS(line), params => readThroughEngine<unknown>('agents', 'ledger-line', params, async () => {
    const r = await authedFetch('ledger', ledgerPath(line), signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)))
}

/** Requests awaiting the Owner's decision (needs-owner), through the engine's approvals read, else the platform's. */
export async function fetchOwnerRequests(signal?: AbortSignal): Promise<OwnerRequest[]> {
  return requestsOf(await readThroughEngine<unknown>('agents', 'approvals', { status: 'pending' }, async () => {
    const r = await authedFetch('requests', REQUESTS_PATH, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** Questions waiting for the Owner's answer (needs-owner), through the engine's questions read, else the platform's. */
export async function fetchOwnerQuestions(signal?: AbortSignal): Promise<OwnerQuestion[]> {
  // Every question route requires X-Bifrost-Session; the Console sends the fixed label the Questions page sends.
  const session = { 'X-Bifrost-Session': 'owner-console' }
  return questionsOf(await readThroughEngine<unknown>('agents', 'questions', { status: 'open' }, async () => {
    const r = await authedFetch('questions', QUESTIONS_PATH, { headers: session, ...(signal ? { signal } : {}) })
    return r.json() as Promise<unknown>
  }, signal, session))
}

/** The ledger's all lines (lines-plan), through the engine's ledger read, else the platform's answer. */
export async function fetchLedgerLines(signal?: AbortSignal): Promise<LedgerLines> {
  return ledgerLinesOf(await askInTurn(LEDGER_LINES_ENGINE_ASKS, params => readThroughEngine<unknown>('agents', 'ledger-lines', params, async () => {
    const r = await authedFetch('ledger', LINES_PATH, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal)))
}

/** The map's workforce (line-alive), through the engine's catalog read, else the platform's. */
export async function fetchAliveMap(signal?: AbortSignal): Promise<AliveMap> {
  return aliveMapOf(await readThroughEngine<unknown>('catalog', 'workforce', {}, async () => {
    const r = await authedFetch('workforce', WORKFORCE_PATH, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** The platform's newest 500 cards in summary (line-plan: the state of a card an item waits on), through the engine's
 *  approvals read, else the platform's. */
export async function fetchCards(signal?: AbortSignal): Promise<OwnerRequest[]> {
  return requestsOf(await readThroughEngine<unknown>('agents', 'approvals', { status: 'all', view: 'summary', limit: '500' }, async () => {
    const r = await authedFetch('cards', CARDS_PATH, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** Two days of commits with their sessions and Work keys (line-plan: each item's activity and Recent), through the
 *  engine's agents lineage read, else the platform's. */
export async function fetchLineage(signal?: AbortSignal): Promise<Lineage> {
  const days = new URLSearchParams(LINEAGE_PATH.split('?')[1] ?? '').get('days') ?? '2'
  return lineageOf(await readThroughEngine<unknown>('agents', 'lineage', { days }, async () => {
    const r = await authedFetch('lineage', LINEAGE_PATH, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** A line's tech debt from the register (line-plan's Debt), through the engine's agents ledger-debt read, else the platform's. */
export async function fetchLineDebt(line: string, signal?: AbortSignal): Promise<LineDebt> {
  return lineDebtOf(await readThroughEngine<unknown>('agents', 'ledger-debt', { line }, async () => {
    const r = await authedFetch('debt', debtPath(line), signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** Task letters for one roster session, including their terminal states (line-plan's Handed out). */
export async function fetchHandedTasks(session: string, signal?: AbortSignal): Promise<TaskList> {
  return tasksOf(await readThroughEngine<unknown>('agents', 'tasks', { for: `thread:${session.replace(/^thread:/, '')}`, state: 'all' }, async () => {
    const r = await authedFetch('tasks', tasksPath(session), signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal))
}

/** The line's team: each side session's reason (line-plan's Who is idle). Through the engine's agents team-idle read. */
export async function fetchTeamIdle(session: string, signal?: AbortSignal): Promise<TeamIdleRead> {
  const params = { for: `thread:${session.replace(/^thread:/, '')}` }
  const body = await readThroughEngine<unknown>('agents', 'team-idle', params, async () => {
    const r = await authedFetch('team idle', `/api/v1/agentrt/team-idle?${new URLSearchParams(params)}`, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal) as TeamIdleRead | null
  if (body == null || typeof body !== 'object' || !Array.isArray(body.teams)) throw new Error('team idle: unexpected answer')
  return body
}

/** The asks the line's session sent in the last NO_REPLY_HOURS with no letter back (line-plan's No reply yet). Through
 *  the engine's letters read (kind=ask, unanswered=1). */
export async function fetchUnanswered(session: string, now: number, signal?: AbortSignal): Promise<LettersRead> {
  const q = new URLSearchParams(lettersPath(session, now).split('?')[1])
  const params = { with: q.get('with')!, kind: 'ask', since: q.get('since')!, limit: q.get('limit')!, unanswered: '1' }
  const body = await readThroughEngine<unknown>('agents', 'letters', params, async () => {
    const r = await authedFetch('letters', `/api/v1/agentrt/letters?${new URLSearchParams(params)}`, signal ? { signal } : {})
    return r.json() as Promise<unknown>
  }, signal) as LettersRead | null
  if (body == null || typeof body !== 'object' || !Array.isArray(body.letters)) throw new Error('letters: unexpected answer')
  return body
}
