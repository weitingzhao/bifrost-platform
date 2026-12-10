/*
 * The shape of a user's summary page (BRIEF-SPEC 5f, 5i), with no import of its own: the brief modules that use it are
 * also loaded outside the Console's build (MCP get_brief), where the @/ alias does not resolve.
 */

/** A group (BRIEF-SPEC 5i): one place on a page, named group-<n> in its blocks, drawn L or XL, holding widgets of its own. */
export type BriefGroup = { title?: string; size: 'L' | 'XL'; blocks: string[] }
/** off: what the user took off a page that fills itself (BRIEF-SPEC 5r); sort: the order they chose for it, in place of their own. */
export type BriefPageDef = { title?: string; blocks: string[]; groups?: Record<string, BriefGroup>; off?: string[]; sort?: string }
export const GROUP_KEY = /^group-[0-9]{1,3}$/
export const isGroupKey = (id: string): boolean => GROUP_KEY.test(id)
