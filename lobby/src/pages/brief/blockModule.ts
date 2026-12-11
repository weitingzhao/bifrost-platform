import type { Block, BriefSources } from './briefCells'
import type { BriefSpec } from './briefSpec'
import type { BlockSource } from './blockSource'

/*
 * One block file's face to the framework (Brief spec 3b): the ids it draws, the readings each reads, how one is built,
 * and whether its blocks work their own summary form (card) out. The framework (blockModules.ts) only walks a table of
 * these; it knows no block by name.
 */
export type BlockModule<I extends string = string, C extends boolean = boolean> = {
  ids: readonly I[]
  /** The evaluation reading names each block reads, in one read for the whole recipe (READINGS_FOR). */
  readings: Readonly<Record<I, readonly string[]>>
  build: (id: I, spec: BriefSpec, src: BriefSources) => Block
  /** true: each of its blocks carries its own card (b=<id>@s); false: a table only, or drawn in the default S face. */
  card: C
  /** What its blocks read besides the evaluation readings, each defined here once (blockSource.ts): the framework
   *  reads it whenever a page asks one of the blocks that need it. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sources?: readonly BlockSource<any>[]
}

/** A module as written, its ids and card kept literal so the table's types come from it. */
export const blockModule = <I extends string, const C extends boolean>(m: BlockModule<NoInfer<I>, C> & { ids: readonly I[] }): BlockModule<I, C> => m

/** Every reading list empty: a module whose blocks read no evaluation reading. */
export const noReadings = <I extends string>(ids: readonly I[]): Record<I, readonly string[]> => Object.fromEntries(ids.map(i => [i, []])) as unknown as Record<I, readonly string[]>
