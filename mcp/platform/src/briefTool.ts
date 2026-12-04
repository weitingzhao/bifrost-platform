/**
 * get_brief: the Console's #brief blocks as compact text, for an agent to judge from (UI pilot, 2026-12-04). It runs
 * the Console's own pure brief modules (console/src/pages/brief: briefSpec, briefModel, briefCells, servicesBlocks,
 * briefText), so the page a person opens and the text an agent reads decide the same reads and draw the same blocks.
 *
 * The modules are imported when the tool is called, never at the top: every session's MCP server starts from the
 * same checkout, and a Console change that stopped them resolving must break this one tool, not the server's start.
 */

export const GET_BRIEF_DESCRIPTION =
  'The Console brief (#brief) as compact text, read now from the platform (read-only): the window said once, then per block its title, the line of what got worse than the window before, its columns once, its rows as "a | b | c" (the first 12, then how many are left), why a cell is not measured, and its source. The same blocks and numbers as the page at ops.bifrost.lan/#brief?b=<b>&..., built by the same code. Not for routine answers: for those, give the person the page address and read nothing (the blocks mark better and worse themselves). Call this only when the blocks cannot answer the question (why, whether to act, across blocks), with b naming only the blocks you need; never pull raw readings instead. b is a comma list of blocks (default: all): services, services-current (has each session the current MCP code), services-tools, services-skills, services-hooks, services-guard, services-can (what a domain may do itself, what needs a card), services-actions, services-outcomes, services-users, services-lines, services-gaps, ci-runs, ci-duration, ci-queue, ci-failures. pipeline scopes the CI blocks (platform, infra, frontend...), domain scopes services-can and services-actions, days is the window (1 to 31, default 7). "not measured" means no record (the note says which record is missing); "not read here" means this platform keeps no PROD record of it. Give the person the page address; write only what the system does not know (causes, what you did, advice).'

/** The address the arguments make (the page reads the same address); unknown parts are counted by the recipe parser. */
export function briefAddress(args: { b?: string; pipeline?: string; domain?: string; days?: number }): string {
  const q = new URLSearchParams()
  if (args.b) q.set('b', args.b)
  if (args.pipeline) q.set('pipeline', args.pipeline)
  if (args.domain) q.set('domain', args.domain)
  if (args.days !== undefined) q.set('days', String(args.days))
  const s = q.toString().replace(/%2C/g, ',')
  return `#brief${s ? `?${s}` : ''}`
}

type Spec = { blocks: string[] }
type SpecModule = { parseBriefHash(hash: string): Spec }
type TextModule = { briefTextFromPlatform(spec: Spec, get: (path: string) => Promise<unknown>, now?: number): Promise<string> }

/** Where the Console's brief modules are, from this file (mcp/platform/src → console/src/pages/brief). */
export const BRIEF_MODULES = new URL('../../../console/src/pages/brief/', import.meta.url)

export async function briefText(
  args: { b?: string; pipeline?: string; domain?: string; days?: number },
  get: (path: string) => Promise<unknown>,
  now?: number,
): Promise<string> {
  // A computed specifier, so the type-checker does not follow it into the Console's sources.
  const specUrl = new URL('briefSpec.ts', BRIEF_MODULES).href
  const textUrl = new URL('briefText.ts', BRIEF_MODULES).href
  const { parseBriefHash } = (await import(specUrl)) as SpecModule
  const { briefTextFromPlatform } = (await import(textUrl)) as TextModule
  const address = briefAddress(args)
  const text = await briefTextFromPlatform(parseBriefHash(address), get, now)
  return `${text}\n\npage: ${address}`
}
