/*
 * The block registry (lobby/ui-blocks.json, ZONE-2 s2): every block and product the Console draws, one entry each.
 * The page takes a section's name and what it answers from here; the skill catalog and the block scanner
 * (scripts/ui-blocks/scan.py) read the same file.
 *
 * A module that draws blocks says which with one top-level call of defineBlocks, its arguments the literal ids
 * (kebab-case, unique across blocks and products: ci-worse, plan-items, services-reach, scene-city): the
 * scanner reads those literal ids statically and counts the ones the registry lacks. A component that draws no
 * registered block declares nothing.
 */

import REGISTRY from '../../../ui-blocks.json'
import { CLASS_IDS, type BandKind } from 'bifrost-sdk/agents'

export type RegisteredBlock = {
  id: string
  product: string
  kind: 'block' | 'scene'
  /** The kind of question it answers; every block says one. Without it the block still draws, listed as unclassed. */
  class?: BandKind
  /** The widget families it can be drawn in, S always (bifrost-ui docs/VISUAL-LANGUAGE.md, Widgets). */
  families: WidgetFamily[]
  name: string
  /** The ids it answered to before: an address that says one still opens it. */
  was?: string[]
  /** The Summary tab's short name, 14 characters at most, when the name is longer (BRIEF-SPEC 5e); the line writes it. */
  tab?: string
  /** It works its own summary out (its module's card: true), not the frame's default S face (BRIEF-SPEC 3b, 5k).
   *  Written from the code: WRITE_READS=1 npx vitest run src/pages/brief/__tests__/registryOwnCard.test.ts. */
  own_card?: boolean
  answers: string
  ask: string[]
  ask_source: string
  url: string
  /** The domain id (config/domain-ownership.json) the block belongs to; line is the seat that keeps its words. */
  owner: string
  line: string
  reads: string[]
  params?: Record<string, string | number>
  /** The ways besides a table it can be drawn (view=); none when only a table. */
  views?: string[]
  /** The data layer it draws, <scheme>.<layer> (the schemes in LAYERS); within is the block it sits in, null at the product's top. */
  shows?: string
  within?: string | null
  confused_with?: Record<string, string>
  /** The domain it is counted in (scopeDomains), when that is not the one its line works in; null: none: it
   *  stands in the lobby alone, or its module says the domain of each of its rows. */
  home?: string | null
  /** The widgets it adds up: it stands beside them and is not counted. */
  sum_of?: string[]
  /** Why its class does not count it, in a sentence (the SDK's Plug.not_counted). */
  not_counted?: string
  /** Why it is no widget, when it has a class and is none, or has no class at all. */
  no_widget?: string
  /** Why no summary shows it, when none does and none should (BRIEF-SPEC S8): the scan then does not count it as a gap. */
  no_summary?: string
  /** Its summary form (the card): what its one number, sentence, state and exceptions are, and the reads they come
   *  from; size is the card it asks for with nothing to watch. Absent: the block has no summary form yet. */
  summary?: BlockSummary
  /** Which of its reads its number comes from, where some are of whole days that have ended and some of now. */
  number_read?: string
  /** How many minutes old its reading may be and still be called read lately; left out, the frame's own (trust.ts). */
  fresh_min?: number
  /** The page of another application that goes with it, <connection>/<page>; which it is and where, the connection says. */
  goes_with?: string
}

export type WidgetFamily = 'S' | 'M' | 'L' | 'XL'
export const WIDGET_FAMILIES: readonly WidgetFamily[] = ['S', 'M', 'L', 'XL']

export type BlockSummary = { main: string; say: string; state: string; exceptions: string; reads: string[]; chart: string; size: 'hero' | 'list' | 'm' | 's'; /** What the block is to reach, in one sentence a person can judge (BRIEF-SPEC 5q); its card's gauge says how far it is. Absent: the block only shows, and its summary names it as having no goal. */ goal?: string; /** Who agreed that it is what the block is for, and where: a seat and its letter. */ goal_by?: string; /** The block whose count this one's is already part of (another cut of the same places): the summary names it and does not count it twice. */ counted_in?: string; }

