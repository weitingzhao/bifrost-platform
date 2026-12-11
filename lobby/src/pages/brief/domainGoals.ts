import type { Purpose } from 'bifrost-sdk/agents'

/** Changes on main that have waited longer than a release may take and are on no PROD yet, as CI right now lists them
 *  ("trade-core 5 behind"): what Release rhythm does not count. */
const waitingBehind = (rows: readonly { text: string; aside: string }[] | undefined) => {
  const each = (rows ?? []).flatMap(r => { const m = /^(\S+) (\d+) behind$/.exec(r.text); return m ? [{ repo: m[1]!, n: Number(m[2]) }] : [] })
  const n = each.reduce((a, x) => a + x.n, 0)
  return { n, says: n ? `${n} changes are on main and on no PROD yet (${each.map(x => `${x.repo} ${x.n}`).join(', ')}); Release rhythm does not count them` : 'every change that waits is counted' }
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
        counts_not: 'it counts the days whose median from main to PROD is in time, not each change',
        // Read in part, what it lists waiting is the least there is: none of it proves nothing.
        takes_in: widget => { const w = widget('ci-now'), x = w ? waitingBehind(w.rows) : undefined; return x && (x.n || !w!.dark) ? x : undefined },
      },
      { says: 'Safely', why: 'it has no number; “Fixes after a release” is there, and serves no claim' },
      { says: 'Nothing gets stuck', number: { widget: 'ci-now', bad: 'any place where a change has stopped', target: { n: 0, better: 'down', unit: 'stopped' } }, takes_in: true },
    ],
  },
}
