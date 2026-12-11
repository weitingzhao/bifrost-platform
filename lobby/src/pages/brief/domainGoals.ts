import type { Purpose } from 'bifrost-sdk/agents'

/** What each domain is for, in its keeper's words, and what must be so for that (bifrost-sdk proof.ts). */
export const GOALS: Readonly<Record<string, Purpose>> = {
  ci: {
    says: 'Every change reaches PROD fast and safely, and nothing gets stuck on the way.',
    sample: 'A sample of the form: CI/CD writes its own.',
    claims: [
      { says: 'Fast, every change', number: { widget: 'ci-rhythm', bad: 'a day with fewer than 90% of its changes on PROD within 20 minutes' }, takes_in: 'it counts the changes that arrived; those still on the way are left out', against: [{ says: 'Trade has had 12 changes on main for 15 days, and research 3 for 8 days, and the number says 100%' }] },
      { says: 'Safely', why: 'no number shows it; “Fixes after a release” is there, and serves no goal' },
      { says: 'Nothing gets stuck', number: { widget: 'ci-stuck', bad: 'any place where a change has stopped' }, why: 'its number is there, and is not one the goal is counted from' },
    ],
  },
}
