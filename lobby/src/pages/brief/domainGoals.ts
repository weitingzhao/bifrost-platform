import type { Purpose } from 'bifrost-sdk/agents'

/** How far a place is behind main, as delivery/unreleased counts it (CI right now's facts, ciReport.ts). waited: seconds,
 *  -1 when not dated; release: Trade PROD, which waits for a release of its own and is not counted as stuck. */
type Behind = { repo: string; deliverable: string; env: string; n: number; at_least: boolean; waited: number; release: boolean }
const DAY = 86_400
/** Changes on main that have waited a day and more and are on no PROD yet: what Release rhythm does not count. A
 *  repository counts once, where it is furthest behind. undefined: CI right now gave no such facts, so it is not known. */
const waitingBehind = (facts: Readonly<Record<string, unknown>> | undefined) => {
  const all = facts?.behind as readonly Behind[] | undefined
  if (!Array.isArray(all)) return undefined
  const most = new Map<string, number>()
  for (const p of all) if (!p.release && p.waited >= DAY && p.n > 0) most.set(p.repo, Math.max(most.get(p.repo) ?? 0, p.n))
  const each = [...most].sort((a, b) => b[1] - a[1]), n = each.reduce((a, [, x]) => a + x, 0)
  return { n, says: n ? `${n} changes are on main and on no PROD yet (${each.map(([r, x]) => `${r.replace(/^bifrost-/, '')} ${x}`).join(', ')}); Release rhythm does not count them` : 'every change that waits is counted' }
}

/** What each domain is for, in its keeper's words, and what must be so for that (bifrost-sdk proof.ts). */
export const GOALS: Readonly<Record<string, Purpose>> = {
  ci: {
    says: 'Every change reaches PROD fast and safely, and nothing gets stuck on the way.',
    sample: 'A sample of the form: CI/CD writes its own.',
    keeper: '3-4-verify-release-ci',
    claims: [
      {
        says: 'Fast, every change',
        number: { widget: 'ci-rhythm', bad: 'a day whose median from main to PROD is over its target', target: { n: 'all', better: 'up', unit: 'days in time' } },
        counts_not: { says: 'it counts the days whose median from main to PROD is in time, not each change', by: 'sdk-audit, as a sample' },
        // Read in part, what it lists waiting is the least there is: none of it proves nothing.
        takes_in: widget => { const w = widget('ci-now'), x = w ? waitingBehind(w.facts) : undefined; return x && (x.n || !w!.dark) ? x : undefined },
      },
      { says: 'Safely', why: 'it has no number; “Fixes after a release” is there, and serves no claim' },
      { says: 'Nothing gets stuck', number: { widget: 'ci-now', bad: 'any place where a change has stopped', target: { n: 0, better: 'down', unit: 'stopped' } } },
    ],
  },
}
