/**
 * Retired browser field for approve / reject. Decisions use the top-right sign-in.
 * The key is still named so a page load can delete a value saved by an older console.
 */
export const APPROVAL_TOKEN_STORAGE_KEY = 'bifrost-ops-approval-token'

/** Remove the retired field once. Callers must not read it back. */
export function clearLegacyApprovalToken(): void {
  try {
    window.localStorage.removeItem(APPROVAL_TOKEN_STORAGE_KEY)
  } catch {
    // private mode, or a test double without removeItem
  }
}
