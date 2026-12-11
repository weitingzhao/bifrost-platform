import { type Block, type BriefSources, type Cell, type Evaluation, NOT_MEASURED, NOT_READ_HERE, plainReason } from './briefCells'
import type { BriefSpec } from './briefSpec'
import { drawn } from './briefViews'
import { conclusionLine } from './conclusionFormat'
import { serviceCard } from './stationBlocks'
import { shortPipeline } from './ciGlance'
import { type BlockId, READINGS_FOR, buildBlock } from './blockModules'

export * from './briefCells'
export { READINGS_FOR } from './blockModules'

/*
 * The brief's blocks, built from what the system answered: each block file's module builds its blocks (blockModules.ts),
 * and this file adds what every block carries (notes, definitions, the line's note) and the agent's text face. A read
 * that failed is that block's reason; a reading the readout has no value for says "not measured" (LAW-8).
 */

/** The reading names a recipe needs, in one read. */
export function readingNames(blocks: readonly BlockId[]): string[] {
  const out: string[] = []
  for (const b of blocks) for (const n of READINGS_FOR[b]) if (!out.includes(n)) out.push(n)
  return out
}

export { shortPipeline, stepName } from './ciGlance'

/** The longest second line of a cell the text face keeps beside its value. */
const SUB_IN_TEXT = 24

/** The short name of the chosen pipeline as the readings name it, or null when no reading has it (never the address's text). */
export function knownPipeline(ev: Evaluation | undefined, pipeline: string | null): string | null {
  if (!ev || pipeline == null) return null
  for (const r of ev.readings ?? []) {
    for (const l of [r.labels?.pipeline, r.labels?.run_prefix]) if (l && shortPipeline(l) === pipeline) return shortPipeline(l)
  }
  return null
}

function withNotes(b: Block): Block {
  // One line per reason, naming every row it applies to.
  const why = new Map<string, string[]>()
  for (const row of b.rows)
    for (const c of row)
      // A CI "–" says why only on hover; a phone has no hover, so its reason is a note too (design review 2026-12-04).
      if (c.title && (c.text === NOT_MEASURED || c.text === NOT_READ_HERE || c.text.startsWith('too few') || (c.text === '–' && b.id.startsWith('ci-')))) {
        const names = why.get(c.title) ?? []
        if (!names.includes(row[0].text)) names.push(row[0].text)
        why.set(c.title, names)
      }
  const details: string[] = [...(b.details ?? [])]
  const lines = new Map<string, string[]>()
  for (const [title, names] of why) {
    const { text, raw } = plainReason(title)
    if (raw && !details.includes(raw)) details.push(raw)
    lines.set(text, [...new Set([...(lines.get(text) ?? []), ...names])])
  }
  const notes = [...(b.notes ?? []), ...[...lines].map(([text, names]) => `${names.join(', ')}: ${text}`)]
  return { ...b, ...(notes.length ? { notes } : {}), ...(details.length ? { details } : {}) }
}

/** The blocks a recipe asks for, in its order. A failed evaluation read empties the CI blocks with its reason. */
export function buildBlocks(spec: BriefSpec, src: BriefSources, pending?: ReadonlyMap<string, string>): Block[] {
  return spec.blocks.map(id => {
    const b = withLineNote(drawn(withDefinitions(withNotes(buildWatching(id, spec, src, pending)), src), spec, src), src)
    // A services block the address asks for as a card (the station's page) works its card out from the table built.
    if (!b.card && spec.cards?.includes(id as never)) {
      const card = serviceCard(b, spec, src)
      if (card) return { ...b, card }
    }
    return b
  })
}

/** A block built while some reads are still out (BRIEF-SPEC 5j): the sources it touched are watched, and when one of
 *  them is not answered yet the block says what it waits for (reading) and is drawn as still reading. Every block
 *  waits only for its own reads; the framework knows them by watching, so no block lists them. */
