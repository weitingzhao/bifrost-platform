/*
 * The last answer of each brief read, kept in this browser (BRIEF-SPEC 5j: a page opens on what it read last time,
 * marked with its age, and reads again behind it). The raw answer is kept, not the parsed one, and parsed again when
 * taken, so a parser change never meets an old shape unchecked. Kept a day at most; a big answer is not kept; when the
 * browser's room runs out the oldest half goes.
 */

const PREFIX = 'brief-read:'
/** An answer older than this is not drawn: a page a day old is not "the last read", it is history. */
export const KEEP_MS = 24 * 3600_000
/** A bigger answer is read again each time rather than kept (characters of its JSON). */
const MAX_CHARS = 400_000

type Kept = { at: number; body: unknown }

const store = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

const slot = (key: readonly unknown[]) => PREFIX + JSON.stringify(key)

/** The kept answer of a read, parsed again; undefined when none, too old, or no longer parses. */
export function takeKept<C>(key: readonly unknown[], parse: (body: unknown) => C, now = Date.now()): { data: C; at: number } | undefined {
  const s = store()
  const raw = s?.getItem(slot(key))
  if (!raw) return undefined
  try {
    const k = JSON.parse(raw) as Kept
    if (typeof k.at !== 'number' || now - k.at > KEEP_MS) return undefined
    return { data: parse(k.body), at: k.at }
  } catch {
    s?.removeItem(slot(key))
    return undefined
  }
}

/** Keeps a read's raw answer; quietly does nothing when it is too big or the browser has no room even after clearing. */
export function keep(key: readonly unknown[], body: unknown, now = Date.now()): void {
  const s = store()
  if (!s) return
  let text: string
  try {
    text = JSON.stringify({ at: now, body } satisfies Kept)
  } catch {
    return
  }
  if (text.length > MAX_CHARS) return
  try {
    s.setItem(slot(key), text)
  } catch {
    dropOldest(s)
    try {
      s.setItem(slot(key), text)
    } catch {
      /* no room: the page reads it again next time */
    }
  }
}

function dropOldest(s: Storage) {
  const kept: { k: string; at: number }[] = []
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i)
    if (!k?.startsWith(PREFIX)) continue
    try {
      kept.push({ k, at: (JSON.parse(s.getItem(k) ?? '{}') as Kept).at ?? 0 })
    } catch {
      kept.push({ k, at: 0 })
    }
  }
  kept.sort((a, b) => a.at - b.at).slice(0, Math.ceil(kept.length / 2)).forEach(x => s.removeItem(x.k))
}
