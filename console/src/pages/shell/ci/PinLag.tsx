import { StatusChip } from '@bifrost/ui'
import type { UnitsPinAge } from '@/api/units'

/**
 * How far each repository a project pins for its CI (bifrost.units.yaml pins) trails that repository's main, read from
 * /units/config's pin_ages (TD-620: platform CI tested a pin of infra 500 commits old and no page said so). One row a
 * pin; a pin more than seven days older than main's head (stale, the API's flag) turns the card to a warning that asks
 * to move the pin. A value not read is said, never drawn as zero.
 */

/** "3 days" from seconds; under a day, hours. */
export function lagText(seconds: number): string {
  const s = Math.max(0, seconds)
  if (s < 86_400) {
    const h = Math.floor(s / 3600)
    return `${h} ${h === 1 ? 'hour' : 'hours'}`
  }
  const d = Math.floor(s / 86_400)
  return `${d} ${d === 1 ? 'day' : 'days'}`
}

/** The row's sentence after the repository and the pinned sha. */
export function pinRowText(p: UnitsPinAge): string {
  if (p.error) return p.error
  if (p.age_seconds == null) return 'how far it trails main was not read'
  if (p.head === p.pinned) return 'at the head of main'
  const commits = p.commits_behind != null
    ? ` · ${p.behind_complete === false ? 'at least ' : ''}${p.commits_behind} ${p.commits_behind === 1 ? 'commit' : 'commits'}`
    : p.behind_error ? ` · commits not counted: ${p.behind_error}` : ''
  return `behind main by ${lagText(p.age_seconds)}${commits}${p.head ? ` (main at ${p.head.slice(0, 8)})` : ''}`
}

export function PinLag({ repo, ages }: { repo: string; ages?: UnitsPinAge[] }) {
  if (!ages?.length) return null
  const stale = ages.filter(p => p.stale)
  const rows = <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
    {ages.map(p => <li key={p.repo} data-testid={`ci-pin-${p.repo}`} data-stale={p.stale ? 'true' : undefined}
      className={`min-w-0 [overflow-wrap:anywhere] ${p.stale ? 'font-semibold' : ''}`}>
      {p.stale && <StatusChip status="degraded" />}{' '}
      <span>{p.repo}</span>{' '}
      <span className="font-mono-tabular text-[var(--primary)]">{p.pinned.slice(0, 8)}</span>{' · '}
      <span>{pinRowText(p)}</span>
    </li>)}
  </ul>
  if (stale.length === 0) {
    return <section aria-label="Pinned repositories" className="min-w-0 text-[var(--muted-foreground)]" data-testid="ci-pin-lag">
      <p className="m-0 mb-1 text-xs">{`Pinned for ${repo}'s CI · how far each pin trails its main`}</p>
      {rows}
    </section>
  }
  return (
    <section aria-label="Pinned repositories" data-testid="ci-pin-lag" data-stale="true"
      className="min-w-0 rounded-[var(--card-radius)] border border-l-4 border-[var(--card-border)] border-l-[var(--color-lamp-yellow)] bg-[var(--card-fill)] p-3">
      <h3 className="m-0 mb-1 flex flex-wrap items-center gap-2 text-[13px] font-semibold"><StatusChip status="degraded" />
        <span>{`${stale.map(p => p.repo).join(', ')} pinned for ${repo}'s CI ${stale.length === 1 ? 'is' : 'are'} more than a week behind main`}</span></h3>
      <p className="m-0 mb-1 text-xs text-[var(--muted-foreground)]">CI tests against the pinned commit, not main: move the pin in bifrost.units.yaml.</p>
      {rows}
    </section>
  )
}
