/*
 * An agent's note on the brief page (note-<id> in the address's b list): the words an agent wrote where the blocks
 * cannot answer, beside the blocks, never mistaken for them. The address carries only the note's id, never its text,
 * so an address cannot make the page say something; the text is an agent runtime artifact (kind brief, a JSON body
 * {"kind": NOTE_KIND, "text": ...}) the agent stored with put_brief_note. JSON, not plain text: the UI engine forwards
 * only JSON answers, and the page reads through it (ZONE-2). An artifact is addressed by its sha256 and never changes: a changed
 * note is a new id, and an old address still shows the old words. Who stored it and when are the platform's record
 * (created_by_actor_id, created_at), not the note's say. Numbers in a note are the agent's own statement (LAW-8).
 */

/** A note's media type, and the body's kind that marks it as a brief note; another brief artifact is not shown as one. */
export const NOTE_MEDIA = 'application/json'
export const NOTE_KIND = 'brief-note'
/** The media type put_brief_note used before notes were JSON; such a note cannot pass the engine. */
export const LEGACY_NOTE_MEDIA = 'text/x-brief-note'
export const LEGACY_NOTE = 'stored as plain text by an older put_brief_note, which this page cannot read; reconnect the MCP and put the note again'

/** The stored body of a note: what put_brief_note writes and readNotes checks. days is the window (days=N) the agent
 *  wrote it for, when it said one: a note's "better" or "worse" is about that window, not whatever the page shows.
 *  line identifies the seat or line whose latest note can be found without an artifact id. */
export function noteBody(text: string, days?: number, line?: string): string {
  return JSON.stringify({ kind: NOTE_KIND, text, ...(days != null ? { days } : {}), ...(line !== undefined ? { line } : {}) })
}

type NoteWords = { text: string; days?: number; line?: string }

/** The note's words, window and line from a stored body, or null when the body is not a brief note. */
export function noteText(body: string): NoteWords | null {
  try {
    const o = JSON.parse(body) as { kind?: unknown; text?: unknown; days?: unknown; line?: unknown }
    if (!o || o.kind !== NOTE_KIND || typeof o.text !== 'string') return null
    return { text: o.text, ...(typeof o.days === 'number' && Number.isInteger(o.days) && o.days > 0 ? { days: o.days } : {}), ...(typeof o.line === 'string' && /^[a-z0-9][a-z0-9-]{1,63}$/.test(o.line) ? { line: o.line } : {}) }
  } catch {
    return null
  }
}
/** How long a note is shown: the page reads notes stored in the last NOTE_DAYS days (LAW-12; the artifacts themselves
 *  are kept by the agent runtime's own rules). */
export const NOTE_DAYS = 90
/** The longest note put_brief_note takes, in characters: a few paragraphs, not a report. */
export const NOTE_MAX = 4000
/** The note id in an address: the first twelve hex digits of the artifact's sha256. */
export const NOTE_ID = /^[0-9a-f]{12}$/
/** How many pages of the artifact list are read to find the notes (100 each, newest first). */
export const NOTE_PAGES = 5

export type NoteMeta = { artifact_id: string; artifact_kind?: string; media_type?: string; created_by_actor_id?: string; created_at?: string }
/** seat: the roster's seat whose thread (now or before) wrote it, when the roster has been read. */
export type BriefNote = { id: string; text: string; by: string; at: string; days?: number; line?: string; seat?: string } | { id: string; missing: string }

/** The note signed by its seat: the roster's seat for its writer's thread, now or before (seatByThread). */
export function withSeat<T extends BriefNote | { missing: string }>(n: T, seats: ReadonlyMap<string, string> | null): T {
  if ('missing' in n || !seats) return n
  const seat = seats.get(n.by.replace(/^thread:/, ''))
  return seat ? { ...n, seat } : n
}