/** Each block's goal in words, where it has one (BRIEF-SPEC 5q). */
export const BLOCK_GOAL: ReadonlyMap<string, string> = new Map((REGISTRY.blocks as { id: string; summary?: { goal?: string } }[]).flatMap(b => (b.summary?.goal ? [[b.id, b.summary.goal] as const] : [])))

/** The groups of the summaries, in the order they are listed (Brief spec S6; headWhere.summariesFor). */
export const PRESET_GROUPS = ['whole', 'domain', 'interface', 'cross'] as const
export type PresetGroup = (typeof PRESET_GROUPS)[number]

export type RegisteredProduct = { id: string; name: string; answers: string; ask: string[]; ask_source: string; url: string; owner: string; line: string; blocks: string[] }

/** A preset: a named run of blocks in their summary form, opened by preset=<id> (#brief?preset=plan&line=<line>). An
 *  agent may put its own run together the same way with b=<block>@s,…. */
export type RegisteredPreset = { id: string; /** Ids it had before, still opened (preset=sdk is now plugin). */ was?: string[]; name: string; answers: string; url: string; owner: string; line: string; blocks: string[]; /** What its theme is to reach, one sentence (BRIEF-SPEC 5q): the page opens with it and with how far its blocks are. */ goal?: string; /** Its group (Brief spec S6): one business domain's page, an interface line's, a cross-cutting one, or the whole project's. */ group: PresetGroup; /** The questions the preset page answers, when they are not each block's first (headParts.presetAsk). */ ask?: string[]; /** The line the preset reports on, when it is one line's report (ci: the CI line, whose standards hold the targets). */ about_line?: string; serves?: Serves; /** S: its blocks with no summary of their own are drawn in the frame's default S face (preset=architecture). */ plain?: 'S'; /** Its layout is its line's own (the Board): drawn by class only when the address names a lead. */ own_layout?: boolean }
/** A block's class, the kind of question it answers: which five, and how each counts, are the SDK's (classes.ts); their
 *  words are ui-blocks.json's, handed to it once (plugged.ts HOST_OF; sdk-audit audit-1211 3c). */
export { CLASS_IDS, type BandKind }
/** One class: what it asks, the words a question of it is heard in (scripts/ui-blocks/ask.py, the one place that
 *  matches them), the blocks that stand in on a page with none of its own, and what the lobby has beside the pages'. */
export type BlockClass = { id: BandKind; name: string; asks: string; heard: string[]; stand_in: string[]; lobby?: string[] }

/** What an agent is given to reach a page and answer with it, kept with the page so its use and its gaps are read in one
 *  place: the skills that send an agent here, the MCP tools that fetch it, the hooks that point at it, and the hint kinds
 *  those hooks record (GET /api/v1/bus/guard-hints), each with the words the head says for it. */
export type Serves = { skills: string[]; tools: string[]; hooks: string[]; hints?: Record<string, string>; outcome?: ServesOutcome }

/** Whether the pairing worked, from two hint kinds its hook records: the turns that did what the page is for (met) and
 *  the ones that did not (missed); the head says met of both. */
export type ServesOutcome = { label: string; met: string; missed: string }

/** Each scheme's layers, every layer's parent (null at the top): ledger is line > goal > round > item > task, standard under goal. */
export type LayerScheme = { source: string; parents: Record<string, string | null> }

