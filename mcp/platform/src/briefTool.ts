/**
 * get_brief: the Console's #brief blocks as compact text, for an agent to judge from (UI pilot, 2026-12-04). It runs
 * the Lobby's own pure brief modules (lobby/src/pages/brief: briefSpec, briefModel, briefCells, servicesBlocks,
 * briefText) and the engine they run on, by its door for agents (bifrost-sdk/agents, no React), so the page a person opens and the text an agent reads decide the same reads and draw the same blocks.
 *
 * The modules are imported when the tool is called, never at the top: every session's MCP server starts from the
 * same checkout, and a Console change that stopped them resolving must break this one tool, not the server's start.
 */

import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { engineAtHand } from './enginePackage.js'

export const GET_BRIEF_DESCRIPTION =
  'For your own work when you need the numbers (did your change help, debugging, deciding the next step) or for a "why" the blocks cannot answer; to answer a person\'s routine question, do not read this first: give them the page address and stop. To know how the system stands, one call in place of many raw reads: lead=now (what is stopped or waits), or health, build, debt, history, all; one domain of it with at=<domain>; each number says how far it can be trusted. The Console brief (#brief) as compact text, read now from the platform (read-only): the window said once, then per block its title, the line of what got worse than the window before, its columns once, its rows as "a | b | c" (the first 12, then how many are left), why a cell is not measured, and its source. The same blocks and numbers as the page, built by the same code; the last line, page:, is that page\'s whole address (https, this platform\'s own console): give a person that line as it is, never build one. For line-plan, part is a comma list of sections to keep, always in this order: rounds (the line\'s rounds of work, past, now and next, each with how many of all its items are fully on PROD and what it handed on; round=R<n> shows one past round\'s items by how they left it, round=next the candidates), tiles (tiles and bar), stages (items by release stage: how many have every commit on main, STG, PROD), rhythm (when each item\'s commits reached main, STG and PROD), needs-you, in-progress, recent (the last 24 hours on the line: commits, STG and PROD, task letters, ledger writes), not-started, candidates (open items in no round yet), done, handed-out, debt, decisions, changed; omit it for all. In b, note-<12 hex>@<section id> places a stored note just after that section of the preceding line-plan; a plain note-<id> stays between blocks. Notes beside omitted sections are omitted too. Name only the blocks you need in b; never pull raw readings instead. b is a comma list of blocks; with neither b nor preset the answer is the lobby (every summary page by group, each with its conclusion\'s number and light, and the totals by state): services, services-current (has each session the current MCP code), services-reach (what landed on main and has not reached STG, PROD or the sessions: how many commits, how long), services-tools, services-skills, services-hooks, services-guard, services-can (what a domain may do itself, what needs a card), services-actions, services-outcomes, services-users, services-lines, services-gaps, lines-plan (every line\'s done share with its items by state, and the rollup over all lines), line-plan (one line\'s done share and ledger items with the state the platform computes from their Work trailers, grouped by state; each day\'s moves where the ledger serves them; in progress is split by the records into doing, waiting (on what, how long) and not moving, each item with who is on it, awake or asleep, and its newest sign: needs line=<seat id>, words=1 adds the line\'s own text per item), needs-owner (requests awaiting the Owner\'s decision and questions waiting for his answer, oldest first, by the line that asked: all lines, or one with line=<seat id>), line-alive (is each line working: awake or asleep with its last heartbeat, mail read and commit, unread mail, the item it is doing; all lines, or one with line=<seat id>), ci-highlights (the CI page\'s glance and what got worse, the same numbers as the page: "is anything wrong with CI"), ci-runs, ci-duration, ci-queue, ci-failures, ci-rhythm (per repository: STG and PROD releases in the window, how many main commits reached PROD and the median main→PROD time, how many are not on PROD yet, each beside the window before; by day in its notes), ci-merges (per repository: commits merged into main in the last 24 hours, commits still on open branches and how old the oldest is), brief-use (how much the brief is used: get_brief calls, and what no record measures yet: per block, as=text page, page views), compute-conclusion, compute-pressure, compute-room, compute-disks, compute-homes, compute-gpu (the compute line\'s page, preset=compute with line=6-compute: pain lines crossed now and what is over a target its reading states, pressure and OOM kills per node, CPU and memory headroom per node, disk write latency, CI guests on the database homes, the 4090; all six from one read, GET /api/v1/telemetry/overview?group=compute), line-capabilities (the whole system\'s structure from the map, to review it or to find what to fix: every line\'s API routes, MCP tools, actions, events and storage, with calls in the window, routes no one called and the MCP naming findings, and what is off the map; scope=domains gives one row per domain with the imports and events between domains, which ones no contract registers and which go against the layers (high cohesion, low coupling); scope=area-base, area-agent, area-sdk, area-govern or area-other one area; line=<seat id> one line item by item, each route with its calls and callers, each tool with its route and name marks; every row is kept). pipeline scopes the CI blocks (platform, infra, frontend...), domain scopes services-can and services-actions, days is the window (1 to 31, default 7). view draws the blocks another way: trend (one value per day, oldest first, from the per-day series of the readout: event-ledger readings only) or share (the part of the whole of each row, counts only); a block that cannot be drawn so keeps its table and its first note says view=<view>: why. "not measured" means no record (the note says which record is missing); "not read here" means this platform keeps no PROD record of it. preset names a run of blocks in their card form instead of b: preset=ci is the CI line\'s report (CI 你怎么样了, how is CI: what reached PROD and how fast against its target, releases each day against the window before, what got worse and what the CI line says of it, what is stuck, what waits on the Owner, the merges), each card one line with its exceptions under it; preset=plan with line, owed, verify, station likewise. whole=true adds under a preset\'s cards every widget\'s rows in full, what a person reaches click by click (about 10,000 tokens for the map): use it to judge your own line\'s page or before handing out work, not to answer one question. For a person, write only what you already know (causes, what you did, advice), or nothing.'