/** The engine's agents artifacts (params) and agents artifact (an id), which the caller asks for. */
export type ListGet = (params: Record<string, string>) => Promise<unknown>
export type TextGet = (artifact: string) => Promise<{ media_type: string; text: string }>

function storedNote(m: NoteMeta, words: NoteWords): BriefNote {
  return { id: m.artifact_id.replace(/^sha256:/, '').slice(0, 12), ...words, text: words.text.slice(0, NOTE_MAX), by: m.created_by_actor_id ?? 'unknown', at: m.created_at ?? '' }
}

/**
 * Which of an address's notes is the line's own note (LANE-FACE2-NOTE): the first one written for the line the
 * address's line-plan shows, not placed in a section. The page draws it in the plan's note place, in place of the
 * newest one, and not again as a note of its own: one note, one look, one place, whichever way it came. -1: none.
 */
export function slottedNote(spec: { blocks: readonly string[]; line: string | null; notes: readonly { section?: string }[] }, notes: readonly (BriefNote | null | undefined)[]): number {
  if (!spec.line || !spec.blocks.includes('line-plan')) return -1
  return notes.findIndex((n, j) => n != null && !('missing' in n) && n.line === spec.line && !spec.notes[j]?.section)
}

/** The latest note for a line, using the artifact list's newest-first order. Bound body reads independently of
 *  list pages: a page can contain many other lines' notes. A failed read must not pass an older note off as latest. */
export async function latestLineNote(line: string, list: ListGet, text: TextGet, now = Date.now()): Promise<BriefNote | { missing: string }> {
  return (await latestLineNotes([line], list, text, now)).get(line)!
}

/** The latest note of each line, in one walk down the list (a summary of every line's conclusion asks for nine: one
 *  walk, not nine). The newest note of a line wins; a line none is found for says why. Body reads are capped at 20 for
 *  one line and 20 more for each further line. */
