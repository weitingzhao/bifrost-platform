/**
 * MCP_BRIDGE_FOCUS: which server this process is. Empty is the full platform
 * server; the bridges below each register their own small surface in index.ts.
 *
 * The kubernetes, redis and postgres slices (allow-lists of the full server's
 * tools) were retired 2026-12-08 (Foundation D32): every session mounts the full
 * server, so a slice was only a copy. Their names now fail here like any typo.
 */

/** The focus values index.ts serves besides the full server. */
export const BRIDGE_FOCUS = ['prometheus', 'local', 'approve'] as const

/**
 * Throws on a focus that is neither empty nor a bridge: a typo on a read-only
 * bridge must not quietly become the full operator surface (TD-225).
 */
export function checkFocus(focus: string): void {
  if (focus === '' || (BRIDGE_FOCUS as readonly string[]).includes(focus)) return
  throw new Error(
    `unknown MCP_BRIDGE_FOCUS "${focus}" (expected one of: ${BRIDGE_FOCUS.join(', ')}, or empty for the full server)`,
  )
}
