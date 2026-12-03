import type { ObservationPanel, ReadEvidence } from '@bifrost/ui/city/observation'
import { statusOfWord, type StatusWord } from '@bifrost/ui/city/world'

/**
 * A failed read in plain words (2026-11-23, 箭10: every domain card showed
 * "SyntaxError: Unexpected token '<'"). The card says unknown and why in plain English;
 * the source's own text stays in the evidence drawer (ReadEvidence.detail), never dropped.
 * The reason classifies the failure only; it does not judge the source's health.
 */
export function plainReason(raw: string | undefined): string {
  const t = raw ?? ''
  if (/\b401\b|viewer token|token required|unauthori[sz]ed|sign(ed)?[- ]in/i.test(t)) return 'needs a signed-in viewer'
  if (/\b403\b|forbidden|not allowed/i.test(t)) return 'this viewer may not read it'
  if (/SyntaxError|Unexpected token|not valid JSON/i.test(t)) return 'the source did not answer with data'
  if (/Failed to fetch|NetworkError|fetch failed|ECONN|unreachable/i.test(t)) return 'the source could not be reached'
  if (/timed? ?out|AbortError|aborted/i.test(t)) return 'the read timed out'
  if (/\b5\d\d\b/.test(t)) return 'the source reported an error'
  if (/Incomplete|unavailable/i.test(t)) return 'the source answer was incomplete'
  return 'the read failed'
}

/**
 * A Signals item's plain line when its source was not read: a read refused for want of a signed-in viewer says so
 * (the status, else the same words plainReason knows); any other failure says the source could not be read and why.
 * The source's own text stays in the item's evidence.
 */
export function unreadPlain(what: string, evidence: readonly ReadEvidence[] = []): string {
  const failed = evidence.find(e => e.outcome !== 'read') ?? evidence[0]
  const why = failed?.status === 401 ? 'needs a signed-in viewer' : failed?.status === 403 ? 'this viewer may not read it' : plainReason(failed?.detail)
  if (why === 'needs a signed-in viewer' || why === 'this viewer may not read it') return `${what}: ${why}`
  return why === 'the read failed' ? `${what} could not be read` : `${what} could not be read: ${why}`
}

/** The card's sign for a failed read: unknown, the plain reason, and where the source text is. */
export function unknownNote(raw: string | undefined): ObservationPanel['blocks'][number] {
  const text = 'Unknown — ' + plainReason(raw) + '.'
  return { kind: 'note', text, title: text + ' The source text is in evidence.', tone: 'unknown' }
}

/**
 * A source's verdict as a tag: the tag is one of the Ops seven words, mapped by
 * the engine's one table (statusOfWord; a word it does not know is unknown, never ok); the source's own word goes into
 * the sentence beside it and the tooltip. Colour is severity only.
 */
export function statusTag(source: string | undefined | null, why?: string): { text: StatusWord; tone: StatusWord; title: string } {
  const w = statusOfWord(source)
  return { text: w, tone: w, title: (source ? 'Source says ' + source : 'Source said nothing') + (why ? ': ' + why : '') }
}
