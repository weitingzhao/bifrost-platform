import type { NoteLink, NoteResult } from '@bifrost/ui/communication'
import { serverFetch } from '@/api/serverContact'
import { operatorToken, parseError } from '@/api/client'

/** The mailbox's send route (coordination's contract; the sender is set by the token: admin sign-in sends as owner). */
const MESSAGES_PATH = '/api/v1/agentrt/messages'

/** Who a note from the Agents page is recorded as: the admin sign-in sends as owner. Said beside the send button. */
export const NOTE_SENDER = 'the Owner (your admin sign-in); the platform records the letter as from owner'

/** Addresses the send route takes; an actor id of another form (owner, controller) has no mailbox to write to. */
export const noteAddressable = (to: string): boolean => /^(thread|roster|seat):\S+$/.test(to)

/**
 * The body a linked note is sent as: the mailbox's v1 envelope (as the MCP send_message writes it), so reply_to joins a
 * reply to its thread on the letters read and refs name a forwarded letter. A note with no link stays plain text.
 */
export function noteBody(text: string, link?: NoteLink): string {
  if (!link) return text
  const env: Record<string, unknown> = { v: 1, type: 'note', summary: link.summary, text }
  if (link.refs?.length) env.refs = link.refs
  if (link.replyTo) env.reply_to = link.replyTo
  return JSON.stringify(env)
}

/** One note, never an approval: the Agents page's "Write to", "Reply" and "Forward" from the top-right admin sign-in. */
export async function postOwnerNote(to: string, text: string, token = operatorToken(), link?: NoteLink): Promise<NoteResult> {
  if (!noteAddressable(to)) return { ok: false, reason: 'this member has no mailbox address (' + to + ')' }
  if (token === '') return { ok: false, reason: 'sign in as admin (top right) to write' }
  const headers = new Headers({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` })
  const response = await serverFetch(MESSAGES_PATH, { method: 'POST', headers, body: JSON.stringify({ to, kind: 'note', body: noteBody(text, link) }) })
  if (!response.ok) return { ok: false, reason: (await parseError('send', response, token)).message }
  const answer = (await response.json()) as { message_id?: unknown }
  return typeof answer.message_id === 'string' ? { ok: true, messageId: answer.message_id } : { ok: false, reason: 'the mailbox answered without a message id' }
}
