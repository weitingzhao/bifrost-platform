import { authedFetch } from '@/api/client'
import { readThroughEngine } from '@/api/engineGroupRead'
import { record, records, text, type RuntimeRecord } from '@/api/agentRuntime'
import { signInSafeError } from '@/lib/signInError'

export type AttemptAction = { id: string; kind: string; target: string; at: string; code?: number; truncated: boolean }
export type AttemptActions = { attempt_id: string; actions: AttemptAction[]; next: string; unavailable: boolean }
export type ChiefMessage = { message_id: string; from: string; to: string; kind: string; body: string; created_at: string; acked_at: string; task_id: string }
export type ChiefThread = { actor: string; with: string; messages: ChiefMessage[] }
const number = (v: unknown) => typeof v === 'number' && Number.isInteger(v) ? v : undefined
export function parseAttemptActions(value: unknown): AttemptActions {
  const r = record(value)
  return { attempt_id: text(r.attempt_id), next: text(r.next), unavailable: r.error === 'unavailable',
    actions: records(r.actions).map(a => ({ id: text(a.id), kind: text(a.kind), target: text(a.target), at: text(a.at),
      code: number(a.code), truncated: a.truncated === true })) }
}
export function parseChiefThread(value: unknown): ChiefThread {
  const r = record(value)
  return { actor: text(r.actor), with: text(r.with), messages: records(r.messages).map(m => ({
    message_id: text(m.message_id), from: text(m.from), to: text(m.to), kind: text(m.kind), body: text(m.body),
    created_at: text(m.created_at), acked_at: text(m.acked_at), task_id: text(m.task_id),
  })) }
}
/** What the message routes answer a browser not signed in as the Owner (400, 401, 403). */
const SIGN_IN_REFUSED = 'Connect with the Owner token to talk to the chief of staff.'
export const COORDINATOR_SIGN_IN = 'Connect with the Owner token to read the coordinator’s notes.'
/**
 * The coordinating thread (2.5 G3): it tells the Owner what it is doing and what is next as a note in the Owner's
 * mailbox (send_message to owner, kind note), and Work shows the latest one. Which session that is comes from the
 * seat roster (the seat below), never a session id written here: a new coordinator session is found the day it sits.
 */
export const COORDINATOR_SEAT = 'company-coordinator'

/** The coordinator's thread as the roster names it ("thread:<session>"); null when the roster names none. */
export function coordinatorThreadOf(seats: readonly { seat: string; thread?: string; ended?: string | null }[] | undefined): string | null {
  const row = seats?.find(s => s.seat === COORDINATOR_SEAT && s.thread && !s.ended)
  if (!row?.thread) return null
  return row.thread.startsWith('thread:') ? row.thread : `thread:${row.thread}`
}
class ActionsUnavailable extends Error {}
async function busError(prefix: string, response: Response, token = '') {
  if (prefix === 'Messages' && [400, 401, 403].includes(response.status)) return new Error(SIGN_IN_REFUSED)
  if (prefix === 'Coordinator' && [400, 401, 403].includes(response.status)) return new Error(COORDINATOR_SIGN_IN)
  const r = record(await response.json().catch(() => ({})))
  // Only a platform without redis-agents keeps no actions; a 503 of a runtime
  // not connected yet is an error to show (review of 4a, C1).
  if (prefix === 'Actions' && response.status === 503 && r.error === 'unavailable') return new ActionsUnavailable()
  return new Error(signInSafeError(text(r.message) || text(r.error) || `${prefix}: HTTP ${response.status}`, token, response.status))
}
async function request(prefix: string, path: string, init?: RequestInit): Promise<RuntimeRecord> {
  const response = await authedFetch(prefix, `/api/v1/agentrt${path}`, init, busError)
  return record(await response.json())
}
export function setGlobalStop(reason: string) {
  return request('Control', '/controls', { method: 'POST', body: JSON.stringify({ idempotency_key: crypto.randomUUID(), scope: 'global', kind: 'stop', reason }) })
}
export async function liftControl(id: string) {
  await authedFetch('Control', `/api/v1/agentrt/controls/${encodeURIComponent(id)}`, { method: 'DELETE' }, busError)
}
export type CoordinatorNote = { body: string; at: string }
/** How many of the latest messages between the Owner and the coordinating thread are read for its note. */
export const COORDINATOR_WINDOW = 50
/**
 * The coordinating thread's latest note: `note` is null when none is among the messages read, and
 * `full` says the read was the whole window, so an older note may exist (review 350 A4).
 */
export type CoordinatorRead = { note: CoordinatorNote | null; full: boolean }
/** The latest note from `from` to the Owner in a conversation read oldest first, or null. */
export function latestNote(thread: ChiefThread, from: string): CoordinatorNote | null {
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const m = thread.messages[i]
    if (m.from === from && m.to === 'owner' && m.kind === 'note') return { body: m.body, at: m.created_at }
  }
  return null
}
/**
 * The coordinating thread's latest note to the Owner. The route answers any seat its own
 * conversation too, so an answer read as anyone but the Owner is refused (review 350 A5).
 */
export async function fetchCoordinatorNote(thread: string, signal?: AbortSignal): Promise<CoordinatorRead> {
  const read = parseChiefThread(record(await readThroughEngine<unknown>('agents', 'thread-messages', { with: thread, limit: String(COORDINATOR_WINDOW) },
    () => request('Coordinator', `/messages/thread?with=${encodeURIComponent(thread)}&limit=${COORDINATOR_WINDOW}`, { signal }), signal)))
  if (read.actor !== 'owner') throw new Error(COORDINATOR_SIGN_IN)
  return { note: latestNote(read, thread), full: read.messages.length >= COORDINATOR_WINDOW }
}
