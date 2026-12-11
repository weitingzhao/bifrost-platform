/** True when a read failed only because no viewer is signed in. */
export function isSignedOutError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /token required|unauthori[sz]ed|\b401\b/i.test(message)
}
