import type { Connection } from 'bifrost-sdk/agents'

/*
 * An address of the time the Lobby and the Ops Console were one leads, by its hash, where it led: #brief is the Lobby's (and
 * #frame, one widget alone), every other the Console's, as long as the Console is connected here.
 */
const CONSOLE = 'ops'

/** Whether the Lobby has a hash itself. */
export const ours = (hash: string): boolean => /^#?(?:(?:brief|frame)(?:\?.*)?)?$/.test(hash)
/** Where a hash that is not the Lobby's leads; null: nowhere, the Console is not connected. */
export function elsewhere(hash: string, all: readonly Connection[]): string | null {
  const at = all.find(c => c.id === CONSOLE)?.at
  return at && !ours(hash) ? new URL(`#${hash.replace(/^#/, '')}`, at).href : null
}
