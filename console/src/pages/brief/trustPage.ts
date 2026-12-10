import { CLASS_BY_ID, CLASS_IDS, type BandKind } from './blockRegistry'
import type { Scope } from './scope'
import { countOf, totalOf } from './scopeClasses'
import { DOMAINS } from './scopeDomains'
import { type Widgets, numberOf } from './scopeWidgets'
import type { Widget } from './widgets/widget'

/* The trust of a page (trust.ts): the mean of its widgets', and whether the frame's own sums agree. */

const mean = (ws: readonly Widget[]) => (ws.length ? Math.floor(ws.reduce((n, w) => n + (w.trust?.score ?? 0), 0) / ws.length) : 0)
/** What no widget can see: a class whose parts do not come to its whole, a share that is not its own fraction. */
export function frameFaults(all: Widgets): string[] {
  const out: string[] = []
  for (const k of CLASS_IDS) {
    const { whole, parts } = all[k]
    const sum = (ws: readonly Widget[]) => ws.reduce((a, w) => { const c = countOf(w); return c ? { n: a.n + c.n, of: a.of + (c.of ?? 0) } : a }, { n: 0, of: 0 })
    const stray = parts.filter(w => w.domain == null || !DOMAINS.some(d => d.id === w.domain))
    const rows = [...DOMAINS.flatMap(d => numberOf(all, k, d.id).ws), ...stray], a = sum(whole), b = sum(rows)
    if (k !== 'health' && (a.n !== b.n || a.of !== b.of)) out.push(`${CLASS_BY_ID[k].name}: the domains come to ${b.n}${b.of ? ` of ${b.of}` : ''}, the whole says ${a.n}${a.of ? ` of ${a.of}` : ''}`)
    for (const w of whole) if (w.met != null && w.share && totalOf(k, [w])?.text !== String(Math.floor((w.share.good / w.share.of) * 100 + 1e-9))) out.push(`${w.name}: ${totalOf(k, [w])?.text}% is not ${w.share.good} of ${w.share.of}`)
  }
  return out
}

export type PageTrust = { score: number; n: number; whole: number; wrong: number; faults: string[]; by: { kind: BandKind; name: string; n: number; score: number }[] }
/** The trust of the widgets in view, and each class's; null: none is in view. */
export function trustIn(all: Widgets, { kind, dom, every, only }: Scope): PageTrust | null {
  const of = (k: BandKind) => numberOf(all, k, dom, only).ws
  const ws = (every ? CLASS_IDS : [kind]).flatMap(k => of(k))
  if (!ws.length) return null
  return { score: mean(ws), n: ws.length, whole: ws.filter(w => w.trust?.score === 100).length, wrong: ws.filter(w => w.trust?.wrong).length, faults: frameFaults(all), by: CLASS_IDS.map(k => { const own = numberOf(all, k, dom).ws; return { kind: k, name: CLASS_BY_ID[k].name, n: own.length, score: mean(own) } }) }
}
export const trustText = (t: PageTrust): string => (t.faults.length ? 'Wrong' : `${t.score}%`)
