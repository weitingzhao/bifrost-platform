import type { Data, Read } from 'bifrost-sdk/agents'
import type { Book, Part } from './askedBook'
import { UI_BLOCKS } from './blockRegistry'
import type { ReadDef } from './briefReadList'
import { addressOfRead } from './engineReads'
import { blocksOf, touchedBy } from './plugged'
import { type CardRead, DEBT_READ, LINES_READ, MAP_READ, NODES_READ, VERDICTS_READ, lineRead, readsOf } from './scopeReads'

/*
 * What each widget stands on (bifrost-sdk sources.ts), from what was asked (askedBook.ts): its block's own reads, and of
 * those every widget shares the ones its module looked at.
 */

const namesIn = (path: string): string[] => (path.startsWith(`${READOUT}?`) ? new URLSearchParams(path.slice(READOUT.length)).get('name')?.split(',').filter(Boolean) ?? [] : [])
const READOUT = '/api/v1/readings/evaluation'
/** What the reads every widget shares are called where a module looks at them. */
const SHARED = (going: readonly string[]): Record<string, ReadDef<never>[]> => {
  const lines = going.map(lineRead)
  return { lines: [LINES_READ], debt: [DEBT_READ], map: [MAP_READ], people: [MAP_READ], verdicts: [VERDICTS_READ], nodes: [NODES_READ], rounds: lines, titles: lines } as unknown as Record<string, ReadDef<never>[]>
}

/** Each widget's own, by its id. cards: how the blocks were read, each with the others of its domain; going: the lines
 *  whose ledgers were read; formed: the widgets put in by a call, each with its reading, and the read they came by.
 *  sourced: what the Lobby's server read of the sources put in here, by reading; asked there, made of what it says. */
export function askedIn(book: Book, { cards, going, formed, readout, sourced }: { cards: readonly CardRead[]; going: readonly string[]; formed: readonly { id: string; reading: string }[]; readout?: Parameters<typeof addressOfRead>[0]; sourced?: { path: string; read: Readonly<Record<string, Read>> } }): Data['asked'] {
  const parts = (read: string): Part[] => { const ps = book.of(read); return ps.length ? ps : [{ as: read } as Part] }
  return id => {
    const form = formed.find(f => f.id === id), mine = form && sourced?.read[form.reading]
    if (form && mine) {
      const when = mine.asked ? { at: mine.asked.at, took: mine.asked.took } : {}
      // What the number is made of is asked as it is, and not as the number is: its answer is its own (sdk-audit m_01M9J9928G, 4).
      return [{ as: sourced!.path, of: [`number:${form.reading}`], ...when, ...(mine.ok ? {} : { why: mine.why }) },
        ...(mine.of?.from ?? []).map(x => ({ as: mine.of?.as ?? x.slice(x.indexOf(':') + 1), of: [x], for: form.reading, ...(mine.ok ? when : {}) }))]
    }
    if (form && readout) return parts(addressOfRead(readout)).map(p => ({ ...p, of: [`number:${form.reading}`, `interface:GET ${p.as}`] }))
    const block = UI_BLOCKS.find(b => b.id === id)
    if (!block) return undefined
    const own = blocksOf(id).flatMap(b => {
      const read = cards.find(c => c.ids.includes(b)), among = new Map(read ? readsOf(read.address).map(r => [r.key as string, r]) : [])
      return readsOf(`#brief?b=${b}@s`).filter(r => !r.unavailable).flatMap(r => {
        const names = namesIn(addressOfRead(r))
        return parts(addressOfRead(among.get(r.key as string) ?? r)).flatMap(p => {
          const of = namesIn(p.as).filter(n => names.includes(n))
          return names.length && !of.length ? [] : [{ ...p, of: [`interface:GET ${p.as}`, ...of.map(n => `number:${n}`)] }]
        })
      })
    })
    const shared = SHARED(going), more = [...new Set([...touchedBy(id)].flatMap(k => shared[k] ?? []))].flatMap(r => {
      const names = namesIn(addressOfRead(r))
      return parts(addressOfRead(r)).map(p => ({ ...p, of: [`interface:GET ${p.as}`, ...namesIn(p.as).filter(n => names.includes(n)).map(n => `number:${n}`)] }))
    })
    const all = [...own, ...more]
    // One that says it reads something and was seen to ask nothing was not read here: what it asks is not known.
    if (!all.length && block.reads?.length) return undefined
    return all.filter((a, i) => all.findIndex(x => x.as === a.as) === i)
  }
}
