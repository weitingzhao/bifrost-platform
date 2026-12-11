import { type IncomingHttpHeaders } from 'node:http'
import { unplugged } from 'bifrost-sdk/agents'
import type { Asked, Caller, Own, Pack, Serving } from 'bifrost-sdk/serve'
import { scopeTextFromPlatform, widgetSystem } from '../src/pages/brief/agentText'
import { CHECKS_PATH } from '../src/pages/brief/check/checks'
import { HOST_OF, plugIn } from '../src/pages/brief/plugged'
import { CHANGES_PATH } from '../src/pages/brief/widgetChanges'
import type { PlatformGet } from '../src/pages/brief/briefText'
import type { WidgetModule } from '../src/pages/brief/widgets/widget'

/*
 * Bifrost, as it is plugged into the SDK (bifrost-sdk): its server's half. page.tsx is its page's. The platform says who
 * a caller is, and what is asked of /lobby/api goes on to it. PLATFORM_API: where it answers; left out, no system is
 * plugged in, and the Lobby opens all the same.
 */

plugIn(Object.values(import.meta.glob<{ default: WidgetModule }>('../src/pages/brief/widgets/*.widget.ts', { eager: true })).map(m => m.default))

const API = process.env.PLATFORM_API ?? ''
/** What of a request the platform knows a caller by. */
const SIGNS = ['authorization', 'x-bifrost-session'] as const
const asking = (headers: IncomingHttpHeaders) => async (path: string): Promise<{ code: number; is: unknown }> => {
  const r = await fetch(API + path, { headers: { accept: 'application/json', ...Object.fromEntries(SIGNS.flatMap(h => (headers[h] ? [[h, String(headers[h])]] : []))) }, signal: AbortSignal.timeout(60_000) })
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
  const held = new Map<string, { headers: IncomingHttpHeaders; is: ReturnType<typeof make> }>()
  function make(h: { headers: IncomingHttpHeaders }, platform: boolean) {
    const get: PlatformGet = async path => {
      if (path === CHANGES_PATH) return { changes: await own.changes.all() }
      if (path === CHECKS_PATH) return await own.checks() ?? { widgets: [] }
      if (!API) throw new Error('no system is plugged in')
      const { code, is } = await asking(h.headers)(path)
      if (code !== 200) throw new Error(`HTTP ${code}`)
      return is
    }
    const s = widgetSystem(get, own.changes, { tries: own.tries, ...(platform ? { calls: 'platform' as const } : {}), ...(API ? {} : { host: unplugged(HOST_OF) }) })
    return { ...s, read: async (id: string) => (API ? scopeTextFromPlatform(`#brief?w=${encodeURIComponent(id)}`, get, []) : null) }
  }
  return by => {
    const platform = by.url.searchParams.get('calls') === 'platform', key = `${by.caller.id} ${platform}`
    let h = held.get(key)
    if (!h) { if (held.size > 200) held.clear(); const n = { headers: by.headers } as { headers: IncomingHttpHeaders; is: ReturnType<typeof make> }; n.is = make(n, platform); held.set(key, h = n) }
    h.headers = by.headers
    return h.is
  }
}

export default {
  id: 'bifrost', name: 'Bifrost', zone: 'America/Chicago', plugged: !!API, who, signs: SIGNS, system,
  ...(API ? { first, pass: { to: API, paths: /^\/(?:api\/|health$)/ } } : {}),
} satisfies Pack