function buildWatching(id: BlockId, spec: BriefSpec, src: BriefSources, pending?: ReadonlyMap<string, string>): Block {
  if (!pending?.size) return buildBlock(id, spec, src)
  const touched = new Set<string>()
  const watched = new Proxy(src, { get: (t, k, r) => { if (typeof k === 'string') touched.add(k); return Reflect.get(t, k, r) } })
  const b = buildBlock(id, spec, watched)
  const reading = [...touched].flatMap(k => (pending.has(k) ? [pending.get(k)!] : []))
  return reading.length ? { ...b, reading } : b
}

/** A conclusion's card carries its line's newest note when one was found; none found adds nothing (the card's own
 *  words stand alone, and the note is the line's, not the system's). */
export function withLineNote(b: Block, src: Pick<BriefSources, 'conclusionNotes'>): Block {
  const line = conclusionLine(b.id)
  const n = line ? src.conclusionNotes?.get(line) : undefined
  if (!b.card || !n || 'missing' in n) return b
  return { ...b, card: { ...b.card, lineNote: { text: n.text, by: n.seat ?? n.by, at: n.at } } }
}

/** The definition version of each reading a block shows, after its source ("definitions: ci_failures v3"), so a reader
 *  can tell when a number changed because its rule did (step 2, 2026-12-04). Only the readings the readout answered. */
export function withDefinitions(b: Block, src: BriefSources): Block {
  if (!src.evaluation.ok) return b
  const seen = new Map<string, string>()
  for (const r of src.evaluation.data.readings ?? [])
    if (READINGS_FOR[b.id].includes(r.name) && r.definition?.version && !seen.has(r.name)) seen.set(r.name, r.definition.version)
  if (seen.size === 0) return b
  const defs = `definitions: ${[...seen].map(([n, v]) => `${n} v${v}`).join(', ')}`
  return { ...b, source: `${b.source} · ${defs}` }
}


export const DIGEST_ROWS = 12

/** Compact rows: all plan rows, and a per-block limit elsewhere. */

/** Every row with everything its cells hold: each second line, and under the row what a person reads by hovering (a
 *  line of it the row already says, or a row above said, is not said again). The agent's whole page
 *  (whole=1): no screen to fit, so nothing is left for a click or a pointer to find. */
export function wholeRows(b: Pick<Block, 'rows' | 'columns'>): string[] {
  const said = new Set<string>()
  return b.rows.flatMap(row => {
    const line = row.map(c => (c.sub ? `${c.text} (${c.sub})` : c.text)).join(' | ')
    const hover = row.flatMap((c, i) => {
      const fresh = (c.title ?? '').split('\n').map(t => t.trim()).filter(t => t && !said.has(t) && !line.includes(t))
      fresh.forEach(t => said.add(t))
      return fresh.length ? [`    ${b.columns[i] ?? 'more'}: ${fresh.join('; ')}`] : []
    })
    return [line, ...hover]
  })
}

export function digestRows(b: Pick<Block, 'rows' | 'wholeInText' | 'nameSubInText'>, maxRows = DIGEST_ROWS): string[] {
  const out: string[] = []
  const whole = b.wholeInText === true
  // A value's short second line (the percentage under a count, a date) belongs to it, and so does what got worse
  // under a highlights place; a name's second line elsewhere (what a service is for) is the page's, not the digest's.
  // A row that is one cell across the table sums up what the others left out (the tools nobody called): kept, and whole.
  const across = (row: Cell[]) => row.length === 1 && (row[0]!.span ?? 1) > 1 && !row[0]!.head
  const cut = whole ? [] : b.rows.slice(maxRows), kept = cut.filter(across)
  for (const row of [...b.rows.slice(0, whole ? undefined : maxRows), ...kept])
    // A heading row's second line says what the rows under it are (an area's meaning and size): the agent needs it whole.
    out.push(row.map((c, i) => ((c.head || across(row)) && c.sub ? `${c.text} (${c.sub})` : c.sub && c.sub.length <= SUB_IN_TEXT && (i > 0 || b.nameSubInText) ? `${c.text} (${c.sub})` : c.text)).join(' | '))
  if (cut.length > kept.length) {
    const n = cut.length - kept.length
    out.push(`+${n} more row${n === 1 ? '' : 's'} (open the page for all)`)
  }
  return out
}

