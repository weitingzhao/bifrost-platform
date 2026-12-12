import { type IncomingHttpHeaders } from 'node:http'
import { unplugged } from 'bifrost-sdk/agents'
import type { Asked, Caller, Own, Pack, Serving } from 'bifrost-sdk/serve'
import { WIDE, engineAnswer, readScope, scopeTextFromPlatform, widgetSystem } from './src/pages/brief/agentText'
import { LIVE_PATH } from './src/pages/brief/gives'
import { CHECKS_PATH } from './src/pages/brief/check/checks'
import { HOST_OF, plugIn } from './src/pages/brief/plugged'
import { CHANGES_PATH, NUMBERS_PATH, standWith } from './src/pages/brief/widgetChanges'
import { SOURCES_PATH } from './src/pages/brief/scopeReads'
import type { PlatformGet } from './src/pages/brief/briefText'
import type { WidgetModule } from './src/pages/brief/widgets/widget'

/*
 * Bifrost, as it is plugged into the SDK (bifrost-sdk): its server's half. page.tsx is its page's. The platform says who
 * a caller is, and what is asked of /lobby/api goes on to it; its numbers are read through its UI engine, by the page
 * (/lobby/engine) and by an agent alike. PLATFORM_API, UI_ENGINE: where they answer; with no platform, no system is
 * plugged in, and the Lobby opens all the same.
 */

plugIn(Object.values(import.meta.glob<{ default: WidgetModule }>('./src/pages/brief/widgets/*.widget.ts', { eager: true })).map(m => m.default))

const API = process.env.PLATFORM_API ?? '', ENGINE = process.env.UI_ENGINE ?? ''
/** What of a request the platform knows a caller by. */
const SIGNS = ['authorization', 'x-bifrost-session'] as const
/** The caller's sign-in, then what the read itself sends, as the page's readEngine does (src/api/engine.ts): a header the
 *  read names takes the place of the caller's, whatever its case, and an empty one is left out. Two of one header
 *  would reach the engine joined as "a, b", which it drops (its PLAIN test): the read would then be asked with none. */
export function headersOf(headers: IncomingHttpHeaders, more: Record<string, string> = {}): Headers {
  const h = new Headers({ accept: 'application/json' })
  for (const k of SIGNS) if (headers[k]) h.set(k, String(headers[k]))
  for (const [k, v] of Object.entries(more)) if (v) h.set(k, v); else h.delete(k)
  return h
}
const asking = (headers: IncomingHttpHeaders, from = API) => async (path: string, more: Record<string, string> = {}): Promise<{ code: number; is: unknown }> => {
  const r = await fetch(from + path, { headers: headersOf(headers, more), signal: AbortSignal.timeout(60_000) })
  const is: unknown = await r.json().catch(() => null)
  return { code: r.status, is }
}

/** Who the platform says a caller is (GET /api/v1/agentrt/whoami), and what its own roles let them do here. */
async function who(headers: IncomingHttpHeaders): Promise<Caller | null> {
  if (!API) throw new Error('no system is plugged in')
  if (!headers.authorization) return null
  const { code, is } = await asking(headers)('/api/v1/agentrt/whoami')
  if (code === 401 || code === 403) return null
  const p = is as { name?: string; role?: string; actor?: string; actor_error?: string; may?: string[] } | null
  if (code !== 200 || !p?.name) throw new Error(`the platform answers HTTP ${code}`)
  // As the platform's own gates (api/internal/server agentrtapi_reporter.go): a reporter that is no seat reports, and changes nothing.
  const may = p.may?.includes('propose') === true, reports = p.role === 'reporter' && p.may?.includes('external_work') === true && !p.may.includes('read_own'), actor = p.actor_error ? undefined : p.actor
  return { id: actor ?? `token:${p.name}`, check: may || reports, write: may && !!actor && !(p.role === 'reporter' && !p.name.startsWith('seat:')) }
}

