/**
 * roster:<seat> addresses (2026-11-21, Station's hand-over of the old
 * workshop list: "a change of session must not mean a change of address;
 * mail by seat name"). Crew keeps the roster, bifrost-trade-infra
 * agent-config/charters/seats.yaml: one seat a line, its id (the charter's
 * file name), its name (ISSUE-51) and the session that sits it now (or, for a
 * Codex seat, its Claude-side liaison). send_message resolves
 * roster:<id or name> to thread:<session> from the workspace's checkout
 * before it sends; the platform only ever sees thread: addresses. seat:<x>
 * is not used for this: it names a registered seat actor
 * (seat:chief_of_staff), a different thing, whose mailbox no session
 * reads (2026-12-06: 8 letters unread since 11-13); the chief of staff is
 * roster:chief-of-staff.
 *
 * Read from infra's main, not the working tree (2026-11-24: the shared
 * checkout was 131 commits behind, and roster:audit resolved three times to
 * a session the seat had left; the letters were lost there). Each lookup
 * fetches infra's main and reads the file from origin/main; only when that
 * fails does it fall back to the working tree, and the answer says so
 * (roster_source). When a seat changes session the platform follows it from
 * the roster's history (coord.Successors): a letter to the old thread goes
 * on to the present one, which also reads the old thread's unread letters
 * and answers for its tasks.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ROSTER_PREFIX = 'roster:'
export const ROSTER_PATH = join('bifrost-trade-infra', 'agent-config', 'charters', 'seats.yaml')

export interface RosterSeat { id: string; name?: string; session?: string; liaison?: string; domain_id?: string; also_domain_ids?: string[]; kind?: string; works_for?: string; invited_by?: string }

const field = (line: string, key: string): string | undefined => {
  const m = new RegExp(`[{,]\\s*${key}:\\s*([^,}]+)`).exec(line)
  const v = m?.[1].trim().replace(/^["']|["']$/g, '')
  return v && v !== 'null' ? v : undefined
}

/** A flow list field, key: [a, b]; field() stops at the first comma, so a list is read here. */
const listField = (line: string, key: string): string[] | undefined => {
  const m = new RegExp(`[{,]\\s*${key}:\\s*\\[([^\\]]*)\\]`).exec(line)
  const items = m?.[1].split(',').map(v => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
  return items && items.length > 0 ? items : undefined
}

/** The roster's seats, one per "- {id: …}" line. */
export function parseRoster(text: string): RosterSeat[] {
  const out: RosterSeat[] = []
  for (const line of text.split('\n')) {
    if (!/^\s*-\s*\{\s*id:/.test(line)) continue
    const id = field(line, 'id')
    if (!id) continue
    const seat: RosterSeat = { id, name: field(line, 'name'), session: field(line, 'session'), liaison: field(line, 'liaison'), domain_id: field(line, 'domain_id') }
    for (const key of ['kind', 'works_for', 'invited_by'] as const) {
      const v = field(line, key)
      if (v) seat[key] = v
    }
    const also = listField(line, 'also_domain_ids')
    if (also) seat.also_domain_ids = also
    out.push(seat)
  }
  return out
}

/** A Claude sidebar thread (local_…) or a Codex thread (its bare UUID). */
const SESSION_ID = /^(local_[A-Za-z0-9-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** thread:<session> for roster:<id or name>, or why it cannot be. */
export function resolveRoster(to: string, seats: readonly RosterSeat[]): { to: string } | { error: string } {
  const want = to.slice(ROSTER_PREFIX.length).trim()
  const seat = seats.find(s => s.id === want) ?? seats.find(s => s.name === want)
  if (!seat) return { error: `${to}: no seat with that id or name in ${ROSTER_PATH}` }
  const session = seat.session ?? seat.liaison
  if (!session || !SESSION_ID.test(session)) return { error: `${to}: seat ${seat.id} has no session in the roster to write to` }
  return { to: `thread:${session}` }
}

const INFRA_DIR = 'bifrost-trade-infra'
const ROSTER_IN_INFRA = 'agent-config/charters/seats.yaml'

export type Git = (cwd: string, args: string[]) => string

const runGit: Git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore'] })

/**
 * The roster and where it was read: infra's origin/main after a fetch, or,
 * when git cannot give it, the workspace's working tree (which may be stale).
 * The workspace root is the process's working directory, or BIFROST_WORKSPACE.
 */
export function loadRoster(
  env: NodeJS.ProcessEnv = process.env,
  read: (p: string) => string = p => readFileSync(p, 'utf8'),
  git: Git = runGit,
): { seats: RosterSeat[]; source: string; read: (pathInInfra: string) => string } {
  const root = env.BIFROST_WORKSPACE?.trim() || process.cwd()
  const infra = join(root, INFRA_DIR)
  try {
    git(infra, ['fetch', '-q', 'origin', 'main'])
    const sha = git(infra, ['rev-parse', '--short', 'origin/main']).trim()
    const text = git(infra, ['show', `${sha}:${ROSTER_IN_INFRA}`])
    // Other files of agent-config are read at the same commit as the roster.
    return { seats: parseRoster(text), source: `${INFRA_DIR} origin/main@${sha}`, read: p => git(infra, ['show', `${sha}:${p}`]) }
  } catch {
    return {
      seats: parseRoster(read(join(root, ROSTER_PATH))),
      source: `${ROSTER_PATH} working tree (main could not be fetched; may be stale)`,
      read: p => read(join(infra, p)),
    }
  }
}
