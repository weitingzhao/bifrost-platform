/*
 * The places behind the owed page's scan rows: GET /api/v1/readings/law-scan/places?scan=<scan>&days=<days> (platform
 * 526f4e9eb), one read per law scan the page counts, over the same window as the readings (10-cockpit/I113, task
 * m_01M9A8222803). The route answers one scan at a time; no engine read serves it yet, so both faces read the
 * platform. A scan whose places could not be read says why, and its rows say unknown: never an empty list.
 */

/** One place a law scanner found. */
export type ScanPlace = { repo: string; file: string; line: number; target: string; owner: string; commit?: string }

/** One scan's places, or why they were not read. */
export type ScanPlacesOne = { ok: true; places: ScanPlace[]; count: number; truncated: boolean } | { ok: false; why: string }

/** The places per reading name (law_scan_<scan>). */
export type ScanPlaces = Record<string, ScanPlacesOne>

const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === 'object' && !Array.isArray(v)

/** The route's path for one scan over `days`. */
export const scanPlacesPath = (reading: string, days: number) =>
  `/api/v1/readings/law-scan/places?${new URLSearchParams({ scan: reading.replace(/^law_scan_/, ''), days: String(days) })}`

/** One answer of the route, checked: a place lacking its file or line is left out, never guessed. */
export function scanPlacesOneOf(body: unknown): ScanPlacesOne {
  if (!isObj(body) || !Array.isArray(body.places)) return { ok: false, why: 'unexpected answer' }
  if (typeof body.status === 'string' && body.status !== 'ok') return { ok: false, why: `${body.status}${typeof body.note === 'string' ? `: ${body.note}` : ''}` }
  const places = body.places.filter(isObj).flatMap((p): ScanPlace[] =>
    typeof p.file === 'string' && p.file && typeof p.line === 'number'
      ? [{ repo: String(p.repo ?? ''), file: p.file, line: p.line, target: String(p.target ?? ''), owner: String(p.owner ?? 'unknown'), ...(typeof p.commit === 'string' && p.commit ? { commit: p.commit } : {}) }]
      : [])
  const repos = Array.isArray(body.repos) ? body.repos.filter(isObj) : []
  return { ok: true, places, count: repos.reduce((n, r) => n + (typeof r.count === 'number' ? r.count : 0), 0), truncated: repos.some(r => r.truncated === true) }
}

/** Every scan's places, each read on its own so one that fails is that scan's reason and the others still show. */
export async function readScanPlaces(readings: readonly string[], days: number, get: (path: string) => Promise<unknown>): Promise<ScanPlaces> {
  const out: ScanPlaces = {}
  await Promise.all(readings.map(async r => {
    try {
      out[r] = scanPlacesOneOf(await get(scanPlacesPath(r, days)))
    } catch (e) {
      out[r] = { ok: false, why: e instanceof Error ? e.message : String(e) }
    }
  }))
  return out
}

/** A place as the page writes it: repo/file:line. */
export const placeText = (p: ScanPlace) => `${p.repo ? `${p.repo}/` : ''}${p.file}:${p.line}`

/** A place as a card row writes it: file:line first, then its folder, so a narrow cell that cuts from the end keeps
 *  which file and which line (at 390 the whole path cut to "bifrost-platform/…", 12-08). */
export const placeCellText = (p: ScanPlace) => {
  const path = `${p.repo ? `${p.repo}/` : ''}${p.file}`
  const cut = path.lastIndexOf('/')
  return cut < 0 ? `${path}:${p.line}` : `${path.slice(cut + 1)}:${p.line} · ${path.slice(0, cut)}`
}
