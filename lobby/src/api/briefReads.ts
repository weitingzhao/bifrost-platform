import { authedFetch, parseError } from '@/api/client'
import { type TaskList, tasksOf } from '@/pages/brief/handedOut'
import { readThroughEngine } from '@/api/engineGroupRead'
import { noteAge } from '@/api/readAges'
import { bookOf, noted } from '@/pages/brief/askedBook'
import type { AliveMap } from '@/pages/brief/aliveBlocks'
import type { TeamIdleRead } from '@/pages/brief/teamIdle'
import { type LettersRead, lettersPath } from '@/pages/brief/noReply'
import type { Evaluation } from '@/pages/brief/briefModel'
import { LEDGER_LINES_ENGINE_ASKS, LEDGER_LINE_ENGINE_ASKS, type ReadDef, WORKFORCE_READ, evaluationRead, seriesRead } from '@/pages/brief/briefReadList'
import { addressOf, addressOfRead, askInTurn } from '@/pages/brief/engineReads'

/*
 * The brief's reads (#brief) as the page makes them: every read of briefReadList through the engine (pageRead), the
 * platform's answer unchanged and checked as the text face checks it; and the few reads outside the list (the line's
 * task letters, team and unanswered asks, the notes' artifacts).
 */

export { LEDGER_LINE_ENGINE_ASKS, LEDGER_LINES_ENGINE_ASKS }

/** What was asked since the page was opened. */
export const ASKED = bookOf()

/** One read of briefReadList through the engine: its engine read (the older asks in turn), or its requests (reach),
 *  checked by its parser or by `parse` when the page holds a stricter one. What it returns is what the page caches. */
export async function pageRead<C, D>(r: ReadDef<C, D>, signal?: AbortSignal, read: (body: unknown) => C = r.parse): Promise<C> {
  if (r.unavailable) throw new Error(r.unavailable)
  const own = addressOfRead(r), asking = <T>(as: string, ask: () => Promise<T>) => noted(ASKED, own, as, ask, () => signal?.aborted === true)
  const parse = (body: unknown) => { noteAge(own, body); try { return read(body) } catch (e) { for (const p of r.run ? [] : ASKED.of(own)) ASKED.note(own, { as: p.as, at: p.at, ...(p.took === undefined ? {} : { took: p.took }), why: String(e) }); throw e } }
  if (!r.engine) {
    const fetchPath = (path: string) => asking(path, async () => {
      const res = await authedFetch(r.label, path, { signal })
      if (!res.ok) throw await parseError(r.label, res)
      return await (res.json() as Promise<unknown>)
    })
    // A read of several requests that no engine read serves: each request goes to the platform by its path.
    if (r.run) return parse(await r.run(e => fetchPath(typeof e === 'string' ? e : addressOf(e))))
    return parse(await fetchPath(r.path!))
  }
  const { group, name, params, older, headers } = r.engine
  if (r.run) return parse(await r.run(e => (typeof e === 'string' ? Promise.reject(new Error(`${r.label}: not an engine read`)) : asking(addressOf(e), () => readThroughEngine<unknown>(e.group, e.name, e.params, signal)))))
  const ask = (p: Record<string, string>) => readThroughEngine<unknown>(group, name, p, signal, headers)
  return parse(await asking(own, () => (older?.length ? askInTurn([params, ...older], ask) : ask(params))))
}

/** The evaluation readout (bus · evaluation); compare adds the window before. */
export function fetchBriefEvaluation(days: number, names: readonly string[], signal?: AbortSignal, compare = true): Promise<Evaluation> {
  return pageRead(evaluationRead(days, names, compare), signal)
}

/** One reading per day (series=day); a read the engine does not take yet fails with the engine's own reason. */
export function fetchBriefSeries(days: number, names: readonly string[], signal?: AbortSignal): Promise<Evaluation> {
  return pageRead(seriesRead(days, names), signal)
}

/** The map's workforce (line-alive; a board's head; the task letters' sub-lines). */
export function fetchAliveMap(signal?: AbortSignal): Promise<AliveMap> {
  return pageRead(WORKFORCE_READ, signal)
}

/** The agent runtime's artifact list (metadata only). */
export async function fetchArtifactList(params: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
  return readThroughEngine<unknown>('agents', 'artifacts', params, signal)
}

/** One artifact's body as text, with its media type (a brief note is a JSON body, checked by briefNotes.noteText).
 *  The engine forwards a JSON answer parsed, so it is written back to text here. */
export async function fetchArtifactText(artifact: string, signal?: AbortSignal): Promise<{ media_type: string; text: string }> {
  const body = await readThroughEngine<unknown>('agents', 'artifact', { artifact }, signal)
  return { media_type: 'application/json', text: JSON.stringify(body) }
}

/** Task letters for one roster session, including their terminal states (line-plan's Handed out). */
export async function fetchHandedTasks(session: string, signal?: AbortSignal): Promise<TaskList> {
  return tasksOf(await readThroughEngine<unknown>('agents', 'tasks', { for: `thread:${session.replace(/^thread:/, '')}`, state: 'all' }, signal))
}

/** The line's team: each side session's reason (line-plan's Who is idle). Through the engine's agents team-idle read. */
export async function fetchTeamIdle(session: string, signal?: AbortSignal): Promise<TeamIdleRead> {
  const params = { for: `thread:${session.replace(/^thread:/, '')}` }
  const body = await readThroughEngine<unknown>('agents', 'team-idle', params, signal) as TeamIdleRead | null
  if (body == null || typeof body !== 'object' || !Array.isArray(body.teams)) throw new Error('team idle: unexpected answer')
  return body
}

/** The asks the line's session sent in the last NO_REPLY_HOURS with no letter back (line-plan's No reply yet). Through
 *  the engine's letters read (kind=ask, unanswered=1). */
export async function fetchUnanswered(session: string, now: number, signal?: AbortSignal): Promise<LettersRead> {
  const q = new URLSearchParams(lettersPath(session, now).split('?')[1])
  const params = { with: q.get('with')!, kind: 'ask', since: q.get('since')!, limit: q.get('limit')!, unanswered: '1' }
  const body = await readThroughEngine<unknown>('agents', 'letters', params, signal) as LettersRead | null
  if (body == null || typeof body !== 'object' || !Array.isArray(body.letters)) throw new Error('letters: unexpected answer')
  return body
}
