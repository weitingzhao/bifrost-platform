/**
 * The engine the Console's brief modules stand on is a package, bifrost-sdk, at the version the Console's lock names.
 * The copies of the repository this server runs from have none of the Console's packages, and a second naming of the
 * version here could be another one: so it is fetched as the lock names it, kept on this machine once a version, and
 * put where those modules look.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const KEPT = join(process.env.MCP_SUPERVISOR_CACHE?.trim() || join(homedir(), '.cache', 'bifrost-mcp'), 'engine')
const NAME = 'bifrost-sdk'

export async function engineAtHand(repo = REPO, kept = KEPT, get: (url: string) => Promise<Uint8Array> = fetched): Promise<void> {
  const of = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
  const { version, resolved, integrity } = of(join(repo, 'console', 'package-lock.json')).packages[`node_modules/${NAME}`] as { version: string; resolved: string; integrity: string }
  const own = join(repo, 'console', 'node_modules', NAME, 'package.json')
  if (existsSync(own) && of(own).version === version) return
  const at = join(kept, createHash('sha256').update(integrity).digest('hex').slice(0, 16))
  if (!existsSync(at)) {
    const body = await get(resolved), [kind, sum] = integrity.split(/-(.*)/s) as [string, string]
    if (createHash(kind).update(body).digest('base64') !== sum) throw new Error(`${NAME} ${version} at ${resolved} is not the one the Console's lock names`)
    mkdirSync(kept, { recursive: true })
    const tmp = mkdtempSync(join(kept, '.tmp-'))
    try {
      writeFileSync(join(tmp, 'it.tgz'), body)
      execFileSync('tar', ['-xzf', 'it.tgz'], { cwd: tmp })
      // Another session may have just put it there.
      try { renameSync(join(tmp, 'package'), at) } catch (e) { if (!existsSync(at)) throw e }
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  }
  // Where the Console has an old one of its own, that is the one its modules find; it is told rather than used unsaid.
  if (existsSync(own)) throw new Error(`this checkout's console has ${NAME} ${of(own).version} and its lock names ${version}: run npm ci in ${join(repo, 'console')}`)
  const dir = join(repo, 'node_modules'), link = join(dir, NAME)
  let was: string | undefined
  try { was = readlinkSync(link) } catch { /* none yet */ }
  if (was === at) return
  mkdirSync(dir, { recursive: true })
  if (was) rmSync(link)
  try { symlinkSync(at, link) } catch (e) { if (!existsSync(link)) throw e }
}

async function fetched(url: string): Promise<Uint8Array> {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`${NAME}: ${url} answered HTTP ${r.status}`)
  return new Uint8Array(await r.arrayBuffer())
}