/** The address the arguments make (the page reads the same address); unknown parts are counted by the recipe parser. */
export type BriefArgs = { preset?: string; side?: 'widgets' | 'sources' | 'goal'; settings?: string; b?: string; pipeline?: string; domain?: string; days?: number; view?: string; line?: string; scope?: string; round?: string; part?: string; words?: boolean; /** Each block's rules whole in the text face, not the one line that points at them (rules=1, I19). */ rules?: boolean; /** Every card's rows in full under the cards of a preset (whole=1). */ whole?: boolean; /** json: the same blocks and cards as data (briefJson.ts), not text. */ format?: 'text' | 'json'; /** The class a summary page opens at, or all of them (lead=). */ lead?: string; /** A domain no summary names (at=). */ at?: string; /** The widgets picked on a summary page (w=). */ w?: string }

export function briefAddress(args: BriefArgs): string {
  const q = new URLSearchParams()
  if (args.preset) q.set('preset', args.preset)
  if (args.settings) q.set('settings', args.settings)
  if (args.at) q.set('at', args.at)
  if (args.lead) q.set('lead', args.lead)
  if (args.side && args.side !== 'widgets') q.set('side', args.side)
  if (args.w) q.set('w', args.w)
  if (args.b) q.set('b', args.b)
  if (args.pipeline) q.set('pipeline', args.pipeline)
  if (args.domain) q.set('domain', args.domain)
  if (args.line) q.set('line', args.line)
  if (args.scope) q.set('scope', args.scope)
  if (args.round) q.set('round', args.round)
  if (args.part !== undefined) q.set('part', args.part)
  if (args.words) q.set('words', '1')
  if (args.rules) q.set('rules', '1')
  if (args.whole) q.set('whole', '1')
  if (args.days !== undefined) q.set('days', String(args.days))
  if (args.view && args.view !== 'table') q.set('view', args.view)
  const s = q.toString().replace(/%2C/g, ',').replace(/%40/g, '@')
  return `#brief${s ? `?${s}` : ''}`
}

type Spec = { blocks: string[] }
type SpecModule = { parseBriefHash(hash: string): Spec }
/** One of the engine's reads by name (lobby/src/pages/brief/engineReads.ts). */
type EngineRead = { group: string; name: string; params: Record<string, string> }
type Get = (path: string, read?: EngineRead) => Promise<unknown>
type TextModule = {
  briefTextFromPlatform(spec: Spec, get: Get, now?: number): Promise<string>
  briefJsonFromPlatform(spec: Spec, get: Get, now?: number): Promise<unknown>
  scopeTextFromPlatform(address: string, get: Get, files: string[], now?: number): Promise<string | null>
  engineAnswer(read: EngineRead, ask: (path: string, headers?: Record<string, string>) => Promise<unknown>): Promise<unknown>
}

