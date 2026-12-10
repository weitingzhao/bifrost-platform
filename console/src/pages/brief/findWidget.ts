import { CLASS_BY_ID, type RegisteredBlock } from './blockRegistry'

/*
 * Finding a widget by its name or by the words one would ask in (BRIEF-SPEC 5r): the registry's ask and answers,
 * Chinese or English, its class and its domain. Pure, so the same words find the same widgets wherever they are typed.
 */

/** The characters a Chinese question is put together with; they say nothing of what it asks about. */
const COMMON = /[的了得吗呢啊吧是么怎样什多少几个我你他这那]/g
/** What was typed, in the pieces a sentence is matched by: words of letters, and each pair of neighbouring characters of Chinese. */
export function piecesOf(words: string): string[] {
  const t = words.toLowerCase()
  const pairs = (t.replace(COMMON, ' ').match(/[㐀-鿿]+/g) ?? []).flatMap(run => (run.length < 2 ? [run] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2))))
  return [...new Set([...(t.match(/[a-z0-9]{2,}/g) ?? []), ...pairs])]
}

/** Whether the text says it: a short word of letters (ci, go, pr) as a word of its own, anything else anywhere. */
const says = (text: string, p: string) => (/^[a-z0-9]{1,3}$/.test(p) ? new RegExp(`(^|[^a-z0-9])${p}([^a-z0-9]|$)`).test(text) : text.includes(p))

/** How well a block answers what was typed, 0 when it does not: its name, then a question it is asked by, then anything
 *  it says of itself, then most of the words. domain: its domain's name. */
export function matchOf(b: Pick<RegisteredBlock, 'id' | 'name' | 'ask' | 'answers' | 'class'>, words: string, domain = ''): number {
  const t = words.trim().toLowerCase()
  if (!t) return 1
  const name = b.name.toLowerCase(), asks = b.ask.map(a => a.toLowerCase())
  if (name.startsWith(t)) return 6
  if (says(name, t) || says(b.id, t)) return 5
  if (asks.some(a => says(a, t) || (a.length > 3 && t.includes(a)))) return 4
  const c = b.class ? CLASS_BY_ID[b.class] : undefined
  const hay = [name, b.id, ...asks, b.answers, c?.name ?? '', domain].join(' ').toLowerCase()
  if (says(hay, t)) return 3
  const pieces = piecesOf(t), hit = pieces.filter(p => says(hay, p)).length
  return pieces.length && hit / pieces.length >= 0.5 ? 1 + hit / pieces.length + (pieces.some(p => says(name, p)) ? 0.5 : 0) : 0
}

/** The blocks that answer the words, the best of them, class by class: the class with the best one first. near: of two
 *  alike, the lower comes first (what is on the page, before what could be added). */
export function findIn<B extends Pick<RegisteredBlock, 'id' | 'name' | 'ask' | 'answers' | 'class'>>(blocks: readonly B[], words: string, kinds: readonly string[], domainOf: (b: B) => string = () => '', most = 24, near: (b: B) => number = () => 0): B[] {
  const all = blocks.map((b, i) => ({ b, i, m: matchOf(b, words, domainOf(b)) })).filter(x => x.m > 0).sort((x, y) => y.m - x.m || near(x.b) - near(y.b) || x.i - y.i)
  // Beside the ones that say all of it, the ones that only share a word or two are in the way.
  const top = all[0]?.m ?? 0, least = top >= 3 ? 2 : top - (top > 2 ? 0.5 : 0.25)
  const found = all.filter(x => x.m >= least).slice(0, most)
  const place = new Map(found.map(x => x.b.class ?? '').reverse().map((k, i, a) => [k, a.length - i]))
  const order = (k: string) => (words.trim() ? place.get(k)! : kinds.indexOf(k))
  return found.map((x, i) => ({ ...x, at: i })).sort((x, y) => order(x.b.class ?? '') - order(y.b.class ?? '') || x.at - y.at).map(x => x.b)
}
