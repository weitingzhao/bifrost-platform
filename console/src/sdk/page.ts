/* What the page is handed beside the engine's own start (host.ts): how it reads, what it keeps for its reader, and the
 * few pieces of the house it stands in. */

import type { ComponentType, ReactNode } from 'react'
import type { Change } from './changes'
import type { ToldTo } from './plugins'
import type { BriefPageDef } from './pageShape'
import type { Proposal } from './proposal'
import type { Data, WidgetFamily } from './widget'

export type PageMap = Record<string, BriefPageDef>
/** What a person keeps: how they arranged each page, and the pages they made. */
export type UserPages = {
  pages: PageMap
  save: (page: string, change: BriefPageDef | { reset: true }) => void
  /** Why they are not kept or not read, when so. */
  note: string | null
  /** The pages of their own (my-…), and making one, which answers its key. */
  own?: readonly { key: string; title: string }[]
  create?: (title: string) => string
}
/** The sizes a person gave the widgets of one page. */
export type CardSizes = {
  chosen: (id: string) => WidgetFamily | undefined
  choose: (id: string, size: WidgetFamily | 'default') => void
  note: string | null
}
export type HeadProps = {
  /** The widget alone on the page, and the way back; null: the lobby. */
  open: { name: string; back: string } | null
  dom: string | null
  /** How far its numbers can be trusted; null: not known yet, false: it has none. */
  trust: ReactNode; tools: ReactNode
  /** When the oldest number of the page is of. */
  read: number | null
  onRefresh: () => void
  as: 'page' | 'text'; page: string; text: string
}
export type PageHost = {
  /** What a page reads. more: domains whose widgets stand on it too; spare: widgets on it that count nowhere. */
  useData: (dom: string | null, more: readonly (string | null)[], spare: readonly string[]) => { data: Data; readers: ReactNode; at: number | null; refresh: () => void }
  usePages: () => UserPages
  useSizes: (page: string) => CardSizes
  /** An agent's proposal for a page; null: none is asked for, or it is being read. */
  useProposal: (hex: string | null, page: string) => Proposal | { why: string } | null
  /** What calls did to the widgets, and keeping one thing more: a person's word that it is right, or a change put back;
   *  it answers why it was not kept. told: the widgets sessions' skill and hook name.
   *  Left out: nothing is put in by a call here. */
  usePlugs?: () => { changes: readonly Change[]; put: (c: Change) => Promise<string | null>; told?: ToldTo }
  Head: ComponentType<HeadProps>
  /** Every row behind a widget. */
  Rows?: ComponentType<{ id: string }>
  Undo: ComponentType<{ message: string; onAction: () => void; onClose: () => void }>
  signIn?: () => void
  /** An address is open. */
  useSeen?: (hash: string) => void
  /** It stands in a house that paints its own ground and sets its own type; left out, the page does. */
  housed?: true
  /** The classes of the page's own element. */
  className?: string
}
export let PAGE: PageHost
export function startPage(h: PageHost): void { PAGE = h }
