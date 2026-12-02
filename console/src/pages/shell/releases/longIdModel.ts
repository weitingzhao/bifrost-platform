/** A long identifier: an image digest or a full 40-character commit SHA (the capture group keeps it when splitting). */
export const LONG_ID = /(sha256:[0-9a-f]{64}|\b[0-9a-f]{40}\b)/i

/** The same text with each long identifier cut to its first 12 characters, for a one-line summary. */
export function shortenIds(text: string): string {
  return text.replace(new RegExp(LONG_ID.source, 'gi'), id => `${id.slice(0, 12)}…`)
}
