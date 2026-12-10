/*
 * Which of the two applications an address is of, by its hash: #brief is the Lobby's, every other is the Console's.
 * Each sends a person on to the other, so an address written when they were one still leads where it led.
 */

/** Where the Console is: the root of the same host. */
const CONSOLE = '/'

/** Where a hash leads from inside the Lobby: null where the Lobby has it itself. */
export function elsewhere(hash: string): string | null {
  const h = hash.replace(/^#/, '')
  return h === '' || /^brief(\?|$)/.test(h) ? null : `${CONSOLE}#${h}`
}