/** Where the Lobby's brief modules are, from this file (mcp/platform/src → lobby/src/pages/brief). */
export const BRIEF_MODULES = new URL('../../../lobby/src/pages/brief/', import.meta.url)

/**
 * The page's whole address, so an agent that never read the Skill does not build one (12-04: a Codex session wrote
 * http://ops.bifrost.lan/… by hand). PLATFORM_CONSOLE_URL when this server's config sets it; else from /health:
 * PROD's console is https://<console_host>; console_host on STG names PROD's console too (where approvals live), and
 * STG's own is stg.<console_host> (k8s/overlays/platform-stg/ops-ingressroute.yaml). Unknown: the bare address.
 */
export function briefPageUrl(address: string, health: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const at = consoleUrl(health, env)
  return at ? `${at}/lobby/${address}` : address
}

/** The Console of the platform this server reads, which its UI engine is behind (/engine); null when it is not known. */
export function consoleUrl(health: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  const set = env.PLATFORM_CONSOLE_URL?.trim().replace(/\/$/, '')
  if (set) return set
  const h = (health ?? {}) as { namespace?: unknown; console_host?: unknown }
  const host = typeof h.console_host === 'string' && h.console_host ? h.console_host : null
  const ns = typeof h.namespace === 'string' ? h.namespace : ''
  if (!host) return null
  if (ns === 'bifrost-platform-prod') return `https://${host}`
  if (ns === 'bifrost-platform-stg') return `https://stg.${host}`
  return null
}

let loaded: Promise<SpecModule & TextModule> | undefined

/**
 * The Console's brief modules, loaded once per process. The Console's sources are TypeScript with extension-less
 * imports; this server may run prebuilt under plain node (supervisor.ts serverBundle), so they load through tsx on
 * demand rather than through the process's loader. Each tsImport registers one more tsx loader, and on Node 20/22
 * the stacked loaders made every later call slower until one never finished (12-06, about 140 s a call in
 * node:22-slim), so the load happens once, not per call. A failed load is not kept, so the next call tries again.
 */
function briefModules(): Promise<SpecModule & TextModule> {
  loaded ??= (async () => {
    // A computed specifier, so the type-checker does not follow it into the Console's sources.
    const specUrl = new URL('briefSpec.ts', BRIEF_MODULES).href
    const textUrl = new URL('agentText.ts', BRIEF_MODULES).href
    await engineAtHand()
    const { tsImport } = await import('tsx/esm/api')
    const spec = (await tsImport(specUrl, import.meta.url)) as SpecModule
    const text = (await tsImport(textUrl, import.meta.url)) as TextModule
    return { parseBriefHash: spec.parseBriefHash, briefTextFromPlatform: text.briefTextFromPlatform, briefJsonFromPlatform: text.briefJsonFromPlatform, scopeTextFromPlatform: text.scopeTextFromPlatform, engineAnswer: text.engineAnswer }
  })().catch((err) => {
    loaded = undefined
    throw err
  })
  return loaded
}

/** The files of the summary pages' own widgets, as the page finds them. */
const widgetFiles = (): string[] => readdirSync(new URL('widgets/', BRIEF_MODULES)).filter(f => f.endsWith('.widget.ts')).map(f => new URL(`widgets/${f}`, BRIEF_MODULES).href)