/** What the platform kept until the Lobby did, brought over as each reader first asks for theirs; nothing of it is taken away there. */
async function first(own: Own, by: Asked, what: 'changes' | 'pages' | 'sizes' | 'checks'): Promise<void> {
  if (what === 'changes' && (await own.changes.all()).length) return
  if (what === 'checks' && await own.checks()) return
  const { code, is } = await asking(by.headers)(`/api/v1/agentrt/brief/${what === 'changes' ? 'widgets' : what}`)
  // 403: who asks keeps none there, being no user of it.
  if (code === 404 || code === 403) return
  if (code !== 200 || !is) throw new Error(`what the platform kept was not read: HTTP ${code}`)
  const b = is as { changes?: never[]; widgets?: unknown[]; pages?: object; sizes?: object }
  if (what === 'changes') for (const c of b.changes ?? []) await own.changes.add(c)
  else if (what === 'checks') { if (b.widgets?.length) await own.keepChecks(b as never) }
  else { const mine = own.mine(what, by.caller.id), was = await mine.all(); for (const [page, x] of Object.entries(b[what] ?? {})) if (!(page in was)) await mine.put(page, x) }
}

/** The system as each caller may ask it, with their own sign-in; calls=platform: in the names its MCP server's tools have. */
const system: Serving['system'] = own => {
  type By = Pick<Asked, 'headers' | 'away'>
  const held = new Map<string, By & { is: ReturnType<typeof make> }>()
  function make(h: By, platform: boolean) {
    // The system made below reads them; it is made after the get it is handed.
    const late: { numbers?: (ids: readonly string[]) => Promise<Record<string, unknown>> } = {}
    const get: PlatformGet = async (path, read) => {
      // What a source put in here brings is read here, as the page reads it of this server.
      if (path.startsWith(`${NUMBERS_PATH}?`)) return await late.numbers?.((new URLSearchParams(path.slice(NUMBERS_PATH.length + 1)).get('id') ?? '').split(',').filter(Boolean)) ?? {}
      if (path === CHANGES_PATH) return { changes: await own.changes.all() }
      if (path === CHECKS_PATH) return await own.checks() ?? { widgets: [] }
      if (path === SOURCES_PATH) return { sources: await h.away() }
      if (!API) throw new Error('no system is plugged in')
      const engine = async (at: string, more?: Record<string, string>) => { if (!ENGINE) throw new Error('nobody said where the UI engine is'); return (await asking(h.headers, ENGINE)(at, more)).is }
      if (read) return engineAnswer(read, engine)
      if (path === LIVE_PATH) return engine(path)
      const { code, is } = await asking(h.headers)(path)
      if (code !== 200) throw new Error(`HTTP ${code}`)
      return is
    }
    // What the widgets of its own code ask, as their pages read them.
    // As the page counts them: with the widgets put in here and the numbers sources bring (sdk-audit m_01M9J4H5D3, 3).
    const asks = async () => { const changes = await own.changes.all(); return (await readScope(WIDE, get, Date.now(), undefined, standWith(changes), undefined, changes)).data.asked }
    const s = widgetSystem(get, own.changes, { tries: own.tries, scored: own.scores, away: () => h.away(), ...(API ? { asks } : {}), ...(platform ? { calls: 'platform' as const } : {}), ...(API ? {} : { host: unplugged(HOST_OF) }) })
    late.numbers = s.numbers
    return { ...s, read: async (id: string) => (API ? scopeTextFromPlatform(`#brief?w=${encodeURIComponent(id)}`, get, []) : null) }
  }
  return by => {
    const platform = by.url.searchParams.get('calls') === 'platform', key = `${by.caller.id} ${platform}`
    let h = held.get(key)
    if (!h) { if (held.size > 200) held.clear(); const n = { headers: by.headers, away: by.away } as By & { is: ReturnType<typeof make> }; n.is = make(n, platform); held.set(key, h = n) }
    h.headers = by.headers
    h.away = by.away
    return h.is
  }
}

export default {
  id: 'bifrost', name: 'Bifrost', zone: 'America/Chicago', plugged: !!API, who, signs: SIGNS, system,
  ...(API ? { first, upstreams: [
    // Asked for one reading: it may answer who is there and read nothing.
    { name: 'Bifrost’s platform', to: API, paths: /^\/(?:api\/|health$)/, check: '/api/v1/readings/evaluation?days=1&name=guard_blocks' },
    { name: 'Bifrost’s UI engine', to: ENGINE, paths: /^\/engine\//, check: '/engine/v1/live' },
  ] } : {}),
} satisfies Pack
