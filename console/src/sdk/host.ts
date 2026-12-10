/*
 * What the engine is handed at its start, and all it knows of the system it stands in: the domains, the widgets plugged
 * in, how an address is read. Nothing in this folder takes in anything from outside it (__tests__/edge.test.ts). What
 * only the page needs, its reads and what it keeps, is page.ts's; get_brief has no page and hands only this.
 */

import type { BandKind } from './classes'
import type { Data, Slot, Unread, Widget } from './widget'

/** A domain: a part of the system somebody keeps. */
export type Domain = {
  id: string; name: string
  /** What its page's address has in front, where it has an address of its own; left out, the domain is named by at=. */
  page?: string | undefined
  /** What it is elsewhere called, said on hover. */
  about?: string | null
  /** Pages of its own that are of no class. */
  boards?: readonly { name: string; href: string }[]
  /** What it is called in a question, as patterns. */
  heard?: readonly string[]
}

/** Rows of several domains, and the widget any of them make. */
export type Parted = { rows: { domain: string | null }[]; of: (rows: never[], domain: string | null) => Omit<Widget, 'id' | 'domain'> }
/** One widget as it is plugged in: its form, and how it is made from what was read. Not answered yet: undefined; not read: why. */
export type Plug = {
  id: string; name: string
  /** The ids it had before: an address that says one still opens it. */
  was?: readonly string[] | undefined
  /** Its name where there is little room. */
  tab?: string | undefined
  class: BandKind
  /** The domain it is counted in; null: none, so it counts in All alone. */
  home: string | null
  /** The words it is asked in, and what it answers. */
  ask: readonly string[]; answers: string
  /** What it is to reach, where its class is Health's, and who said so. */
  goal?: string | undefined; goal_by?: string | undefined
  /** How many minutes old its reading may be and still be called read lately. */
  fresh_min?: number | undefined
  /** The reading it shows, by name; formed: it is a form and nothing else. tools: the system's own that act on what it shows. */
  reading?: string | undefined; formed?: true; tools?: readonly string[] | undefined
  /** Who keeps it, and the places it reads, by name. */
  keeper?: string | undefined; reads?: readonly string[] | undefined
  /** The widgets it adds up: it stands beside them and is not counted. */
  sum_of?: readonly string[] | undefined
  /** It may be found and put on a page, and is counted nowhere. of_domain: on a domain's page alone. */
  spare?: true; of_domain?: boolean
  /** Its rows belong to several domains. */
  readonly split?: boolean
  /** What opens in it, when there is more than one part. */
  parts?(): readonly { id: string; name: string }[]
  make(d: Data): Widget | Parted | Unread
}

export type Host = {
  /** Where the lobby's addresses begin: #lobby. */
  root: string
  /** What this browser's keys begin with. */
  id: string
  domains: readonly Domain[]
  plugs: readonly Plug[]
  /** The words a question of a class is heard in, as patterns: one that names no widget is pointed to the class's page. */
  heard?: Partial<Record<BandKind, readonly string[]>>
  /** Whose page an address opens: a domain, null for all of them, undefined when it opens none of the lobby's. Left out,
   *  at= names the domain. */
  opens?: (hash: string, q: URLSearchParams) => string | null | undefined
  /** The time zone days are said in. */
  zone?: string
  /** Whether a widget changes for the worse when its reading does; absent: not checked. */
  goesBad?: Readonly<Record<string, boolean>>
  /** What the system knows of a class beside its widgets: a word of its own for any of the three beside the page. */
  aside?: Partial<Record<BandKind, (ws: readonly Widget[], dom: string | null, d: Data) => readonly Slot[]>>
}

export let HOST: Host = { root: '#lobby', id: 'lobby', domains: [], plugs: [] }
export let DOMAINS: readonly Domain[] = []
export let DOMAIN_BY_ID: ReadonlyMap<string, Domain> = new Map()
/** The widgets that count, those that only stand where a person puts them, and both. */
export let PLUGS: readonly Plug[] = []
export let SPARES: readonly Plug[] = []
export let PLUG_BY_ID: ReadonlyMap<string, Plug> = new Map()

/** Hand the engine what it stands on. Before it draws or counts anything; again, and it stands on the new. */
export function start(h: Host): void {
  HOST = h
  DOMAINS = h.domains
  DOMAIN_BY_ID = new Map(h.domains.map(d => [d.id, d]))
  PLUGS = h.plugs.filter(p => !p.spare)
  SPARES = h.plugs.filter(p => p.spare)
  PLUG_BY_ID = new Map(h.plugs.map(p => [p.id, p]))
}