export const UI_BLOCKS = REGISTRY.blocks as RegisteredBlock[]
/** A block's name by its id, as the registry has it. */
/** A block's id now, by one it had before. */
export const NOW_ID: ReadonlyMap<string, string> = new Map(UI_BLOCKS.flatMap(b => (b.was ?? []).map(x => [x, b.id] as const)))
export const BLOCK_NAME: ReadonlyMap<string, string> = new Map(UI_BLOCKS.map(b => [b.id, b.name]))
export const LAYERS = REGISTRY.layers as Record<string, LayerScheme>
export const UI_PRODUCTS = REGISTRY.products as RegisteredProduct[]
/** The GET routes a line looked at and will not draw, each with why (the scan leaves them out of its gaps). */
export const ROUTES_NO_BLOCK = REGISTRY.routes_no_block as { route: string; line: string; why: string; /** A Console page draws it whole, so a person sees it and an agent does not: it still counts as out of an agent's reach. */ page_only?: boolean }[]
export const UI_PRESETS = ((REGISTRY as { presets?: RegisteredPreset[] }).presets ?? []) as RegisteredPreset[]
/** The domains in the order the pages list them: an id, a name, the seats that work on it, the map's domains whose debts are its own, its page. */
export const REGISTERED_DOMAINS = REGISTRY.domains as { id: string; name: string; seats: string[]; map?: string[]; preset?: string; cards?: boolean }[]
export const CLASSES = REGISTRY.classes as BlockClass[]
export const CLASS_BY_ID = Object.fromEntries(CLASSES.map(c => [c.id, c])) as Record<BandKind, BlockClass>
/** Each block's class: the mark its card carries on every page, and the place it takes on one. */
export const KIND_OF: ReadonlyMap<string, BandKind> = new Map(UI_BLOCKS.flatMap(b => (b.class && (CLASS_IDS as readonly string[]).includes(b.class) ? [[b.id, b.class] as const] : [])))
/** The blocks that say no class yet: a page names them apart, never puts them in one. */
export const UNCLASSED: readonly string[] = UI_BLOCKS.filter(b => !KIND_OF.has(b.id)).map(b => b.id)

/** A page's blocks by class, in the classes' order, each class's in the page's order. A page's conclusion is its
 *  opening when the page has a goal, so it stands in no class there (the Board's stands in Build on another page). */
export function byClass(ids: readonly string[], preset?: Pick<RegisteredPreset, 'id' | 'goal'> | null): { kind: BandKind; blocks: string[] }[] {
  const opens = (id: string) => preset?.goal != null && id === ids.find(x => x.endsWith('-conclusion') && x !== 'plan-conclusion')
  return CLASS_IDS.flatMap(kind => {
    const blocks = ids.filter(id => KIND_OF.get(id) === kind && !opens(id))
    return blocks.length ? [{ kind, blocks }] : []
  })
}

/** The line a page is about: the one it names, else the one its address does; null on a page over every line. */
export function pageLine(p: Pick<RegisteredPreset, 'about_line' | 'url'>): string | null {
  const at = new URLSearchParams(p.url.split('?')[1] ?? '').get('line')
  return p.about_line ?? (at && !at.startsWith('<') ? at : null)
}

/** A preset's address: a page any line has opens at the line given, else at the preset's own. */
export const presetAddress = (p: Pick<RegisteredPreset, 'url' | 'line'>, line: string | null): string => p.url.replace('<line>', encodeURIComponent(line ?? p.line))

/** The registered ids a module draws. Returns them as given; it exists so the scanner can find them. */
export function defineBlocks<T extends string>(...ids: T[]): readonly T[] {
  return ids
}

/** The value an address uses for a block of a product: part= for a section, b= for a brief block. */
function addressValue(b: RegisteredBlock): string {
  const q = new URLSearchParams(b.url.split('?')[1] ?? '')
  return q.get('part') ?? q.get('b') ?? b.id
}

/** Each section of a product, by its address value, with its name and what it answers. */
export function sectionInfo<S extends string>(product: string, sections: readonly S[]): Record<S, { name: string; answers: string }> {
  const of = new Map(UI_BLOCKS.filter(b => b.product === product).map(b => [addressValue(b), b]))
  return Object.fromEntries(sections.map(s => {
    const b = of.get(s)
    return [s, b ? { name: b.name, answers: b.answers } : { name: s, answers: '' }]
  })) as Record<S, { name: string; answers: string }>
}
