import type { BriefSources, Read } from './briefCells'
import type { EngineRead, PageQuery, ReadDef } from './briefReadList'

/*
 * A source a block file declares for itself (Brief spec 3b, sdk-widget-shell/I36): what its blocks read besides the
 * evaluation readings, defined once next to the blocks. The framework appends every module's sources to the brief's
 * read list (briefReadList moduleSourceReads), so both faces read it, the page through useBriefSources and the text
 * face through readBriefSources, whenever a page asks one of the blocks in `for`. A new source touches no framework
 * file: not BriefSources, not briefPlan, not the read list, not the sources test.
 *
 * The answer sits in the sources under `src:<name>`; a block reads it with `.of(src)`, which says why when it was not
 * read, so a missing source is a reason on the block, never a 0.
 */

export type SourceKey = `src:${string}`

export type BlockSource<T = unknown> = ReadDef<T> & {
  /** Required: a view reads only through the engine (ZONE-2). Where no engine runs, or it does not serve this read,
   *  the page says "not served by the engine" and never reads the platform; `path` is the text face's (get_brief). */
  engine: EngineRead
  /** kebab-case, unique over every module (blockSources.test). */
  name: string
  /** How the page holds it; the query key is ['brief', 'src', name]. */
  page: Pick<PageQuery, 'staleTime' | 'retry' | 'poll' | 'meanwhile'>
  /** The blocks that read it, from any module; left out: every block of the module that declares it. */
  for?: readonly string[]
  /** This source in what the faces read: the answer, or why there is none. */
  of: (src: BriefSources) => Read<T>
}

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

export const sourceKey = (name: string): SourceKey => `src:${name}`

/** A block file's source. Throws on a name that is not kebab-case, when the module loads, never at read time. */
export function blockSource<T>(s: Omit<BlockSource<T>, 'of'>): BlockSource<T> {
  if (!NAME.test(s.name)) throw new Error(`block source "${s.name}": the name must be kebab-case`)
  const key = sourceKey(s.name)
  return { ...s, of: src => (src[key] as Read<T> | undefined) ?? { ok: false, reason: `${s.label}: not read for this page` } }
}
