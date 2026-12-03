/**
 * Which MCP code this server runs, said on every platform request so Ops can
 * show which sessions run the newest MCP (httpmetrics mcpsessions.go): the
 * commit the server started from (X-Bifrost-MCP-Code) and how many commits
 * that changed mcp/platform/src lie between it and the origin/main its
 * checkout last fetched (X-Bifrost-MCP-Behind). Counted at start and every
 * BEHIND_EVERY_MS, from what the checkout already holds: no fetch here, the
 * doorbell and the sessions fetch often enough.
 */
import { defaultStampDeps, type StampDeps } from './codeStamp.js'

export const BEHIND_EVERY_MS = 5 * 60_000
const SHA = /^[0-9a-f]{7,40}$/

let code: string | undefined
let behind: number | undefined

/** The start commit and how far behind origin/main it is; a failure leaves the header out. */
export function readCode(d: Pick<StampDeps, 'git'> = defaultStampDeps()): { code?: string; behind?: number } {
  let c: string | undefined
  try {
    const sha = d.git(['rev-parse', 'HEAD'])
    if (SHA.test(sha)) c = sha
  } catch {
    return {}
  }
  if (!c) return {}
  try {
    const n = Number.parseInt(d.git(['rev-list', '--count', `${c}..origin/main`, '--', 'mcp/platform/src']), 10)
    return Number.isInteger(n) && n >= 0 ? { code: c, behind: n } : { code: c }
  } catch {
    return { code: c }
  }
}

/** Reads the start commit once and recounts behind every BEHIND_EVERY_MS. */
export function startCodeWatch(d: Pick<StampDeps, 'git'> = defaultStampDeps()): void {
  const first = readCode(d)
  code = first.code
  behind = first.behind
  if (!code) return
  const start = code
  setInterval(() => {
    try {
      const n = Number.parseInt(d.git(['rev-list', '--count', `${start}..origin/main`, '--', 'mcp/platform/src']), 10)
      behind = Number.isInteger(n) && n >= 0 ? n : undefined
    } catch {
      behind = undefined
    }
  }, BEHIND_EVERY_MS).unref()
}

/** The headers to send; empty until startCodeWatch has read the code. */
export function codeHeaders(): Record<string, string> {
  if (!code) return {}
  const h: Record<string, string> = { 'X-Bifrost-MCP-Code': code }
  if (behind !== undefined) h['X-Bifrost-MCP-Behind'] = String(behind)
  return h
}

export function setCodeForTests(c: string | undefined, b?: number): void {
  code = c
  behind = b
}
