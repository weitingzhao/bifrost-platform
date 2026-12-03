/*
 * Asking for a sign-in from anywhere on the page: the user menu on the bar listens and opens on its token field.
 * A page that could not read something because nobody is signed in offers this instead of its own field.
 */

export const SIGN_IN_EVENT = 'bifrost:sign-in'

/** Open the bar's user menu on the token field. Nothing happens on a page without that menu. */
export function askToSignIn(): void {
  window.dispatchEvent(new Event(SIGN_IN_EVENT))
}
