import { LETTERS_DAYS, LETTERS_LIMIT, type LetterRow, type LettersRead } from '@bifrost/ui/communication'
import { viewerRead } from '@/api/approvals'
import { engineQueryKey, engineUnreachableText, readEngine } from '@/api/engine'
import { engineServes, type EngineLive } from '@/api/engineLive'

/*
 * The letters between agents (platform GET /api/v1/agentrt/letters, d160117c; through the engine
 * /engine/v1/agents?read=letters, engine 9d5b5fc, which passes the answer through): every letter of the last week,
 * texts masked for secrets by the platform, and for an ask whether an answer came and how long it waited.
 * The page asks for the read's whole window (7 days, 500 letters) and says that window where it shows the numbers.
 */
const ENGINE_PATH = '/engine/v1/agents'
/** The letters are read through the engine where it lists agents?read=letters (GET /engine/v1/live). */
export const engineLettersOn = (live: EngineLive | null | undefined): boolean => engineServes(live, ENGINE_PATH, 'letters')
export const lettersQueryKey = (viaEngine: boolean) => (viaEngine ? engineQueryKey(ENGINE_PATH, { read: 'letters' }) : ['agentrt', 'letters'])

/** Since a week back, to the minute, taken at each read (the platform refuses a since more than a week back; kept out of the query key). */
export function lettersSince(now = Date.now()): string {
  const t = new Date(now - LETTERS_DAYS * 86400_000 + 60_000)
  t.setUTCSeconds(0, 0)
  return t.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

function parse(body: unknown): LettersRead {
  const b = body as Partial<LettersRead> | null
  if (!b || !Array.isArray(b.letters) || typeof b.read_at !== 'string') throw new Error('letters: the answer has no letters')
  const letters = b.letters.filter((l): l is LetterRow => !!l && typeof l === 'object' && typeof (l as LetterRow).message_id === 'string')
  return { letters, read_at: b.read_at, ...(typeof b.note === 'string' ? { note: b.note } : {}) }
}

/** The letters, through the engine (an unreached engine is said so) or directly; never a quiet switch between them. */
export async function fetchLetters(viaEngine: boolean, since: string, signal?: AbortSignal): Promise<LettersRead> {
  const query = { since, limit: String(LETTERS_LIMIT) }
  if (viaEngine) {
    const a = await readEngine<unknown>(ENGINE_PATH, { query: { read: 'letters', ...query }, ...(signal ? { signal } : {}) })
    if (!a.reached) throw new Error(engineUnreachableText(a))
    if (a.data == null) throw new Error('letters (engine): ' + (a.evidence.map(e => e.detail ?? e.outcome).join('; ') || 'no data'))
    return parse(a.data)
  }
  const r = await viewerRead('Letters', '/api/v1/agentrt/letters?' + new URLSearchParams(query).toString(), signal)
  return parse(await r.json())
}

/** The letters' query, one for every page that reads them: the key names only the route, and each read takes its own
 * since (lettersSince at that moment), so a refetch an hour later still asks for the last week. */
export function lettersQuery(viaEngine: boolean, now: () => number = Date.now) {
  return { queryKey: lettersQueryKey(viaEngine), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchLetters(viaEngine, lettersSince(now()), signal) }
}