/**
 * The agent's face of the same blocks: compact text with the window said once at the top, each block's lead, its
 * columns once and its rows as "a | b | c" (the first DIGEST_ROWS, except a block that says wholeInText keeps every row),
 * then its notes. It is built from the very Block values the page draws, so both faces carry the same numbers; it
 * leaves out only what is there for a person's eye (hover text and the smaller second line).
 */
/** The address part a filter adds to the block (its href's query without b=), as " (line=0-2-catalog)"; empty for none. */
export function filterAsk(href: string): string {
  const q = new URLSearchParams(href.split('?')[1] ?? '')
  q.delete('b')
  const s = decodeURIComponent(q.toString())
  return s ? ` (${s})` : ''
}

/** A block's rules in the text face: one line saying how to read them, or each rule when the address asks (rules=1). */
export function rulesText(b: Pick<Block, 'id' | 'rules'>, whole: boolean): string[] {
  const n = b.rules?.length ?? 0
  if (n === 0) return []
  if (whole) return b.rules!.map(r => `rule: ${r}`)
  return [`rules: ${n} line${n === 1 ? '' : 's'}, read whole with #brief?b=${b.id}&rules=1 (get_brief rules=true)`]
}

const NUMBER = /\d[\d,.]*\d|\d/g
/** A path or an address in a rule (/api/v1/…, https://…): its digits name a place, not a reading (sdk-map-ui 12-08: the
 *  1 of /api/v1 matched a cell's 1). A ratio such as 3/5 is not one: a path starts with a letter after its slash. */
const PLACE = /(^|[\s(`'"])(?:https?:\/\/\S+|\/[A-Za-z]\S*)/g
/** The rules that carry a number the block also shows in a figure or a cell: a reading slipped into a definition. */
export function rulesWithReadings(b: Pick<Block, 'rules' | 'rows' | 'figures'>): string[] {
  const shown = new Set<string>()
  const add = (t: string | undefined) => { for (const m of (t ?? '').matchAll(NUMBER)) shown.add(m[0]) }
  for (const row of b.rows) for (const c of row) { add(c.text); add(c.sub) }
  for (const f of b.figures ?? []) add(f.value)
  return (b.rules ?? []).filter(r => [...r.replace(PLACE, '$1').matchAll(NUMBER)].some(m => shown.has(m[0])))
}

export function briefDigest(head: string, blocks: Block[], maxRows = DIGEST_ROWS, rules = false, deep = false): string {
  const out = [head]
  for (const b of blocks) {
    out.push('', `## ${b.title}`)
    if (b.lead) out.push(b.lead)
    // Figures one row per group, the group named first; filters as the address picks them (the on one in brackets).
    const groups = [...new Set((b.figures ?? []).map(f => f.group ?? ''))]
    for (const g of groups) out.push(`${g ? `${g}: ` : ''}${(b.figures ?? []).filter(f => (f.group ?? '') === g).map(f => `${f.label} ${f.value}${f.aside ? ` (${f.aside})` : ''}`).join(' · ')}`)
    // Each filter with the address part that picks it, so an agent can ask for that view itself (Owner 12-08: the text
    // face is a summary; the detail is one address away, and the agent has to be able to see which).
    if (b.filters?.length) out.push(`by: ${b.filters.map(f => `${f.on ? `[${f.label}]` : f.label}${f.on ? '' : filterAsk(f.href)}`).join(' · ')}`)
    if (b.rows.length === 0) out.push(b.empty ?? 'no rows')
    else {
      out.push(b.columns.join(' | '))
      out.push(...(deep ? wholeRows(b) : digestRows(b, maxRows)))
    }
    for (const n of b.notes ?? []) out.push(`note: ${n}`)
    out.push(...rulesText(b, rules))
    for (const d of b.details ?? []) out.push(`detail: ${d}`)
    out.push(`source: ${b.source}`)
  }
  return out.join('\n')
}
