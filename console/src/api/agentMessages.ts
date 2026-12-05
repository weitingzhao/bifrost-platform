import type { NoteResult } from '@bifrost/ui/communication'
import { serverFetch } from '@/api/serverContact'
import { operatorToken, parseError } from '@/api/client'

/** The mailbox's send route (coordination's contract; the sender is set by the token: admin sign-in sends as owner). */
const MESSAGES_PATH = '/api/v1/agentrt/messages'

/** Addresses the send route takes; an actor id of another form (owner, controller) has no mailbox to write to. */
export const noteAddressable = (to: string): boolean => /^(thread|roster|seat):\S+$/.test(to)

/** One note, never an approval: the Agents page's "Write to" from the top-right admin sign-in. */
export async function postOwnerNote(to: string, text: string, token = operatorToken()): Promise<NoteResult> {
  if (!noteAddressable(to)) return { ok: false, reason: 'this member has no mailbox address (' + to + ')' }
  if (token === '') return { ok: false, reason: 'sign in as admin (top right) to write' }
  const headers = new Headers({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` })
  const response = await serverFetch(MESSAGES_PATH, { method: 'POST', headers, body: JSON.stringify({ to, kind: 'note', body: text }) })
  if (!response.ok) return { ok: false, reason: (await parseError('send', response, token)).message }
  const answer = (await response.json()) as { message_id?: unknown }
  return typeof answer.message_id === 'string' ? { ok: true, messageId: answer.message_id } : { ok: false, reason: 'the mailbox answered without a message id' }
}
