/*
 * The shape of a user's summary page, with no import of its own: what uses it runs where there is no page too.
 */

/** A group: one place on a page, named group-<n> in its blocks, drawn L or XL, holding widgets of its own. */
export type BriefGroup = { title?: string; size: 'L' | 'XL'; blocks: string[] }
/** off: what the user took off a page that fills itself; sort: the order they chose for it, in place of their own. */
export type BriefPageDef = { title?: string; blocks: string[]; groups?: Record<string, BriefGroup>; off?: string[]; sort?: string }
export const GROUP_KEY = /^group-[0-9]{1,3}$/
export const isGroupKey = (id: string): boolean => GROUP_KEY.test(id)
