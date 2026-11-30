/**
 * One doorbell per session, and a way to stop only one's own (2026-11-30:
 * two lines stopped a doorbell they had started by mistake with
 * `pkill -f "doorbell.ts --minutes 1440"`; every session's doorbell has that
 * same command line, so the coordinator's and others' went with it, exit 144).
 *
 * A doorbell writes its process id to a file named by its session
 * (~/.cache/bifrost-doorbell/<session>.pid). Starting another for the same
 * session first stops the one recorded there, so a session never holds two.
 * `doorbell.ts --stop` stops this session's doorbell and nothing else. A
 * process is stopped only if it is still a doorbell (its command line holds
 * doorbell.ts); a stale file naming a reused process id is left alone.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

export interface OwnDeps {
  dir: string
  read: (path: string) => string | undefined
  write: (path: string, text: string) => void
  remove: (path: string) => void
  /** The command line of a running process, or undefined when there is none. */
  commandOf: (pid: number) => string | undefined
  kill: (pid: number) => void
  pid: number
}

export function defaultOwnDeps(): OwnDeps {
  const dir = join(homedir(), '.cache', 'bifrost-doorbell')
  return {
    dir,
    read: (p) => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return undefined
      }
    },
    write: (p, t) => {
      mkdirSync(dir, { recursive: true })
      writeFileSync(p, t)
    },
    remove: (p) => rmSync(p, { force: true }),
    commandOf: (pid) => {
      try {
        const out = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
        return out === '' ? undefined : out
      } catch {
        return undefined
      }
    },
    kill: (pid) => process.kill(pid, 'SIGTERM'),
    pid: process.pid,
  }
}

const SAFE = /^[A-Za-z0-9_-]{1,120}$/

function pidFile(d: OwnDeps, session: string): string {
  if (!SAFE.test(session)) throw new Error(`session id ${session} is not a file name`)
  return join(d.dir, `${session}.pid`)
}

/** Stops the doorbell recorded for this session; true when one was stopped. */
export function stopOwn(session: string, d: OwnDeps): boolean {
  const file = pidFile(d, session)
  const pid = Number((d.read(file) ?? '').trim())
  if (!Number.isInteger(pid) || pid <= 0 || pid === d.pid) return false
  const cmd = d.commandOf(pid)
  if (!cmd || !cmd.includes('doorbell.ts')) {
    d.remove(file)
    return false
  }
  d.kill(pid)
  d.remove(file)
  return true
}

/** Replaces this session's earlier doorbell, if one runs, and records this one. */
export function claimOwn(session: string, d: OwnDeps): boolean {
  const replaced = stopOwn(session, d)
  d.write(pidFile(d, session), `${d.pid}\n`)
  return replaced
}

/** Forgets this doorbell when it ends, if the file still names it. */
export function releaseOwn(session: string, d: OwnDeps): void {
  const file = pidFile(d, session)
  if (Number((d.read(file) ?? '').trim()) === d.pid) d.remove(file)
}