export async function briefText(
  args: BriefArgs,
  platform: (path: string) => Promise<unknown>,
  now?: number,
  getViewed?: (path: string, view: string) => Promise<unknown>,
  git: Git = checkoutGit(),
  engine?: (base: string, path: string, headers?: Record<string, string>) => Promise<unknown>,
): Promise<string> {
  const { parseBriefHash, briefTextFromPlatform, briefJsonFromPlatform, scopeTextFromPlatform, engineAnswer } = await briefModules()
  const address = briefAddress(args)
  const spec = parseBriefHash(address)
  const json = args.format === 'json'
  // The one read that says this call viewed the brief and which blocks (brief-use). json counts as the agent's face,
  // format=text: the platform's view counter knows page and text only (api/internal/httpmetrics views.go).
  const health = (getViewed ? getViewed('/health', briefView(spec.blocks)) : platform('/health')).catch(() => null)
  // The page's own door: what the engine reads is asked of it, with no second way when it does not answer. A platform
  // whose engine is not known (a local one) is read by its addresses.
  const base = engine ? consoleUrl(await health) : null
  const read = (r: EngineRead) => engineAnswer(r, (path, headers) => engine!(base!, path, headers))
  // What the Lobby keeps itself is asked of it.
  const own = (path: string) => { if (!base) throw new Error('this platform has no Lobby whose address is known'); return engine!(base, `/lobby${path}`) }
  const get: Get = async (path, r) => (path.startsWith('/own/') ? own(path) : base && r ? read(r) : platform(path))
  // A summary page has one face for an agent, its words: they come as one field.
  if (json && (args.lead || args.side || args.at || args.w || args.settings)) {
    const at = briefAddress({ ...args, days: undefined }), [text, h] = await Promise.all([scopeTextFromPlatform(at, get, widgetFiles(), now), health])
    const drift = await briefCodeDrift(h, own, git)
    return JSON.stringify({ text, ...(drift ? { drift } : {}), page: briefPageUrl(at, h) })
  }
  if (json) {
    const [data, h] = await Promise.all([briefJsonFromPlatform(spec, get, now), health])
    const drift = await briefCodeDrift(h, own, git)
    return JSON.stringify({ ...(data as object), ...(drift ? { drift } : {}), page: briefPageUrl(address, h) })
  }
  // A summary page, a widget on it or a domain is answered as that page, or refused in one line: never as another page
  // (sdk-audit m_01M9HZBTB7 B: w with whole=true answered 18 blocks of Station and CI). whole and rules are a preset's.
  const scoped = !!(args.lead || args.side || args.at || args.w || args.settings)
  // A page's numbers are each of its own days, and no page is asked for other ones: what is asked of a block is not left
  // out unsaid (a first reader, 12-11: preset=ci with days=1 answered seven days, and w with days that there is no such page).
  const paged = briefAddress({ ...args, days: undefined }), days = args.days !== undefined
  const said = async (): Promise<{ text: string; at: string }> => {
    const noDays = days ? "days: each number of a page is of its own days; left out here. A block alone is asked of other days: b=<block>@m with days.\n\n" : ''
    if (!scoped) {
      const text = args.whole ? null : await scopeTextFromPlatform(paged, get, widgetFiles(), now)
      return text == null ? { text: await briefTextFromPlatform(spec, get, now), at: address } : { text: `${noDays}${text}`, at: paged }
    }
    const left = [args.whole ? 'whole' : '', args.rules ? 'rules' : ''].filter(Boolean)
    // Asked with whole or rules, the page is the one without them: those are a preset's (sdk-audit m_01M9J4H5D3, f).
    const at = left.length ? briefAddress({ ...args, days: undefined, whole: undefined, rules: undefined }) : paged
    const text = await scopeTextFromPlatform(at, get, widgetFiles(), now)
    if (text == null) return { at: paged, text: `Not answered: ${[args.w && `w=${args.w}`, args.at && `at=${args.at}`, args.lead && `lead=${args.lead}`].filter(Boolean).join(', ')} names no page of the Lobby; find_widgets lists the widgets, and get_brief with no arguments the pages.` }
    return { at: paged, text: `${left.length ? `${left.join(' and ')}: a preset's, and not asked with ${args.w ? 'w' : args.at ? 'at' : 'lead'}; left out here.\n\n` : ''}${noDays}${text}` }
  }
  const [{ text, at }, h] = await Promise.all([said(), health])
  const drift = await briefCodeDrift(h, own, git)
  return `${text}${drift ? `\n\n${drift}` : ''}\n\npage: ${briefPageUrl(at, h)}`
}

/** Runs git in the checkout this server's brief modules are loaded from (the bifrost-platform repository). */
export type Git = (args: string[]) => string

const BRIEF_PATHS = ['lobby/src/pages/brief', 'lobby/package.json']
const COMMIT = /^[0-9a-f]{40}$/

/**
 * One line when the brief modules this server ran (the shared checkout) are not the ones the platform it read runs,
 * else undefined: the page is built from the platform's own release, so a checkout behind or ahead of it can count
 * differently from what a person sees (12-05: a checkout behind PROD's fe5fe596 read Handed out by the old rule and
 * was taken for a page not yet fixed). The Lobby says what it was built from (commit.json; lobby/Dockerfile): it has an image of its own, so
 * the platform's release is not its. Nothing is said when either side cannot be read.
 */
export async function briefCodeDrift(health: unknown, get: (path: string) => Promise<unknown>, git: Git): Promise<string | undefined> {
  const ns = (health as { namespace?: unknown } | null)?.namespace
  const env = ns === 'bifrost-platform-prod' ? 'prod' : ns === 'bifrost-platform-stg' ? 'stg' : ''
  if (!env) return undefined
  let runs: string | undefined
  try {
    runs = ((await get('/commit.json')) as { commit?: string } | null)?.commit
  } catch {
    return undefined
  }
  if (!runs || !COMMIT.test(runs)) return undefined
  let here: string
  try {
    here = git(['rev-parse', 'HEAD'])
  } catch {
    return undefined
  }
  if (here === runs) return undefined
  try {
    git(['cat-file', '-e', `${runs}^{commit}`])
  } catch {
    return `code: ${env.toUpperCase()}'s Lobby runs bifrost-platform ${runs.slice(0, 9)}, which this checkout (${here.slice(0, 9)}) does not have; this text was built by the checkout's brief modules and may count differently from the page`
  }
  try {
    if (git(['diff', '--name-only', runs, here, '--', ...BRIEF_PATHS]) === '') return undefined
  } catch {
    return undefined
  }
  return `code: this text was built by the brief modules at ${here.slice(0, 9)} (this checkout); ${env.toUpperCase()}'s Lobby runs ${runs.slice(0, 9)}, whose ${BRIEF_PATHS.join(' or ')} differs: the page may count differently`
}

function checkoutGit(): Git {
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  return args => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

/** The X-Bifrost-View header of one get_brief call: the brief, as text, with the blocks it asked for (at most 20). */
export function briefView(blocks: readonly string[]): string {
  const names = [...new Set(blocks)].filter(b => /^[a-z][a-z0-9-]{0,39}$/.test(b)).slice(0, 20)
  return `page=brief; format=text${names.length ? `; blocks=${names.join(',')}` : ''}`
}

/** The note's media type, body and limit, as the Console's notes reader checks them (lobby/src/pages/brief/briefNotes.ts):
 *  a JSON body, because the UI engine forwards only JSON answers. */
export const NOTE_MEDIA = 'application/json'
export const noteBody = (text: string, days?: number, line?: string): string => JSON.stringify({ kind: 'brief-note', text, ...(days != null ? { days } : {}), ...(line !== undefined ? { line } : {}) })
export const NOTE_LINE = /^[a-z0-9][a-z0-9-]{1,63}$/
export const NOTE_MAX = 4000

export const PUT_BRIEF_NOTE_DESCRIPTION =
  'Put your words on a person\'s #brief page beside the system\'s blocks, for what the blocks cannot answer (a cause, what you did, advice); the conversation then needs only one line pointing at the page. Stores the text (at most 4000 characters, plain text, shown as text) as an agent runtime artifact of kind brief and answers its note id (twelve hex digits) and the token to put in the address\'s b list where the note should stand, e.g. #brief?b=ci-highlights,note-<id>,ci-runs. The page shows it framed apart, with who stored it and when (the platform\'s record) and that numbers in it are your statement, not a reading (LAW-8). The text is never in the address. A note never changes: put the changed text again for a new id; the old address keeps the old words. days (1 to 31): the window your words are about, when they say better or worse; put the same days in the address. The page marks the note with it and says so when the page shows another window. The page shows notes stored in the last 90 days. line (optional): a seat or line id matching ^[a-z0-9][a-z0-9-]{1,63}$; stores it with the note so the line can find its latest words without knowing the note id. Nothing to say: put no note. No block for what was asked: still record brief:no-block with the note id (progress-blocks skill).'

/** Stores a note; answers its id and the address token. */
export async function putBriefNote(text: string, put: (input: { kind: string; content: string; media_type: string }) => Promise<unknown>, days?: number, line?: string): Promise<unknown> {
  if (line !== undefined && (typeof line !== 'string' || !NOTE_LINE.test(line))) return { error: 'invalid line: expected a seat or line id matching ^[a-z0-9][a-z0-9-]{1,63}$' }
  const t = text.trim()
  if (t === '') return { error: 'empty note: put no note when there is nothing to say' }
  if (t.length > NOTE_MAX) return { error: `note is ${t.length} characters; at most ${NOTE_MAX}` }
  const content = noteBody(t, days, line)
  const stored = await put({ kind: 'brief', content, media_type: NOTE_MEDIA })
  const { createHash } = await import('node:crypto')
  const id = createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 12)
  return { note: id, b_token: `note-${id}`, stored, how: 'Add b_token to the #brief address\'s b list where the note should stand.' }
}
