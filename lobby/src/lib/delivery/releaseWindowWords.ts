/** An actor address short enough for one line: no `thread:` / `roster:` / `seat:` prefix, a session id to 8 hex digits. */
export function shortActor(who: string): string {
  return who.trim().replace(/^(?:thread|roster|seat):/, '').replace(/([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, '$1')
}
