import { readScope } from '../agentText'
import { CLASS_IDS } from '../blockRegistry'
import type { PlatformGet } from '../briefText'
import { scopeOf } from '../../../sdk/scope'
import type { Widgets } from '../../../sdk/scopeWidgets'
import { type Widget, pct } from '../../../sdk/widget'
import type { CheckRow } from './checks'
import type { Pair, Way } from './way'
import { WAYS } from './ways'

/*
 * Whether every widget shows the number its source gives. It reads the Lobby as get_brief does, works each widget's
 * number out again the second way (ways.ts, which knows no widget's code) from reads of the same moment, and compares.
 * A way is trusted only while it can tell: each run hands it the widget's own words with every number in them changed,
 * and one that still agrees is no check. Whatever differs is read again before it is called wrong, so a number that
 * moved between two reads is not. The CronJob lobby-check runs it by the hour (console/scripts/lobby-check.ts).
 */

/** What a widget says, number first. */
export const lineOf = (w: Pick<Widget, 'value' | 'unit' | 'say'>): string => `${[w.value, w.unit].filter(Boolean).join(' ')}. ${w.say}`
/** The same words with every number in them another one. */
export const spoiledLine = (line: string): string => line.replace(/\d+/g, n => String(Number(n) + 1))

const same = (p: Pair) => String(p.said) === String(p.source)
const both = (ps: readonly Pair[]) => ps.filter(p => p.said != null && p.source != null)
/** One widget against its way: whether they agree, the pairs compared, or why they could not be. */
export function compare(line: string, way: Way, bodies: readonly unknown[], now: number, w?: Pick<Widget, 'value' | 'unit' | 'share' | 'rows'>): { agrees: boolean | null; say: string } {
  let pairs: Pair[], spoiled: Pair[]
  try { pairs = way.pairs(bodies, line, now, w); spoiled = way.pairs(bodies, spoiledLine(line), now) } catch (e) { return { agrees: null, say: `its check failed: ${e instanceof Error ? e.message : String(e)}` } }
  const told = both(pairs), off = [...told, ...(w ? ownPairs(w) : [])].filter(p => !same(p))
  if (off.length) return { agrees: false, say: off.map(p => `${p.what}: ${p.said} here, ${p.source} at its source`).join('; ') }
  if (!told.length) { const p = pairs[0]; return { agrees: null, say: !p ? 'nothing to compare' : p.source == null ? `${p.what}: its source did not say` : `${p.what}: the widget does not say it` } }
  // A number the widget says and its source did not is not known to be right, whatever else agrees.
  const unsaid = pairs.filter(p => p.said != null && p.source == null)
  if (unsaid.length) return { agrees: null, say: `${unsaid.map(p => p.what).join(', ')}: its source did not say` }
  // A pair nothing is wrong with whatever the widget says would pass a wrong number too.
  if (both(spoiled).every(same)) return { agrees: null, say: 'its check cannot tell a wrong number' }
  return { agrees: true, say: told.map(p => `${p.what} ${p.said}`).join(', ') }
}

/** What a widget says twice must be the same both times: its percent is its share's, and the share it counts by is the one it shows. */
function ownPairs(w: Pick<Widget, 'value' | 'unit' | 'share'>): Pair[] {
  const m = /^([\d,]+) ?(?:of|\/) ?([\d,]+)/.exec(w.unit), shown = m ? { good: +m[1]!.replace(/,/g, ''), of: +m[2]!.replace(/,/g, '') } : w.share
  return [
    ...(/^\d+%$/.test(w.value) && shown?.of ? [{ what: 'its percent', said: w.value, source: pct(shown.good, shown.of) }] : []),
    ...(m && w.share ? [{ what: 'its share', said: `${shown!.good} of ${shown!.of}`, source: `${w.share.good} of ${w.share.of}` }] : []),
  ]
}

const clip = (s: string) => { const t = s.replace(/\p{Cc}+/gu, ' ').trim(); return t.length > 120 ? `${t.slice(0, 119)}…` : t }
/** Every widget's answer, from one reading of the platform. spoil stands in for a widget that says another number (tests). */
export async function checkOnce(get: PlatformGet, now: number, ways: Readonly<Record<string, Way>> = WAYS, spoil: (w: Widget) => Widget = w => w, only?: ReadonlySet<string>): Promise<CheckRow[]> {
  const asked = new Map<string, Promise<unknown>>()
  // A read the widget and its way share is asked once: they speak of the same moment.
  const once: PlatformGet = (p, read) => { const was = asked.get(p); if (was) return was; const r = get(p, read); asked.set(p, r); return r }
  const { all } = await readScope(scopeOf('#brief?lead=all')!, once, now)
  return Promise.all(widgetsIn(all).filter(w => !only || only.has(w.id)).map(async (w): Promise<CheckRow> => {
    const way = ways[w.id], id = { id: w.id, ...(w.share && w.share.of > 0 && w.share.good >= 0 ? { good: w.share.good, of: w.share.of } : {}) }
    if (w.value === '–' || w.value === 'not measured') {
      if (!way?.none) return { id: w.id, agrees: null, say: 'not read' }
      try { const none = way.none(await Promise.all(way.reads.map(p => once(p)))); return { id: w.id, agrees: none, say: none ? 'no number yet, here nor at its source' : 'no number here, and its source has one' } }
      catch (e) { return { id: w.id, agrees: null, say: clip(`its source could not be read: ${e instanceof Error ? e.message : String(e)}`) } }
    }
    if (!way) return { ...id, agrees: null, say: 'no second way to its number yet' }
    try { const said = spoil(w), c = compare(lineOf(said), way, await Promise.all(way.reads.map(p => once(p))), now, said); return { ...id, agrees: c.agrees, say: clip(c.say) } }
    catch (e) { return { ...id, agrees: null, say: clip(`its source could not be read: ${e instanceof Error ? e.message : String(e)}`) } }
  }))
}
export const widgetsIn = (all: Widgets): Widget[] => CLASS_IDS.flatMap(k => all[k].whole)

/** Every widget's answer; what differs is read again, pause between, and is wrong only when it differs every time. */
export async function checkSources(get: PlatformGet, clock: () => number, pause: () => Promise<void>, again = 2): Promise<CheckRow[]> {
  let rows = await checkOnce(get, clock())
  for (let i = 0; i < again; i++) {
    const off = new Set(rows.flatMap(r => (r.agrees === false ? [r.id] : [])))
    if (!off.size) break
    await pause()
    const now = new Map((await checkOnce(get, clock(), WAYS, w => w, off)).map(r => [r.id, r]))
    rows = rows.map(r => now.get(r.id) ?? r)
  }
  return rows
}
