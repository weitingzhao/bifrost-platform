import { buildsDiffer, moduleScriptSrc, ownModuleScriptSrc } from '@/pwa/consoleBuild'
import { here } from './here'

/*
 * A brief address that arrives in a tab still running an older Console reloads it at once (UI chief of staff on PROD,
 * 2026-12-04: a tab opened before a deploy drew a note as "not a brief note"; changing only the # does not load the
 * page again). The shell's idle reload (lib/shell/newVersion.ts) waits for five quiet minutes, which is right for a page
 * in use, but an address handed over is the whole of the brief page's state, so reloading loses nothing.
 */

/** The newer build's module script when one is live and loads (its index.html and script both answer), else null. */
export async function newerBuild(fetcher: typeof fetch = fetch, doc: Document = document): Promise<string | null> {
  const own = ownModuleScriptSrc(doc)
  if (!own) return null
  try {
    const index = await fetcher(`${here()}index.html`, { cache: 'no-store' })
    if (!index.ok) return null
    const server = moduleScriptSrc(await index.text())
    if (!server || !buildsDiffer(own, server)) return null
    // While a rollout splits requests, the new script can still 404: then keep the page that works.
    const script = await fetcher(server, { cache: 'no-store' })
    return script.ok ? server : null
  } catch {
    return null
  }
}

const TRIED = 'brief-reloaded-for'

/** Reloads once per newer build: a build that is still newer after its reload is not reloaded for again. */
export async function reloadIfNewer(opts: { fetcher?: typeof fetch; doc?: Document; storage?: Pick<Storage, 'getItem' | 'setItem'>; reload?: () => void } = {}): Promise<boolean> {
  const { fetcher = fetch, doc = document, storage = window.sessionStorage, reload = () => window.location.reload() } = opts
  const server = await newerBuild(fetcher, doc)
  if (!server || storage.getItem(TRIED) === server) return false
  storage.setItem(TRIED, server)
  reload()
  return true
}
