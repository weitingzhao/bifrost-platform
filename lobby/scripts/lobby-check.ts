import { plugIn } from '../src/pages/brief/plugged'
import type { WidgetModule } from '../src/pages/brief/widgets/widget'
import { CHECKS_PATH, type CheckReport } from '../src/pages/brief/check/checks'
import { type EngineRead, engineAnswer } from '../src/pages/brief/engineReads'
import { checkSources } from '../src/pages/brief/check/sourceCheck'
import { goesBadFrom, keeping } from '../src/pages/brief/check/goesBad'
import { DOMAINS, groupFaults } from '../src/pages/brief/scopeDomains'

/*
 * The hourly check as a program (lobby-check.mjs beside the Lobby's page, built by vite.check.config.ts; the CronJob
 * lobby-check runs the one of the Lobby it checks): reads a widget through the UI engine as the page does, and its
 * source from the platform, with a reporter's token; posts each widget's answer to the Lobby, has the Lobby score what it stands on, prints what is wrong or could not be
 * told. With it, whether each widget can go bad, worked out from what this run read (check/goesBad.ts): so it is never
 * older than the last run that could read, and one that could not says why. PLATFORM_API, UI_ENGINE, LOBBY, PLATFORM_TOKEN,
 * BIFROST_SESSION; DRY=1 posts nothing.
 */

plugIn(Object.values(import.meta.glob<{ default: WidgetModule }>('../src/pages/brief/widgets/*.widget.ts', { eager: true })).map(m => m.default))

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined>; exit: (n: number) => never; stdout: { write: (s: string, done?: () => void) => void } } }).process
const say = (line: string) => env.stdout.write(`${line}\n`)
const API = env.env.PLATFORM_API ?? 'http://platform-api:8780'
const ENGINE = env.env.UI_ENGINE ?? 'http://ui-engine:8796'
const LOBBY = env.env.LOBBY ?? 'http://lobby/lobby'
const headers = { Authorization: `Bearer ${env.env.PLATFORM_TOKEN ?? ''}`, 'Content-Type': 'application/json', 'X-Bifrost-Session': env.env.BIFROST_SESSION ?? 'cronjob:lobby-check' }
const askEngine = async (path: string, more: Record<string, string> = {}) => {
  const r = await fetch(ENGINE + path, { headers: { ...headers, ...more }, signal: AbortSignal.timeout(60_000) })
  try { return await r.json() as unknown } catch { throw new Error(`engine: HTTP ${r.status}`) }
}
const ask = async (path: string, init: RequestInit = {}, at = API) => {
  const r = await fetch(at + path, { ...init, headers, signal: AbortSignal.timeout(60_000) })
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`)
  return r.json() as Promise<unknown>
}
// A handful at a time: the job is nobody's hurry, and the platform answers people meanwhile.
const line: (() => void)[] = []
let going = 0
const get = async (path: string, read?: EngineRead) => {
  if (going >= 6) await new Promise<void>(go => line.push(go))
  going++
  try { return await (read ? engineAnswer(read, askEngine) : ask(path)) } finally { going--; line.shift()?.() }
}

const kept = keeping(get), started = Date.now()
const rows = await checkSources(kept.get, Date.now, () => new Promise(r => setTimeout(r, 90_000)))
for (const r of rows) if (r.agrees !== true) say(`${r.agrees === false ? 'WRONG' : 'not checked'} ${r.id} - ${r.say}`)
const n = (x: boolean | null) => rows.filter(r => r.agrees === x).length
say(`${rows.length} widgets: ${n(true)} agree, ${n(false)} wrong, ${n(null)} not checked; ${rows.filter(r => r.of).length} with a share of a goal`)
// Nothing read at all is the platform's fault, not the widgets': the answers kept stand until they are too old.
if (n(true) === 0) { say('no widget could be checked; nothing posted'); env.exit(1) }
// Spoiled in memory and let go: of a reading only true or false is kept. One that cannot be worked out keeps the last, and says why.
const goes_bad: CheckReport['goes_bad'] = await goesBadFrom(kept.reads, started).then(
  x => { say(`can go bad: ${Object.values(x.by).filter(Boolean).length} of ${Object.keys(x.by).length}; ${Object.entries(x.why).map(([id, w]) => `${id} (${w})`).join(', ') || 'none that cannot'}`); return { at: new Date(started).toISOString(), by: x.by } },
  (e: unknown) => { const why = `not worked out: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400); say(`can go bad ${why}`); return { why } },
)
// The Lobby's groups against the map's own domains, as the map answers now (sdk-audit m_01M9KQAWZX).
await ask('/api/v1/catalog/status').then(
  x => { const ids = ((x as { domains?: { id?: unknown }[] }).domains ?? []).map(d => String(d.id)), f = groupFaults(DOMAINS, ids); say(`groups: ${DOMAINS.length} cover the map's ${ids.length} domains${f.length ? `; WRONG ${f.join('; ')}` : ', each once'}`) },
  (e: unknown) => say(`groups not checked: ${e instanceof Error ? e.message : String(e)}`),
)
const report: CheckReport = { checked_at: new Date().toISOString(), widgets: rows, goes_bad }
if (!env.env.DRY) say(JSON.stringify(await ask(CHECKS_PATH, { method: 'PUT', body: JSON.stringify(report) }, LOBBY)))
// What the sources are worth now; a day keeps its last. The check of the widgets stands without it.
if (!env.env.DRY) await ask('/own/scores', { method: 'POST' }, LOBBY).then(x => say(`sources: ${JSON.stringify(x)}`), (e: unknown) => say(`the sources were not scored: ${e instanceof Error ? e.message : String(e)}`))
env.stdout.write('', () => env.exit(0))
