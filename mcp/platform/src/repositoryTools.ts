/**
 * Repositories by a tool: check_repository says where one is and what stands against a request, and
 * request_repository adds, changes or retires one. The rules and the push are infra's
 * scripts/cicd/repo_factory.py, run from infra's main with this machine's own Git access, so a stale checkout
 * does not matter; this file adds who still uses a repository that is to be retired.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { repoUsersPath } from './catalogTools.js'

export type Op = 'add' | 'change' | 'retire'
export interface RepositoryAsk { name: string; op?: Op; tier?: string; domain?: string; purpose?: string; reason?: string }

const FIELDS = ['op', 'name', 'tier', 'domain', 'purpose', 'reason'] as const

const WORDS = '新建仓库、建仓库、建一个仓库、改仓库用途、改仓库归属、退役仓库、归档仓库、删仓库'

export const CHECK_REPOSITORY_DESCRIPTION =
  `Check a Git repository before making, changing or retiring it, and where one is (${WORDS}；先查后办). Changes nothing. With name alone: state is "not there", "a request for it is landing", "being made", "ready" or "archived", with the address to clone and its row. With op (add, change, retire) and the fields you would give request_repository: ok, and against, everything that stands against it, each saying what would be right (the name's form or that it is taken, the domain ids, who still uses it); first, when another request has to land before this one. Next: request_repository.`

export const REQUEST_REPOSITORY_DESCRIPTION =
  `Make a Git repository, change what it is for or whose it is, or retire it (${WORDS}). Checked first as check_repository does: ok false with against means nothing was done, and says what to give instead. op add: a private repository with a first commit (Node and TypeScript), its own CI and landing through ready/<name>; give name (bifrost-...), domain and purpose. op change: purpose, domain or tier of one made this way; a tier brings a retired one back. op retire: it becomes read-only, nothing is deleted; refused while another repository builds or clones it or the cluster runs it, naming who. What was asked, by which session and how to take it back is the commit it pushes to bifrost-trade-infra; it lands by itself. Then check_repository until state is "ready" (about five minutes), clone the address it gives, npm ci && npm test, and push work to refs/heads/ready/<any name>: CI runs and it lands on main. A package.json without "private": true is published as a package when its version lands. Public on GitHub, or deleting for good, is the Owner's card (request_action).`

const run = promisify(execFile)
/** Run a command; its output and whether it ended well (the script answers JSON either way). */
export type Run = (file: string, args: string[], cwd?: string) => Promise<{ ok: boolean; out: string; err: string }>

export const runFile: Run = async (file, args, cwd) => {
  try {
    const { stdout, stderr } = await run(file, args, { cwd, timeout: 90_000, encoding: 'utf8' })
    return { ok: true, out: stdout, err: stderr }
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message: string }
    return { ok: false, out: x.stdout ?? '', err: x.stderr || x.message }
  }
}

type Users = { read?: Record<string, string>; repos?: { users?: { from: string; kinds: Record<string, number>; files?: { file: string; kind: string }[] }[] }[] }

const clock = (iso: string) => `${new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })} Chicago time`

/** Who would break if the repository stopped taking commits: who builds, clones or runs it; a mention does not. */
export function usersInTheWay(read: unknown): string[] {
  const { read: at = {}, repos } = read as Users
  const users = repos?.[0]?.users
  if (!users) throw new Error('no answer')
  return users.flatMap(({ from, kinds, files }) => {
    const how = Object.keys(kinds).filter(k => k !== 'governance')
    if (how.length === 0) return []
    const where = (files ?? []).filter(f => f.kind !== 'governance').map(f => f.file).slice(0, 3).join(', ')
    return [`${from} still uses it (${how.join(', ')}${where ? `: ${where}` : ''}); take it out there first, or retire ${from} first${at[from] ? `. Read at ${clock(at[from])}, and again about every ten minutes: a change since then is not in this` : ''}`]
  })
}

async function factory(ask: RepositoryAsk, check: boolean, who: string, sh: Run, env: NodeJS.ProcessEnv, pauseMs: number): Promise<Record<string, unknown>> {
  const infra = join(env.BIFROST_WORKSPACE?.trim() || process.cwd(), 'bifrost-trade-infra')
  const tmp = await mkdtemp(join(tmpdir(), 'repository-'))
  const tree = join(tmp, 'infra')
  const failed = (what: string, r: { err: string }) => ({ ok: false, error: `${what}: ${r.err.trim().slice(-400)}` })
  try {
    // The checkout is shared: two fetches at once fail on the ref's lock, so a failed one is tried again.
    const fetch = () => sh('git', ['-C', infra, 'fetch', '-q', 'origin', 'main'])
    let fetched = await fetch()
    for (let left = 4; !fetched.ok && left > 0; left--) {
      await new Promise(r => setTimeout(r, pauseMs))
      fetched = await fetch()
    }
    if (!fetched.ok) return failed('infra main could not be read', fetched)
    const at = await sh('git', ['-C', infra, 'worktree', 'add', '-q', '--detach', tree, 'origin/main'])
    if (!at.ok) return failed('infra main could not be checked out', at)
    const args = FIELDS.flatMap(f => (ask[f] ? [`--${f}=${ask[f]}`] : []))
    const r = await sh('python3', [join(tree, 'scripts/cicd/repo_factory.py'), 'request', ...args, `--who=${who}`, ...(check ? ['--check'] : [])], tree)
    try {
      return JSON.parse(r.out) as Record<string, unknown>
    } catch {
      return failed('the request could not be carried out', r)
    }
  } finally {
    await sh('git', ['-C', infra, 'worktree', 'remove', '--force', tree])
    await rm(tmp, { recursive: true, force: true })
  }
}

export interface RepositoryDeps { get: (path: string) => Promise<unknown>; who: string; sh?: Run; env?: NodeJS.ProcessEnv; pauseMs?: number }

/** One request, checked; with act, also carried out when nothing stands against it. */
export async function repository(ask: RepositoryAsk, act: boolean, { get, who, sh = runFile, env = process.env, pauseMs = 1000 }: RepositoryDeps): Promise<Record<string, unknown>> {
  if (ask.op === 'retire') {
    const checked = await factory(ask, true, who, sh, env, pauseMs)
    if (checked.ok !== true) return checked
    let users: string[]
    try {
      users = usersInTheWay(await get(repoUsersPath(ask.name)))
    } catch (e) {
      users = [`who uses it is not known yet (${(e as Error).message.slice(0, 200)}); the platform reads it every ten minutes, so ask again then`]
    }
    if (users.length > 0) return { ...checked, ok: false, against: users }
    if (!act) return checked
  }
  const out = await factory(ask, !act, who, sh, env, pauseMs)
  if (act && out.ok === true && out.commit) out.next = `it lands by itself; check_repository name=${ask.name} says how far it is (about five minutes)`
  return out
}
