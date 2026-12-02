import { useQuery } from '@tanstack/react-query'
import { StatusChip } from '@bifrost/ui'
import { fetchOpenRegressions } from '@/api/regressions'
import { ReadFailed } from './ciReadState'

/** What main of this project is known to have broken and nobody has fixed yet. Not read is not none. */
export function OpenRegressions({ repo }: { repo: string }) {
  const read = useQuery({
    queryKey: ['ci', 'open-regressions', repo],
    queryFn: ({ signal }) => fetchOpenRegressions(repo, signal),
    refetchInterval: 60_000,
  })
  if (read.isPending) return null
  if (read.data == null) return <ReadFailed title="Couldn't read known regressions" sentence="Known regressions on main could not be read" error={read.error} onRetry={() => void read.refetch()} />
  if (read.data.length === 0) return <p className="m-0 flex items-center gap-2 text-xs text-[var(--muted-foreground)]" data-testid="ci-regressions-none"><StatusChip status="ok">none open</StatusChip>No known regressions open on main</p>
  // An attention card: the 4px bar on the left in the failing lamp colour.
  return (
    <section aria-label="Known regressions on main" className="min-w-0 rounded-[var(--card-radius)] border border-l-4 border-[var(--card-border)] border-l-[var(--color-lamp-red)] bg-[var(--card-fill)] p-3">
      <h3 className="m-0 mb-2 flex flex-wrap items-center gap-2 text-[13px] font-semibold"><StatusChip status="failing" /><span>{`Known regressions on main: ${read.data.length}`}</span></h3>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
        {read.data.map(r => (
          <li key={r.introduced} className="min-w-0 [overflow-wrap:anywhere]" data-testid={`ci-regression-${r.introduced.slice(0, 8)}`}>
            <code>{r.introduced.slice(0, 8)}</code>{` ${r.impact}`}
          </li>
        ))}
      </ul>
    </section>
  )
}