export async function latestLineNotes(lines: readonly string[], list: ListGet, text: TextGet, now = Date.now()): Promise<Map<string, BriefNote | { missing: string }>> {
  const want = new Set(lines)
  const out = new Map<string, BriefNote | { missing: string }>()
  const rest = (why: string) => { for (const l of want) if (!out.has(l)) out.set(l, { missing: why }); return out }
  if (want.size === 0) return out
  const since = new Date(now - NOTE_DAYS * 86_400_000).toISOString()
  const cap = 20 * want.size
  let before = ''
  let reads = 0
  for (let page = 0; page < NOTE_PAGES; page++) {
    let body: unknown
    try {
      body = await list({ kind: 'brief', since, limit: '100', ...(before ? { before } : {}) })
    } catch (e) {
      return rest(`notes not read: ${e instanceof Error ? e.message : String(e)}`)
    }
    const o = (body ?? {}) as { artifacts?: NoteMeta[]; next?: string }
    for (const m of o.artifacts ?? []) {
      if (m.created_at && Date.parse(m.created_at) < Date.parse(since)) continue
      if (m.media_type && !m.media_type.startsWith(NOTE_MEDIA)) continue
      if (reads === cap) return rest(`latest line note not found: cap of ${cap} body reads reached`)
      reads++
      try {
        const t = await text(m.artifact_id)
        const words = noteText(t.text)
        if (words?.line && want.has(words.line) && !out.has(words.line)) {
          out.set(words.line, storedNote(m, words))
          if (out.size === want.size) return out
        }
      } catch (e) {
        return rest(`note not read: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (!o.next) return rest(`no note written for this line in the last ${NOTE_DAYS} days`)
    if (reads === cap) return rest(`latest line note not found: cap of ${cap} body reads reached`)
    before = o.next
  }
  return rest(`latest line note not found: cap of ${NOTE_PAGES} list pages reached`)
}

/** The notes an address names, in its order: each with its words, author and time, or why it is not shown. */
export async function readNotes(ids: readonly string[], list: ListGet, text: TextGet, now = Date.now()): Promise<BriefNote[]> {
  if (ids.length === 0) return []
  const since = new Date(now - NOTE_DAYS * 86_400_000).toISOString()
  const found = new Map<string, NoteMeta>()
  let before = ''
  let listFailed: string | null = null
  for (let page = 0; page < NOTE_PAGES && found.size < ids.length; page++) {
    let body: unknown
    try {
      body = await list({ kind: 'brief', since, limit: '100', ...(before ? { before } : {}) })
    } catch (e) {
      listFailed = e instanceof Error ? e.message : String(e)
      break
    }
    const o = (body ?? {}) as { artifacts?: NoteMeta[]; next?: string }
    for (const a of o.artifacts ?? []) {
      const short = a.artifact_id?.replace(/^sha256:/, '').slice(0, 12)
      if (short && ids.includes(short) && !found.has(short)) found.set(short, a)
    }
    if (!o.next) break
    before = o.next
  }
  return Promise.all(ids.map(async (id): Promise<BriefNote> => {
    if (listFailed) return { id, missing: `notes not read: ${listFailed}` }
    const m = found.get(id)
    if (!m) return { id, missing: `no note with this id stored in the last ${NOTE_DAYS} days` }
    // A note an older put_brief_note stored as plain text: the engine forwards only JSON, so the page cannot read it;
    // say how to get it shown rather than "not a note" (UI chief of staff on PROD, 2026-12-04: an MCP process started
    // before the change stored one).
    if (m.media_type?.startsWith(LEGACY_NOTE_MEDIA)) return { id, missing: LEGACY_NOTE }
    if (m.media_type && !m.media_type.startsWith(NOTE_MEDIA)) return { id, missing: 'this id is not a brief note' }
    try {
      const t = await text(m.artifact_id)
      const words = noteText(t.text)
      if (words === null) return { id, missing: 'this id is not a brief note' }
      return storedNote(m, words)
    } catch (e) {
      return { id, missing: `note not read: ${e instanceof Error ? e.message : String(e)}` }
    }
  }))
}

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** The line over a note: whose words and when (Chicago time). */
export function noteByline(n: BriefNote): string {
  if ('missing' in n) return `Agent's note ${n.id} · not shown: ${n.missing}`
  // Signed by its seat when the roster names one; else a session id as people tell them apart (local_ and its first
  // eight hex), the whole id stays in the record.
  const by = n.seat ?? n.by.replace(/(local_[0-9a-f]{8})[0-9a-f-]*/, '$1')
  return `Agent's note · ${by}${n.at ? ` · ${CT.format(new Date(n.at))} CT` : ''}${n.days ? ` · for the last ${days(n.days)}` : ''}`
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** When a note was written for another window than the page shows: say so beside it, since its "better" or "worse"
 *  is about its own window (CI line, 2026-12-04: a note about Dec 3 against Dec 2 sat on a week-against-week page and
 *  said the opposite of the blocks). */
export function noteWindow(n: BriefNote, pageDays: number): string | null {
  if ('missing' in n || !n.days || n.days === pageDays) return null
  return `Written for the last ${days(n.days)}; this page shows the last ${days(pageDays)}. What it calls better or worse is about its own ${days(n.days)}.`
}

export const NOTE_CAVEAT = "An agent's words: any number in it is the agent's own statement, not a reading."

/** A note's lines, blank ones dropped; heading: a line of at most 30 characters, not a list item, not ending a sentence
 *  or a clause, with another line after it. */
export function noteLines(text: string): { text: string; heading: boolean }[] {
  const ls = text.split(/\r?\n/).map(l => l.trim())
  return ls.flatMap((l, i) => {
    if (!l) return []
    const next = ls.slice(i + 1).find(x => x)
    const heading = next != null && [...l].length <= 30 && !/^[·•\-*–]/.test(l) && !/[。．.;；:：,，、!！?？]$/.test(l)
    return [{ text: l, heading }]
  })
}
